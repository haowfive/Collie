use crate::models::{AppSettings, LinkedThreadInfo, OverviewSnapshot, ProjectSnapshot};
use crate::secrets::collie_home_dir;
use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashMap;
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
            CREATE TABLE IF NOT EXISTS issue_threads (
                project_id TEXT NOT NULL,
                issue_iid INTEGER NOT NULL,
                thread_json TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (project_id, issue_iid)
            );
            CREATE TABLE IF NOT EXISTS thread_activity (
                thread_id TEXT NOT NULL,
                observed_at INTEGER NOT NULL,
                PRIMARY KEY (thread_id, observed_at)
            );
            CREATE INDEX IF NOT EXISTS idx_thread_activity_thread
                ON thread_activity (thread_id, observed_at);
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
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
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

    pub fn get_issue_thread(
        &self,
        project_id: &str,
        issue_iid: u64,
    ) -> Result<Option<LinkedThreadInfo>> {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT thread_json FROM issue_threads WHERE project_id = ?1 AND issue_iid = ?2",
                params![project_id, issue_iid as i64],
                |row| row.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(Some(serde_json::from_str(&json)?)),
            None => Ok(None),
        }
    }

    pub fn get_project_threads(&self, project_id: &str) -> Result<HashMap<u64, LinkedThreadInfo>> {
        let mut stmt = self
            .conn
            .prepare("SELECT issue_iid, thread_json FROM issue_threads WHERE project_id = ?1")?;
        let rows = stmt.query_map(params![project_id], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut out = HashMap::new();
        for row in rows {
            let (iid, json) = row?;
            if let Ok(info) = serde_json::from_str::<LinkedThreadInfo>(&json) {
                out.insert(iid as u64, info);
            }
        }
        Ok(out)
    }

    pub fn save_issue_thread(
        &self,
        project_id: &str,
        issue_iid: u64,
        info: &LinkedThreadInfo,
    ) -> Result<()> {
        let json = serde_json::to_string(info)?;
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO issue_threads (project_id, issue_iid, thread_json, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(project_id, issue_iid) DO UPDATE SET
                thread_json = excluded.thread_json,
                updated_at = excluded.updated_at",
            params![project_id, issue_iid as i64, json, now],
        )?;
        Ok(())
    }

    pub fn delete_issue_thread(&self, project_id: &str, issue_iid: u64) -> Result<()> {
        self.conn.execute(
            "DELETE FROM issue_threads WHERE project_id = ?1 AND issue_iid = ?2",
            params![project_id, issue_iid as i64],
        )?;
        Ok(())
    }

    pub fn record_thread_activity(&self, thread_id: &str, observed_at: i64) -> Result<()> {
        self.conn.execute(
            "INSERT OR IGNORE INTO thread_activity (thread_id, observed_at) VALUES (?1, ?2)",
            params![thread_id, observed_at],
        )?;
        Ok(())
    }

    pub fn record_thread_activities(&self, thread_id: &str, timestamps: &[i64]) -> Result<()> {
        for &ts in timestamps {
            self.record_thread_activity(thread_id, ts)?;
        }
        Ok(())
    }

    pub fn get_thread_activity(&self, thread_id: &str) -> Result<Vec<i64>> {
        let mut stmt = self.conn.prepare(
            "SELECT observed_at FROM thread_activity WHERE thread_id = ?1 ORDER BY observed_at ASC",
        )?;
        let rows = stmt.query_map(params![thread_id], |row| row.get::<_, i64>(0))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::AccountStatus;

    #[test]
    fn cache_db_roundtrips_settings_overview_snapshots_threads_and_activity() {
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

        let thread = LinkedThreadInfo {
            thread_id: "th-123".to_string(),
            launcher_id: "t3code".to_string(),
            repo_path: "/tmp/repo".to_string(),
            branch_name: Some("feat/issue-42".to_string()),
            base_branch: Some("origin/develop".to_string()),
            worktree_path: None,
            managed_by_collie: false,
            status: "running".to_string(),
            waiting_for_input: false,
            last_reply: Some("Investigating".to_string()),
            updated_at: Some("2026-12-27T08:10:00Z".to_string()),
            link: None,
        };
        db.save_issue_thread("proj-1", 42, &thread).unwrap();
        let loaded_thread = db.get_issue_thread("proj-1", 42).unwrap().unwrap();
        assert_eq!(loaded_thread.thread_id, "th-123");
        assert_eq!(db.get_project_threads("proj-1").unwrap().len(), 1);

        db.record_thread_activities("th-123", &[1_700_000_600, 1_700_000_000, 1_700_000_600])
            .unwrap();
        assert_eq!(
            db.get_thread_activity("th-123").unwrap(),
            vec![1_700_000_000, 1_700_000_600]
        );

        db.delete_issue_thread("proj-1", 42).unwrap();
        assert!(db.get_issue_thread("proj-1", 42).unwrap().is_none());
    }
}
