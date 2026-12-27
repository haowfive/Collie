use serde::{Deserialize, Serialize};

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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceMode {
    Worktree,
    Current,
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
    pub local_repo_path: Option<String>,
    #[serde(default = "default_base_branch")]
    pub default_base_branch: String,
    #[serde(default = "default_branch_template")]
    pub branch_template: String,
    #[serde(default = "default_bug_branch_template")]
    pub bug_branch_template: String,
    #[serde(default = "default_workspace_mode")]
    pub default_workspace_mode: WorkspaceMode,
    #[serde(default = "default_launcher_id")]
    pub default_launcher_id: String,
    #[serde(default = "default_review_prefix")]
    pub review_label_prefix: String,
    #[serde(default)]
    pub review_labels: Vec<String>,
    #[serde(default)]
    pub allow_merge_in_app: bool,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_base_branch() -> String {
    "origin/develop".to_string()
}
fn default_branch_template() -> String {
    "feat/issue-{iid}".to_string()
}
fn default_bug_branch_template() -> String {
    "fix/issue-{iid}".to_string()
}
fn default_workspace_mode() -> WorkspaceMode {
    WorkspaceMode::Worktree
}
fn default_launcher_id() -> String {
    "t3code".to_string()
}
fn default_review_prefix() -> String {
    "review::".to_string()
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig {
    #[serde(default = "default_ai_channel")]
    pub default_weekly_channel: String, // "t3code" | "generic"
    #[serde(default = "default_t3_cli_path")]
    pub t3_cli_path: String,
    pub t3_weekly_project_path: Option<String>,
    #[serde(default)]
    pub generic_base_url: String,
    #[serde(default)]
    pub generic_model: String,
    #[serde(default)]
    pub generic_has_api_key: bool,
    pub generic_cli_command: Option<String>,
}

fn default_ai_channel() -> String {
    "t3code".to_string()
}
fn default_t3_cli_path() -> String {
    "/Users/ahao/.local/bin/t3".to_string()
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            default_weekly_channel: default_ai_channel(),
            t3_cli_path: default_t3_cli_path(),
            t3_weekly_project_path: None,
            generic_base_url: String::new(),
            generic_model: String::new(),
            generic_has_api_key: false,
            generic_cli_command: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyTemplate {
    pub id: String,
    pub name: String,
    pub content: String,
    #[serde(default)]
    pub write_to_dingtalk: bool,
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
}

fn default_weekly_mode() -> String {
    "lookback_days".to_string()
}
fn default_lookback_days() -> i64 {
    7
}

impl Default for WeeklyReportConfig {
    fn default() -> Self {
        Self {
            default_mode: default_weekly_mode(),
            lookback_days: 7,
            templates: vec![
                WeeklyTemplate {
                    id: "personal-default".to_string(),
                    name: "个人周报标准模板".to_string(),
                    content: "## 本周完成\n- [项目名] 事项描述（耗时）\n\n## 进行中\n- [项目名] 当前进展与风险\n\n## 下周计划\n- 计划推进事项".to_string(),
                    write_to_dingtalk: true,
                },
                WeeklyTemplate {
                    id: "manager-default".to_string(),
                    name: "项目进展汇报模板（管理者）".to_string(),
                    content: "## 迭代与 Milestone 进展\n- 总体完成率与关键交付\n\n## 核心 MR 与代码质量\n- 本周合并核心改动与审核情况\n\n## 风险与下周重点\n- 阻塞项与排期安排".to_string(),
                    write_to_dingtalk: false,
                },
            ],
            last_project_ids: vec![],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomLauncher {
    pub id: String,
    pub name: String,
    pub kind: String, // "terminal_cli" | "editor" | "custom"
    pub command_template: String,
    pub terminal_app: Option<String>,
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
    #[serde(default)]
    pub custom_launchers: Vec<CustomLauncher>,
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
            custom_launchers: vec![
                CustomLauncher {
                    id: "codex_cli".to_string(),
                    name: "Codex CLI（终端）".to_string(),
                    kind: "terminal_cli".to_string(),
                    command_template: "codex \"$(cat {prompt_file})\"".to_string(),
                    terminal_app: Some("Terminal".to_string()),
                },
                CustomLauncher {
                    id: "cursor".to_string(),
                    name: "Cursor".to_string(),
                    kind: "editor".to_string(),
                    command_template: "cursor {worktree_path}".to_string(),
                    terminal_app: None,
                },
            ],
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
pub struct LinkedThreadInfo {
    pub thread_id: String,
    pub launcher_id: String,
    pub repo_path: String,
    pub branch_name: Option<String>,
    pub base_branch: Option<String>,
    pub worktree_path: Option<String>,
    pub managed_by_collie: bool,
    pub status: String, // "running" | "waiting" | "completed" | "idle" | "unknown"
    pub waiting_for_input: bool,
    pub last_reply: Option<String>,
    pub updated_at: Option<String>,
    pub link: Option<String>,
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
    pub linked_thread: Option<LinkedThreadInfo>,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchInfo {
    pub name: String,
    pub is_remote: bool,
    pub is_current: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoStatus {
    pub is_git_repo: bool,
    pub is_dirty: bool,
    pub current_branch: Option<String>,
    pub branches: Vec<GitBranchInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchIssueRequest {
    pub project_id: String,
    pub issue_iid: u64,
    pub launcher_id: String,
    pub base_branch: String,
    pub new_branch: String,
    pub fetch_first: bool,
    pub workspace_mode: WorkspaceMode,
    pub user_note: String,
    pub move_to_list_id: Option<String>,
    pub board_id: Option<u64>,
    pub from_list_id: Option<String>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub model_option: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchIssueResult {
    pub linked_thread: Option<LinkedThreadInfo>,
    pub message: String,
    pub copied_to_clipboard: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeSuggestion {
    pub project_id: String,
    pub issue_iid: u64,
    pub suggested_seconds: i64,
    pub suggested_label: String,
    pub thread_active_seconds: i64,
    pub git_active_seconds: i64,
    pub commit_count: usize,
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
    pub time_spent_human: Option<String>,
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
    pub channel: String,     // "t3code" | "generic"
    pub template_content: String,
    pub items: Vec<WeeklyMaterialItem>,
    pub extra_notes: String,
    pub write_to_dingtalk: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyReportResult {
    pub channel: String,
    pub content: String,
    pub thread_id: Option<String>,
    pub thread_link: Option<String>,
}
