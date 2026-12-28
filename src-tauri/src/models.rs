use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    Gitlab,
    Github,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProjectRole {
    Participant,
    Manager,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceAccount {
    pub id: String,
    pub name: String,
    pub provider: ProviderKind,
    pub base_url: String,
    pub username: Option<String>,
    pub user_id: Option<u64>,
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub insecure_tls: bool,
    #[serde(default = "default_timeout_secs")]
    pub timeout_secs: u64,
    #[serde(default)]
    pub has_token: bool,
}

fn default_timeout_secs() -> u64 {
    3
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MrReviewStageLabels {
    #[serde(default)]
    pub pending: Vec<String>,
    #[serde(default)]
    pub running: Vec<String>,
    #[serde(default)]
    pub changes_requested: Vec<String>,
    #[serde(default)]
    pub needs_human: Vec<String>,
    #[serde(default)]
    pub ready_for_human: Vec<String>,
}

impl MrReviewStageLabels {
    pub fn all_labels(&self) -> Vec<String> {
        let mut out = Vec::new();
        for list in [
            &self.pending,
            &self.running,
            &self.changes_requested,
            &self.needs_human,
            &self.ready_for_human,
        ] {
            for item in list {
                let t = item.trim();
                if !t.is_empty()
                    && !out
                        .iter()
                        .any(|existing: &String| existing.eq_ignore_ascii_case(t) || existing.to_lowercase() == t.to_lowercase())
                {
                    out.push(t.to_string());
                }
            }
        }
        out
    }

    pub fn non_pending_labels(&self) -> Vec<String> {
        let mut out = Vec::new();
        for list in [
            &self.running,
            &self.changes_requested,
            &self.needs_human,
            &self.ready_for_human,
        ] {
            for item in list {
                let t = item.trim();
                if !t.is_empty() {
                    out.push(t.to_string());
                }
            }
        }
        out
    }
}

impl ProjectConfig {
    pub fn matches_review_label(&self, label_name: &str) -> bool {
        let target = label_name.trim().to_lowercase();
        if target.is_empty() {
            return false;
        }
        if let Some(stages) = &self.review_stage_labels {
            if stages
                .all_labels()
                .iter()
                .any(|s| s.trim().to_lowercase() == target)
            {
                return true;
            }
        }
        let prefix = self.review_label_prefix.trim().to_lowercase();
        if !prefix.is_empty() && target.starts_with(&prefix) {
            return true;
        }
        self.review_labels
            .iter()
            .any(|r| r.trim().to_lowercase() == target)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectConfig {
    pub id: String,
    pub account_id: String,
    pub remote_project_id: u64,
    pub name: String,
    pub path_with_namespace: String,
    pub web_url: String,
    pub role: ProjectRole,
    pub default_board_id: Option<u64>,
    #[serde(default = "default_review_prefix")]
    pub review_label_prefix: String,
    #[serde(default)]
    pub review_labels: Vec<String>,
    #[serde(default)]
    pub review_stage_labels: Option<MrReviewStageLabels>,
    #[serde(default)]
    pub review_bot_health_url: Option<String>,
    #[serde(default)]
    pub done_labels: Vec<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

pub const DEFAULT_MR_REVIEW_PREFIX: &str = "ai-review";
pub const DEFAULT_MR_REVIEW_LABELS: &[&str] = &[
    "ai-review::needed",
    "ai-review-running",
    "ai-review-retrying",
    "ai-review-paused",
    "ai-review::changes-requested",
    "ai-review::needs-human",
    "ai-review::ready-for-human",
];

fn default_review_prefix() -> String {
    DEFAULT_MR_REVIEW_PREFIX.to_string()
}
fn default_true() -> bool {
    true
}

fn default_ai_provider() -> String {
    "openai".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig {
    #[serde(default = "default_ai_provider")]
    pub provider: String, // "openai" | "codex"
    #[serde(default)]
    pub generic_base_url: String,
    #[serde(default)]
    pub generic_model: String,
    #[serde(default)]
    pub generic_has_api_key: bool,
    #[serde(default)]
    pub available_models: Vec<String>,
    #[serde(default)]
    pub codex_model: String,
    #[serde(default)]
    pub codex_available_models: Vec<String>,
    pub generic_cli_command: Option<String>,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            provider: default_ai_provider(),
            generic_base_url: String::new(),
            generic_model: String::new(),
            generic_has_api_key: false,
            available_models: Vec::new(),
            codex_model: String::new(),
            codex_available_models: Vec::new(),
            generic_cli_command: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConnectionTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub models: Vec<String>,
    pub tested_model: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyTemplate {
    pub id: String,
    pub name: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyReportConfig {
    #[serde(default = "default_weekly_mode")]
    pub default_mode: String, // "lookback_days" | "this_week"
    #[serde(default = "default_lookback_days")]
    pub lookback_days: i64,
    #[serde(default)]
    pub templates: Vec<WeeklyTemplate>,
    #[serde(default)]
    pub last_project_ids: Vec<String>,
    #[serde(default)]
    pub project_status_filters: HashMap<String, Vec<String>>,
}

fn default_weekly_mode() -> String {
    "lookback_days".to_string()
}
fn default_lookback_days() -> i64 {
    7
}

pub const LEGACY_PERSONAL_WEEKLY_TEMPLATE: &str = "## 本周完成\n- [项目名] 事项描述（耗时）\n\n## 进行中\n- [项目名] 当前进展与风险\n\n## 下周计划\n- 计划推进事项";

pub const DEFAULT_PERSONAL_WEEKLY_TEMPLATE: &str = "## 本周完成\n项目名称【X人日】\n1、功能模块或工作主题\n1）具体交付与优化内容（#Issue号）\n2）具体交付与优化内容（#Issue号）\n2、功能模块或工作主题\n1）具体交付与优化内容（#Issue号）\n\n其他：\n补充事项内容（无则省略）\n\n## 进行中\n- [项目名] 当前进展与风险\n\n## 下周计划\n- 计划推进事项";

impl Default for WeeklyReportConfig {
    fn default() -> Self {
        Self {
            default_mode: default_weekly_mode(),
            lookback_days: 7,
            templates: vec![
                WeeklyTemplate {
                    id: "personal-default".to_string(),
                    name: "个人周报标准模板".to_string(),
                    content: DEFAULT_PERSONAL_WEEKLY_TEMPLATE.to_string(),
                },
                WeeklyTemplate {
                    id: "manager-default".to_string(),
                    name: "项目进展汇报模板（管理者）".to_string(),
                    content: "## 迭代与 Milestone 进展\n- 总体完成率与关键交付\n\n## 核心 MR 与代码质量\n- 本周合并核心改动与审核情况\n\n## 风险与下周重点\n- 阻塞项与排期安排".to_string(),
                },
            ],
            last_project_ids: vec![],
            project_status_filters: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_shortcut")]
    pub shortcut: String,
    #[serde(default = "default_theme")]
    pub theme: String, // "system" | "light" | "dark"
    #[serde(default)]
    pub demo_mode: bool,
    #[serde(default)]
    pub accounts: Vec<SourceAccount>,
    #[serde(default)]
    pub projects: Vec<ProjectConfig>,
    #[serde(default)]
    pub ai: AiConfig,
    #[serde(default)]
    pub weekly_report: WeeklyReportConfig,
}

fn default_shortcut() -> String {
    "Alt+Shift+K".to_string()
}
fn default_theme() -> String {
    "system".to_string()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            shortcut: default_shortcut(),
            theme: default_theme(),
            demo_mode: false,
            accounts: vec![],
            projects: vec![],
            ai: AiConfig::default(),
            weekly_report: WeeklyReportConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteProjectOption {
    pub id: u64,
    pub name: String,
    pub path_with_namespace: String,
    pub web_url: String,
    pub default_branch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelInfo {
    pub name: String,
    pub color: String,
    pub text_color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserRef {
    pub id: u64,
    pub name: String,
    pub username: String,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MilestoneInfo {
    pub id: u64,
    pub iid: u64,
    pub title: String,
    pub state: String,
    pub due_date: Option<String>,
    pub web_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TimeStats {
    pub time_estimate: i64,
    pub total_time_spent: i64,
    pub human_time_estimate: Option<String>,
    pub human_total_time_spent: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardList {
    pub id: String,
    pub list_type: String, // "backlog" | "label" | "milestone" | "assignee" | "closed"
    pub position: i32,
    pub title: String,
    pub color: Option<String>,
    pub label_name: Option<String>,
    pub milestone_id: Option<u64>,
    pub assignee_id: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardInfo {
    pub id: u64,
    pub name: String,
    pub hide_backlog_list: bool,
    pub hide_closed_list: bool,
    pub lists: Vec<BoardList>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueItem {
    pub id: u64,
    pub iid: u64,
    pub project_id: String,
    pub remote_project_id: u64,
    pub project_name: String,
    pub title: String,
    pub description: String,
    pub state: String, // "opened" | "closed"
    pub labels: Vec<LabelInfo>,
    pub assignees: Vec<UserRef>,
    pub author: Option<UserRef>,
    pub milestone: Option<MilestoneInfo>,
    pub time_stats: TimeStats,
    pub user_notes_count: u64,
    pub merge_requests_count: u64,
    pub web_url: String,
    pub created_at: String,
    pub updated_at: String,
    pub closed_at: Option<String>,
    pub has_mention_for_me: bool,
    pub todo_id: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeRequestItem {
    pub id: u64,
    pub iid: u64,
    pub project_id: String,
    pub remote_project_id: u64,
    pub project_name: String,
    pub title: String,
    pub description: String,
    pub state: String, // "opened" | "merged" | "closed"
    pub source_branch: String,
    pub target_branch: String,
    pub author: Option<UserRef>,
    pub assignees: Vec<UserRef>,
    pub reviewers: Vec<UserRef>,
    pub labels: Vec<LabelInfo>,
    pub review_labels: Vec<LabelInfo>,
    pub pipeline_status: Option<String>,
    pub has_conflicts: bool,
    pub draft: bool,
    pub user_notes_count: u64,
    pub changes_count: Option<String>,
    pub web_url: String,
    pub created_at: String,
    pub updated_at: String,
    pub merged_at: Option<String>,
    pub has_mention_for_me: bool,
    pub todo_id: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub id: u64,
    pub account_id: String,
    pub project_id: Option<String>,
    pub remote_project_id: u64,
    pub project_name: String,
    pub target_type: String, // "Issue" | "MergeRequest"
    pub target_iid: u64,
    pub target_title: String,
    pub action_name: String,
    pub body: String,
    pub author: Option<UserRef>,
    pub target_url: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteItem {
    pub id: u64,
    pub body: String,
    pub author: Option<UserRef>,
    pub created_at: String,
    pub system: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSnapshot {
    pub project_id: String,
    pub synced_at: String,
    pub offline: bool,
    pub error_message: Option<String>,
    pub boards: Vec<BoardInfo>,
    pub active_board_id: Option<u64>,
    pub issues: Vec<IssueItem>,
    pub merge_requests: Vec<MergeRequestItem>,
    pub milestones: Vec<MilestoneInfo>,
    pub members: Vec<UserRef>,
    pub labels: Vec<LabelInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewSnapshot {
    pub synced_at: String,
    pub todos: Vec<TodoItem>,
    pub account_statuses: Vec<AccountStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountStatus {
    pub account_id: String,
    pub account_name: String,
    pub offline: bool,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveIssueColumnRequest {
    pub project_id: String,
    pub issue_iid: u64,
    pub board_id: u64,
    pub from_list_id: String,
    pub to_list_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReorderIssueRequest {
    pub project_id: String,
    pub issue_iid: u64,
    pub move_after_id: Option<u64>,
    pub move_before_id: Option<u64>,
}

pub fn reorder_issue_in_vec(
    issues: &mut Vec<IssueItem>,
    issue_iid: u64,
    move_after_id: Option<u64>,
    move_before_id: Option<u64>,
) -> bool {
    let Some(pos) = issues.iter().position(|i| i.iid == issue_iid) else {
        return false;
    };
    let item = issues.remove(pos);
    if let Some(after_id) = move_after_id {
        if let Some(idx) = issues.iter().position(|i| i.id == after_id) {
            issues.insert(idx + 1, item);
            return true;
        }
    }
    if let Some(before_id) = move_before_id {
        if let Some(idx) = issues.iter().position(|i| i.id == before_id) {
            issues.insert(idx, item);
            return true;
        }
    }
    issues.push(item);
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateIssueMetaRequest {
    pub project_id: String,
    pub issue_iid: u64,
    pub assignee_ids: Option<Vec<u64>>,
    pub milestone_id: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeMergeRequestRequest {
    pub project_id: String,
    pub mr_iid: u64,
    #[serde(default)]
    pub squash: bool,
    #[serde(default)]
    pub should_remove_source_branch: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestMrReviewRequest {
    pub project_id: String,
    pub mr_iid: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReviewBotJobSummary {
    #[serde(default)]
    pub project: String,
    #[serde(default)]
    pub project_id: Option<u64>,
    #[serde(default)]
    pub mr_iid: u64,
    #[serde(default)]
    pub started_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewBotHealthStatus {
    pub reachable: bool,
    pub ok: bool,
    pub mode: Option<String>,
    pub offline: bool,
    pub active_count: usize,
    pub queued_count: usize,
    pub current_jobs: Vec<ReviewBotJobSummary>,
    pub error: Option<String>,
}

pub fn resolve_mr_review_trigger_label(project: &ProjectConfig) -> String {
    if let Some(stages) = &project.review_stage_labels {
        if let Some(first_pending) = stages
            .pending
            .iter()
            .map(|s| s.trim())
            .find(|s| !s.is_empty())
        {
            return first_pending.to_string();
        }
    }

    let non_pending_lower: Vec<String> = project
        .review_stage_labels
        .as_ref()
        .map(|s| {
            s.non_pending_labels()
                .into_iter()
                .map(|l| l.trim().to_lowercase())
                .collect()
        })
        .unwrap_or_default();

    let is_non_pending = |name: &str| {
        let lower = name.trim().to_lowercase();
        non_pending_lower.iter().any(|n| n == &lower)
    };

    if let Some(found) = project
        .review_labels
        .iter()
        .map(|s| s.trim())
        .find(|s| !s.is_empty() && !is_non_pending(s) && s.to_lowercase().contains("needed"))
    {
        return found.to_string();
    }

    let prefix = project.review_label_prefix.trim().trim_end_matches("::");
    if !prefix.is_empty() {
        return format!("{prefix}::needed");
    }

    if let Some(first) = project
        .review_labels
        .iter()
        .map(|s| s.trim())
        .find(|s| !s.is_empty() && !is_non_pending(s))
    {
        return first.to_string();
    }
    "ai-review::needed".to_string()
}

pub fn compute_mr_request_review_labels(
    current_labels: &[String],
    project: &ProjectConfig,
) -> (String, Vec<String>) {
    let trigger = resolve_mr_review_trigger_label(project);
    let trigger_lower = trigger.trim().to_lowercase();
    let prefix = project.review_label_prefix.trim().trim_end_matches("::");
    let prefix_lower = prefix.to_lowercase();
    let scoped_prefix = if prefix_lower.is_empty() {
        "ai-review::".to_string()
    } else {
        format!("{prefix_lower}::")
    };
    let mut process_labels: Vec<String> = vec![
        "ai-review-running".to_string(),
        "ai-review-retrying".to_string(),
        "ai-review-paused".to_string(),
    ];
    if !prefix_lower.is_empty() && prefix_lower != "ai-review" {
        process_labels.push(format!("{prefix_lower}-running"));
        process_labels.push(format!("{prefix_lower}-retrying"));
        process_labels.push(format!("{prefix_lower}-paused"));
    }
    let terminal_labels = [
        "ai-review::changes-requested",
        "ai-review::needs-human",
        "ai-review::ready-for-human",
    ];
    let stage_configured_lower: Vec<String> = project
        .review_stage_labels
        .as_ref()
        .map(|s| {
            s.all_labels()
                .into_iter()
                .map(|l| l.trim().to_lowercase())
                .collect()
        })
        .unwrap_or_default();
    let review_labels_lower: Vec<String> = project
        .review_labels
        .iter()
        .map(|r| r.trim().to_lowercase())
        .filter(|r| !r.is_empty())
        .collect();

    let mut next: Vec<String> = current_labels
        .iter()
        .filter(|lbl| {
            let lower = lbl.trim().to_lowercase();
            if lower == trigger_lower {
                return false;
            }
            if stage_configured_lower.iter().any(|s| s == &lower) {
                return false;
            }
            if process_labels.iter().any(|p| p == &lower)
                || terminal_labels.contains(&lower.as_str())
            {
                return false;
            }
            if lower.starts_with(&scoped_prefix) {
                return false;
            }
            if review_labels_lower.iter().any(|r| r == &lower) {
                return false;
            }
            true
        })
        .cloned()
        .collect();
    next.push(trigger.clone());
    (trigger, next)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeSuggestion {
    pub project_id: String,
    pub issue_iid: u64,
    pub suggested_seconds: i64,
    pub suggested_label: String,
    pub basis_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyMaterialItem {
    pub key: String,
    pub kind: String, // "issue" | "mr"
    pub project_id: String,
    pub project_name: String,
    pub iid: u64,
    pub title: String,
    pub status_tag: String,
    #[serde(default)]
    pub is_completed: bool,
    pub time_spent_human: Option<String>,
    #[serde(default)]
    pub time_spent_seconds: i64,
    pub updated_at: String,
    pub web_url: String,
    pub selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyReportRequest {
    pub start_date: String,
    pub end_date: String,
    pub perspective: String, // "personal" | "manager"
    pub template_content: String,
    pub items: Vec<WeeklyMaterialItem>,
    pub extra_notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyReportResult {
    pub mode: String, // "ai" | "codex" | "local"
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback_notice: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_project() -> ProjectConfig {
        ProjectConfig {
            id: "p1".to_string(),
            account_id: "a1".to_string(),
            remote_project_id: 146,
            name: "BidMind".to_string(),
            path_with_namespace: "linxiuxing/bidmind".to_string(),
            web_url: "http://10.52.3.188/linxiuxing/bidmind".to_string(),
            role: ProjectRole::Manager,
            default_board_id: None,
            review_label_prefix: "ai-review".to_string(),
            review_labels: DEFAULT_MR_REVIEW_LABELS
                .iter()
                .map(|s| s.to_string())
                .collect(),
            review_stage_labels: None,
            review_bot_health_url: None,
            done_labels: vec![],
            enabled: true,
        }
    }

    #[test]
    fn computes_request_review_labels_preserving_business_labels() {
        let project = sample_project();
        let current = vec![
            "backend".to_string(),
            "P1".to_string(),
            "ai-review::changes-requested".to_string(),
            "ai-review-paused".to_string(),
        ];
        let (trigger, next) = compute_mr_request_review_labels(&current, &project);
        assert_eq!(trigger, "ai-review::needed");
        assert_eq!(
            next,
            vec![
                "backend".to_string(),
                "P1".to_string(),
                "ai-review::needed".to_string()
            ]
        );
    }

    #[test]
    fn computes_request_review_labels_with_custom_chinese_stage_mapping() {
        let mut project = sample_project();
        project.review_label_prefix = String::new();
        project.review_labels = vec![];
        project.review_stage_labels = Some(MrReviewStageLabels {
            pending: vec!["待评审".to_string()],
            running: vec!["评审中".to_string()],
            changes_requested: vec!["打回修改".to_string()],
            needs_human: vec!["待确认".to_string()],
            ready_for_human: vec!["已通过".to_string()],
        });

        let current = vec!["前端".to_string(), "打回修改".to_string(), "P1".to_string()];
        let (trigger, next) = compute_mr_request_review_labels(&current, &project);
        assert_eq!(trigger, "待评审");
        assert_eq!(
            next,
            vec!["前端".to_string(), "P1".to_string(), "待评审".to_string()]
        );
    }

    #[test]
    fn partial_stage_mapping_never_picks_non_pending_label_as_trigger_and_strips_case_insensitively() {
        let mut project = sample_project();
        project.review_labels = vec!["已通过".to_string()];
        project.review_stage_labels = Some(MrReviewStageLabels {
            pending: vec![],
            running: vec![],
            changes_requested: vec![],
            needs_human: vec![],
            ready_for_human: vec!["已通过".to_string()],
        });
        let (trigger, next) = compute_mr_request_review_labels(
            &[
                "backend".to_string(),
                "已通过".to_string(),
                "AI-Review::Changes-Requested".to_string(),
            ],
            &project,
        );
        assert_eq!(trigger, "ai-review::needed");
        assert_eq!(
            next,
            vec!["backend".to_string(), "ai-review::needed".to_string()]
        );

        let mut custom_prefix = sample_project();
        custom_prefix.review_label_prefix = "qa".to_string();
        custom_prefix.review_labels = vec![];
        let (qa_trigger, qa_next) = compute_mr_request_review_labels(
            &["backend".to_string(), "qa-paused".to_string()],
            &custom_prefix,
        );
        assert_eq!(qa_trigger, "qa::needed");
        assert_eq!(
            qa_next,
            vec!["backend".to_string(), "qa::needed".to_string()]
        );
    }
}
