use crate::models::{AppSettings, OverviewSnapshot, ProjectSnapshot};
use crate::secrets::collie_home_dir;
use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::fs;
use std::path::Path;

const KEY_SETTINGS: &str = "settings";
const KEY_OVERVIEW: &str = "overview_cache";

pub struct CacheDb {
    conn: Connection,
}

impl CacheDb {
    pub fn open_default() -> Result<Self> {
        let path = collie_home_dir()?.join("collie.db");
        Self::open_at(&path)
    }

    pub fn open_at(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)
            .with_context(|| format!("打开 SQLite 数据库失败: {}", path.display()))?;
        let db = Self { conn };
        db.init_schema()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self { conn };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<()> {
        self.conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS kv_store (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS project_snapshots (
                project_id TEXT PRIMARY KEY,
                snapshot_json TEXT NOT NULL,
                synced_at TEXT NOT NULL
            );
            ",
        )?;
        Ok(())
    }

    pub fn get_settings(&self) -> Result<AppSettings> {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM kv_store WHERE key = ?1",
                params![KEY_SETTINGS],
                |row| row.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => {
                let mut settings: AppSettings = serde_json::from_str(&json).unwrap_or_default();
                for tpl in &mut settings.weekly_report.templates {
                    if tpl.id == "personal-default"
                        && tpl.content.trim() == crate::models::LEGACY_PERSONAL_WEEKLY_TEMPLATE
                    {
                        tpl.content = crate::models::DEFAULT_PERSONAL_WEEKLY_TEMPLATE.to_string();
                    }
                }
                for proj in &mut settings.projects {
                    let is_legacy_prefix = proj.review_label_prefix.trim() == "review::";
                    let is_legacy_labels = proj.review_labels.is_empty()
                        || proj
                            .review_labels
                            .iter()
                            .all(|l| l.starts_with("review::"));
                    if is_legacy_prefix && is_legacy_labels && proj.review_stage_labels.is_none() {
                        proj.review_label_prefix =
                            crate::models::DEFAULT_MR_REVIEW_PREFIX.to_string();
                        proj.review_labels = crate::models::DEFAULT_MR_REVIEW_LABELS
                            .iter()
                            .map(|s| s.to_string())
                            .collect();
                    }
                }
                Ok(settings)
            }
            None => Ok(AppSettings::default()),
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<()> {
        let json = serde_json::to_string(settings)?;
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO kv_store (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![KEY_SETTINGS, json, now],
        )?;
        Ok(())
    }

    pub fn get_overview(&self) -> Result<Option<OverviewSnapshot>> {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM kv_store WHERE key = ?1",
                params![KEY_OVERVIEW],
                |row| row.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(Some(serde_json::from_str(&json)?)),
            None => Ok(None),
        }
    }

    pub fn save_overview(&self, overview: &OverviewSnapshot) -> Result<()> {
        let json = serde_json::to_string(overview)?;
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO kv_store (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![KEY_OVERVIEW, json, now],
        )?;
        Ok(())
    }

    pub fn get_project_snapshot(&self, project_id: &str) -> Result<Option<ProjectSnapshot>> {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT snapshot_json FROM project_snapshots WHERE project_id = ?1",
                params![project_id],
                |row| row.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(Some(serde_json::from_str(&json)?)),
            None => Ok(None),
        }
    }

    pub fn save_project_snapshot(&self, snapshot: &ProjectSnapshot) -> Result<()> {
        let json = serde_json::to_string(snapshot)?;
        self.conn.execute(
            "INSERT INTO project_snapshots (project_id, snapshot_json, synced_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(project_id) DO UPDATE SET
                snapshot_json = excluded.snapshot_json,
                synced_at = excluded.synced_at",
            params![snapshot.project_id, json, snapshot.synced_at],
        )?;
        Ok(())
    }

    pub fn list_project_snapshots(&self) -> Result<Vec<ProjectSnapshot>> {
        let mut stmt = self
            .conn
            .prepare("SELECT snapshot_json FROM project_snapshots")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        let mut snapshots = Vec::new();
        for json in rows.flatten() {
            if let Ok(snap) = serde_json::from_str::<ProjectSnapshot>(&json) {
                snapshots.push(snap);
            }
        }
        Ok(snapshots)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::AccountStatus;

    #[test]
    fn cache_db_roundtrips_settings_overview_and_snapshots() {
        let db = CacheDb::open_in_memory().unwrap();

        let settings = AppSettings {
            theme: "dark".to_string(),
            shortcut: "Alt+K".to_string(),
            ..Default::default()
        };
        db.save_settings(&settings).unwrap();
        let loaded = db.get_settings().unwrap();
        assert_eq!(loaded.theme, "dark");
        assert_eq!(loaded.shortcut, "Alt+K");

        let overview = OverviewSnapshot {
            synced_at: "2026-12-27T08:00:00Z".to_string(),
            todos: vec![],
            account_statuses: vec![AccountStatus {
                account_id: "a1".to_string(),
                account_name: "GitLab".to_string(),
                offline: false,
                error_message: None,
            }],
        };
        db.save_overview(&overview).unwrap();
        let loaded_overview = db.get_overview().unwrap().unwrap();
        assert_eq!(loaded_overview.account_statuses.len(), 1);
        assert_eq!(loaded_overview.account_statuses[0].account_id, "a1");

        let snap = ProjectSnapshot {
            project_id: "proj-1".to_string(),
            synced_at: "2026-12-27T08:00:00Z".to_string(),
            offline: false,
            error_message: None,
            boards: vec![],
            active_board_id: Some(7),
            issues: vec![],
            merge_requests: vec![],
            milestones: vec![],
            members: vec![],
            labels: vec![],
        };
        db.save_project_snapshot(&snap).unwrap();
        let loaded_snap = db.get_project_snapshot("proj-1").unwrap().unwrap();
        assert_eq!(loaded_snap.active_board_id, Some(7));
    }

    #[test]
    fn settings_deserialize_ignores_legacy_t3_and_launcher_fields() {
        let legacy_json = r###"{
            "shortcut": "Alt+Shift+K",
            "theme": "light",
            "demoMode": false,
            "accounts": [],
            "projects": [{
                "id": "proj-1",
                "accountId": "acc-1",
                "remoteProjectId": 122,
                "name": "Demo",
                "pathWithNamespace": "g/demo",
                "webUrl": "http://10.52.3.188/g/demo",
                "role": "manager",
                "defaultBoardId": null,
                "localRepoPath": "/tmp/repo",
                "defaultBaseBranch": "origin/develop",
                "branchTemplate": "feat/issue-{iid}",
                "bugBranchTemplate": "fix/issue-{iid}",
                "defaultWorkspaceMode": "worktree",
                "defaultLauncherId": "t3code",
                "reviewLabelPrefix": "review::",
                "reviewLabels": ["review::approved"],
                "allowMergeInApp": false,
                "enabled": true
            }],
            "ai": {
                "defaultWeeklyChannel": "t3code",
                "t3CliPath": "/Users/ahao/.local/bin/t3",
                "t3WeeklyProjectPath": "/tmp/repo",
                "genericBaseUrl": "https://api.openai.com/v1",
                "genericModel": "gpt-4.1-mini",
                "genericHasApiKey": true,
                "genericCliCommand": null
            },
            "weeklyReport": {
                "defaultMode": "lookback_days",
                "lookbackDays": 7,
                "templates": [{
                    "id": "personal-default",
                    "name": "个人周报",
                    "content": "## 本周完成",
                    "writeToDingtalk": true
                }],
                "lastProjectIds": ["proj-1"]
            },
            "customLaunchers": []
        }"###;
        let parsed: AppSettings = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(parsed.projects.len(), 1);
        assert_eq!(parsed.projects[0].remote_project_id, 122);
        assert_eq!(parsed.ai.generic_model, "gpt-4.1-mini");
        assert_eq!(parsed.weekly_report.templates.len(), 1);
    }

    #[test]
    fn get_settings_migrates_legacy_review_labels_and_keeps_custom_ones() {
        use crate::models::{ProjectConfig, ProjectRole};

        let db = CacheDb::open_in_memory().unwrap();

        let mut settings = AppSettings::default();
        settings.projects.push(ProjectConfig {
            id: "legacy".to_string(),
            account_id: "acc-1".to_string(),
            remote_project_id: 122,
            name: "杭州市规划局".to_string(),
            path_with_namespace: "g/hz".to_string(),
            web_url: "http://10.52.3.188/g/hz".to_string(),
            role: ProjectRole::Manager,
            default_board_id: None,
            review_label_prefix: "review::".to_string(),
            review_labels: vec![
                "review::pending".to_string(),
                "review::approved".to_string(),
            ],
            review_stage_labels: None,
            review_bot_health_url: None,
            done_labels: vec![],
            enabled: true,
        });
        settings.projects.push(ProjectConfig {
            id: "custom".to_string(),
            account_id: "acc-1".to_string(),
            remote_project_id: 123,
            name: "Custom".to_string(),
            path_with_namespace: "g/custom".to_string(),
            web_url: "http://10.52.3.188/g/custom".to_string(),
            role: ProjectRole::Participant,
            default_board_id: None,
            review_label_prefix: "qa::".to_string(),
            review_labels: vec!["qa::ready".to_string()],
            review_stage_labels: None,
            review_bot_health_url: None,
            done_labels: vec![],
            enabled: true,
        });
        db.save_settings(&settings).unwrap();

        let loaded = db.get_settings().unwrap();
        assert_eq!(loaded.projects[0].review_label_prefix, "ai-review");
        assert_eq!(loaded.projects[0].review_labels.len(), 7);
        assert!(loaded.projects[0]
            .review_labels
            .contains(&"ai-review::needed".to_string()));
        assert!(loaded.projects[0]
            .review_labels
            .contains(&"ai-review-running".to_string()));
        assert!(loaded.projects[0]
            .review_labels
            .contains(&"ai-review::ready-for-human".to_string()));

        assert_eq!(loaded.projects[1].review_label_prefix, "qa::");
        assert_eq!(loaded.projects[1].review_labels, vec!["qa::ready"]);

        // Explicit review_stage_labels using review:: prefix must NOT be clobbered by legacy migration.
        let mut settings2 = AppSettings::default();
        settings2.projects.push(ProjectConfig {
            id: "explicit-review-prefix".to_string(),
            account_id: "acc-1".to_string(),
            remote_project_id: 124,
            name: "Explicit".to_string(),
            path_with_namespace: "g/exp".to_string(),
            web_url: "http://10.52.3.188/g/exp".to_string(),
            role: ProjectRole::Participant,
            default_board_id: None,
            review_label_prefix: "review::".to_string(),
            review_labels: vec!["review::todo".to_string()],
            review_stage_labels: Some(crate::models::MrReviewStageLabels {
                pending: vec!["review::todo".to_string()],
                running: vec![],
                changes_requested: vec![],
                needs_human: vec![],
                ready_for_human: vec!["review::approved".to_string()],
            }),
            review_bot_health_url: None,
            done_labels: vec![],
            enabled: true,
        });
        db.save_settings(&settings2).unwrap();
        let loaded2 = db.get_settings().unwrap();
        assert_eq!(loaded2.projects[0].review_label_prefix, "review::");
        assert_eq!(
            loaded2.projects[0].review_stage_labels.as_ref().unwrap().pending,
            vec!["review::todo"]
        );
    }
}
