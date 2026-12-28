use crate::models::{
    compute_mr_request_review_labels, BoardInfo, BoardList, IssueItem, LabelInfo,
    MergeMergeRequestRequest, MergeRequestItem, MilestoneInfo, MoveIssueColumnRequest, NoteItem,
    ProjectConfig, ProjectSnapshot, RemoteProjectOption, ReorderIssueRequest,
    ReviewBotHealthStatus, ReviewBotJobSummary, SourceAccount, TimeStats, TodoItem,
    UpdateIssueMetaRequest, UserRef,
};
use crate::providers::{compute_column_move_mutation, IssueColumnMutation};
use anyhow::{anyhow, Context, Result};
use base64::Engine;
use chrono::Utc;
use reqwest::{Client, Url};
use serde::Deserialize;
use std::collections::HashMap;
use std::time::Duration;

pub fn is_private_or_local_url(base_url: &str) -> bool {
    let Ok(url) = Url::parse(base_url.trim()) else {
        return false;
    };
    let Some(raw_host) = url.host_str() else {
        return false;
    };
    let host = raw_host.trim_matches(|c| c == '[' || c == ']');
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        return match ip {
            std::net::IpAddr::V4(v4) => v4.is_private() || v4.is_loopback() || v4.is_link_local(),
            std::net::IpAddr::V6(v6) => {
                v6.is_loopback() || ((v6.segments()[0] & 0xfe00) == 0xfc00)
            }
        };
    }
    let lower = host.to_ascii_lowercase();
    lower == "localhost" || lower.ends_with(".local") || lower.ends_with(".internal")
}

pub fn build_http_client(
    timeout_secs: u64,
    insecure_tls: bool,
    bypass_proxy: bool,
) -> Result<Client> {
    let connect_secs = timeout_secs.max(1);
    let request_secs = timeout_secs.max(20);
    let mut builder = Client::builder()
        .connect_timeout(Duration::from_secs(connect_secs))
        .timeout(Duration::from_secs(request_secs))
        .danger_accept_invalid_certs(insecure_tls)
        .user_agent("Collie/0.1.0");
    if bypass_proxy {
        // Bypass local HTTP proxies (e.g. Clash) so LAN/aTrust VPN routes directly,
        // and avoid reusing idle sockets that zero-trust tunnels (aTrustXtunnel) reset.
        builder = builder.no_proxy().pool_max_idle_per_host(0);
    }
    builder.build().context("创建 HTTP 客户端失败")
}

pub fn normalize_base_url(base_url: &str) -> String {
    base_url.trim().trim_end_matches('/').to_string()
}

fn api_url(account: &SourceAccount, path: &str) -> String {
    format!("{}/api/v4{}", normalize_base_url(&account.base_url), path)
}

async fn check_response(resp: reqwest::Response) -> Result<reqwest::Response> {
    let status = resp.status();
    if status.is_success() {
        return Ok(resp);
    }
    let body = resp.text().await.unwrap_or_default();
    let snippet: String = body.chars().take(240).collect();
    Err(anyhow!("HTTP {} {}", status.as_u16(), snippet))
}

#[derive(Debug, Deserialize)]
pub(crate) struct RawGitLabUser {
    id: u64,
    name: String,
    username: String,
    avatar_url: Option<String>,
}

impl From<RawGitLabUser> for UserRef {
    fn from(u: RawGitLabUser) -> Self {
        Self {
            id: u.id,
            name: u.name,
            username: u.username,
            avatar_url: u.avatar_url,
        }
    }
}

#[derive(Debug, Deserialize)]
struct RawGitLabProject {
    id: u64,
    name: String,
    path_with_namespace: String,
    web_url: String,
    default_branch: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
pub(crate) struct RawGitLabLabel {
    pub name: String,
    #[serde(default = "default_label_color")]
    pub color: String,
    pub text_color: Option<String>,
}

fn default_label_color() -> String {
    "#64748b".to_string()
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum RawLabelEntry {
    Object(RawGitLabLabel),
    Name(String),
}

#[derive(Debug, Deserialize, Clone)]
pub(crate) struct RawGitLabMilestone {
    pub id: u64,
    #[serde(default)]
    pub iid: u64,
    pub title: String,
    #[serde(default = "default_milestone_state")]
    pub state: String,
    pub due_date: Option<String>,
    pub web_url: Option<String>,
}

fn default_milestone_state() -> String {
    "active".to_string()
}

impl From<RawGitLabMilestone> for MilestoneInfo {
    fn from(m: RawGitLabMilestone) -> Self {
        Self {
            id: m.id,
            iid: m.iid,
            title: m.title,
            state: m.state,
            due_date: m.due_date,
            web_url: m.web_url,
        }
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct RawGitLabBoardList {
    pub id: u64,
    #[serde(default)]
    pub position: i32,
    pub list_type: Option<String>,
    pub label: Option<RawGitLabLabel>,
    pub milestone: Option<RawGitLabMilestone>,
    pub assignee: Option<RawGitLabUser>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct RawGitLabBoard {
    pub id: u64,
    pub name: String,
    #[serde(default)]
    pub hide_backlog_list: bool,
    #[serde(default)]
    pub hide_closed_list: bool,
    #[serde(default)]
    pub lists: Vec<RawGitLabBoardList>,
}

#[derive(Debug, Deserialize, Default)]
struct RawGitLabTimeStats {
    #[serde(default)]
    time_estimate: i64,
    #[serde(default)]
    total_time_spent: i64,
    human_time_estimate: Option<String>,
    human_total_time_spent: Option<String>,
}

impl From<RawGitLabTimeStats> for TimeStats {
    fn from(t: RawGitLabTimeStats) -> Self {
        Self {
            time_estimate: t.time_estimate,
            total_time_spent: t.total_time_spent,
            human_time_estimate: t.human_time_estimate,
            human_total_time_spent: t.human_total_time_spent,
        }
    }
}

#[derive(Debug, Deserialize)]
struct RawGitLabIssue {
    id: u64,
    iid: u64,
    #[serde(default)]
    project_id: u64,
    title: String,
    #[serde(default)]
    description: Option<String>,
    state: String,
    #[serde(default)]
    labels: Vec<RawLabelEntry>,
    #[serde(default)]
    assignees: Vec<RawGitLabUser>,
    author: Option<RawGitLabUser>,
    milestone: Option<RawGitLabMilestone>,
    #[serde(default)]
    time_stats: RawGitLabTimeStats,
    #[serde(default)]
    user_notes_count: u64,
    #[serde(default)]
    merge_requests_count: u64,
    web_url: String,
    created_at: String,
    updated_at: String,
    closed_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawGitLabPipeline {
    status: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawGitLabMr {
    id: u64,
    iid: u64,
    #[serde(default)]
    project_id: u64,
    title: String,
    #[serde(default)]
    description: Option<String>,
    state: String,
    source_branch: String,
    target_branch: String,
    author: Option<RawGitLabUser>,
    #[serde(default)]
    assignees: Vec<RawGitLabUser>,
    #[serde(default)]
    reviewers: Vec<RawGitLabUser>,
    #[serde(default)]
    labels: Vec<RawLabelEntry>,
    head_pipeline: Option<RawGitLabPipeline>,
    pipeline: Option<RawGitLabPipeline>,
    #[serde(default)]
    has_conflicts: bool,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    work_in_progress: bool,
    #[serde(default)]
    user_notes_count: u64,
    changes_count: Option<String>,
    web_url: String,
    created_at: String,
    updated_at: String,
    merged_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawGitLabTodoProject {
    id: u64,
    name: String,
    name_with_namespace: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawGitLabTodoTarget {
    iid: Option<u64>,
    title: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawGitLabTodo {
    id: u64,
    project: Option<RawGitLabTodoProject>,
    target_type: String,
    target: Option<RawGitLabTodoTarget>,
    action_name: String,
    #[serde(default)]
    body: String,
    author: Option<RawGitLabUser>,
    target_url: String,
    created_at: String,
}

#[derive(Debug, Deserialize)]
struct RawGitLabNote {
    id: u64,
    body: String,
    author: Option<RawGitLabUser>,
    created_at: String,
    #[serde(default)]
    system: bool,
}

pub(crate) fn parse_gitlab_boards(raw_boards: Vec<RawGitLabBoard>) -> Vec<BoardInfo> {
    if raw_boards.is_empty() {
        return vec![BoardInfo {
            id: 0,
            name: "默认看板".to_string(),
            hide_backlog_list: false,
            hide_closed_list: false,
            lists: vec![
                BoardList {
                    id: "backlog".to_string(),
                    list_type: "backlog".to_string(),
                    position: -1,
                    title: "Open / Backlog".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "closed".to_string(),
                    list_type: "closed".to_string(),
                    position: 9999,
                    title: "Closed".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: None,
                    assignee_id: None,
                },
            ],
        }];
    }

    raw_boards
        .into_iter()
        .map(|board| {
            let mut lists: Vec<BoardList> = board
                .lists
                .into_iter()
                .filter_map(|raw| {
                    if let Some(label) = raw.label {
                        return Some(BoardList {
                            id: format!("list-{}", raw.id),
                            list_type: "label".to_string(),
                            position: raw.position,
                            title: label.name.clone(),
                            color: Some(label.color),
                            label_name: Some(label.name),
                            milestone_id: None,
                            assignee_id: None,
                        });
                    }
                    if let Some(milestone) = raw.milestone {
                        return Some(BoardList {
                            id: format!("list-{}", raw.id),
                            list_type: "milestone".to_string(),
                            position: raw.position,
                            title: milestone.title,
                            color: Some("#6366f1".to_string()),
                            label_name: None,
                            milestone_id: Some(milestone.id),
                            assignee_id: None,
                        });
                    }
                    if let Some(assignee) = raw.assignee {
                        return Some(BoardList {
                            id: format!("list-{}", raw.id),
                            list_type: "assignee".to_string(),
                            position: raw.position,
                            title: assignee.name,
                            color: Some("#0ea5e9".to_string()),
                            label_name: None,
                            milestone_id: None,
                            assignee_id: Some(assignee.id),
                        });
                    }
                    match raw.list_type.as_deref() {
                        Some("backlog") => Some(BoardList {
                            id: "backlog".to_string(),
                            list_type: "backlog".to_string(),
                            position: -1,
                            title: "Open / Backlog".to_string(),
                            color: None,
                            label_name: None,
                            milestone_id: None,
                            assignee_id: None,
                        }),
                        Some("closed") => Some(BoardList {
                            id: "closed".to_string(),
                            list_type: "closed".to_string(),
                            position: 9999,
                            title: "Closed".to_string(),
                            color: None,
                            label_name: None,
                            milestone_id: None,
                            assignee_id: None,
                        }),
                        _ => None,
                    }
                })
                .collect();

            lists.sort_by_key(|l| l.position);

            let has_backlog = lists.iter().any(|l| l.list_type == "backlog");
            if !board.hide_backlog_list && !has_backlog {
                lists.insert(
                    0,
                    BoardList {
                        id: "backlog".to_string(),
                        list_type: "backlog".to_string(),
                        position: -1,
                        title: "Open / Backlog".to_string(),
                        color: None,
                        label_name: None,
                        milestone_id: None,
                        assignee_id: None,
                    },
                );
            }

            let has_closed = lists.iter().any(|l| l.list_type == "closed");
            if !board.hide_closed_list && !has_closed {
                lists.push(BoardList {
                    id: "closed".to_string(),
                    list_type: "closed".to_string(),
                    position: 9999,
                    title: "Closed".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: None,
                    assignee_id: None,
                });
            }

            BoardInfo {
                id: board.id,
                name: board.name,
                hide_backlog_list: board.hide_backlog_list,
                hide_closed_list: board.hide_closed_list,
                lists,
            }
        })
        .collect()
}

fn resolve_labels(
    raw_labels: Vec<RawLabelEntry>,
    label_catalog: &HashMap<String, LabelInfo>,
) -> Vec<LabelInfo> {
    raw_labels
        .into_iter()
        .map(|entry| match entry {
            RawLabelEntry::Object(obj) => LabelInfo {
                name: obj.name,
                color: obj.color,
                text_color: obj.text_color,
            },
            RawLabelEntry::Name(name) => label_catalog
                .get(&name)
                .cloned()
                .unwrap_or_else(|| LabelInfo {
                    name,
                    color: default_label_color(),
                    text_color: Some("#ffffff".to_string()),
                }),
        })
        .collect()
}

fn match_review_labels(labels: &[LabelInfo], project: &ProjectConfig) -> Vec<LabelInfo> {
    let stage_labels: Vec<String> = project
        .review_stage_labels
        .as_ref()
        .map(|s| s.all_labels())
        .unwrap_or_default();
    labels
        .iter()
        .filter(|l| {
            let prefix_match = !project.review_label_prefix.is_empty()
                && l.name.starts_with(&project.review_label_prefix);
            let explicit_match = project.review_labels.iter().any(|r| r == &l.name);
            let stage_match = stage_labels.iter().any(|s| s == &l.name);
            prefix_match || explicit_match || stage_match
        })
        .cloned()
        .collect()
}

fn map_issue(
    raw: RawGitLabIssue,
    project: &ProjectConfig,
    label_catalog: &HashMap<String, LabelInfo>,
    todo_by_issue: &HashMap<u64, u64>,
) -> IssueItem {
    let todo_id = todo_by_issue.get(&raw.iid).copied();
    IssueItem {
        id: raw.id,
        iid: raw.iid,
        project_id: project.id.clone(),
        remote_project_id: if raw.project_id > 0 {
            raw.project_id
        } else {
            project.remote_project_id
        },
        project_name: project.name.clone(),
        title: raw.title,
        description: raw.description.unwrap_or_default(),
        state: raw.state,
        labels: resolve_labels(raw.labels, label_catalog),
        assignees: raw.assignees.into_iter().map(Into::into).collect(),
        author: raw.author.map(Into::into),
        milestone: raw.milestone.map(Into::into),
        time_stats: raw.time_stats.into(),
        user_notes_count: raw.user_notes_count,
        merge_requests_count: raw.merge_requests_count,
        web_url: raw.web_url,
        created_at: raw.created_at,
        updated_at: raw.updated_at,
        closed_at: raw.closed_at,
        has_mention_for_me: todo_id.is_some(),
        todo_id,
    }
}

fn map_mr(
    raw: RawGitLabMr,
    project: &ProjectConfig,
    label_catalog: &HashMap<String, LabelInfo>,
    todo_by_mr: &HashMap<u64, u64>,
) -> MergeRequestItem {
    let labels = resolve_labels(raw.labels, label_catalog);
    let review_labels = match_review_labels(&labels, project);
    let pipeline_status = raw
        .head_pipeline
        .and_then(|p| p.status)
        .or_else(|| raw.pipeline.and_then(|p| p.status));
    let todo_id = todo_by_mr.get(&raw.iid).copied();

    MergeRequestItem {
        id: raw.id,
        iid: raw.iid,
        project_id: project.id.clone(),
        remote_project_id: if raw.project_id > 0 {
            raw.project_id
        } else {
            project.remote_project_id
        },
        project_name: project.name.clone(),
        title: raw.title,
        description: raw.description.unwrap_or_default(),
        state: raw.state,
        source_branch: raw.source_branch,
        target_branch: raw.target_branch,
        author: raw.author.map(Into::into),
        assignees: raw.assignees.into_iter().map(Into::into).collect(),
        reviewers: raw.reviewers.into_iter().map(Into::into).collect(),
        labels,
        review_labels,
        pipeline_status,
        has_conflicts: raw.has_conflicts,
        draft: raw.draft || raw.work_in_progress,
        user_notes_count: raw.user_notes_count,
        changes_count: raw.changes_count,
        web_url: raw.web_url,
        created_at: raw.created_at,
        updated_at: raw.updated_at,
        merged_at: raw.merged_at,
        has_mention_for_me: todo_id.is_some(),
        todo_id,
    }
}

async fn get_json<T: serde::de::DeserializeOwned>(
    client: &Client,
    url: &str,
    token: &str,
) -> Result<T> {
    let retry_delays_ms = [350_u64, 800_u64];
    let mut attempt = 0_usize;
    loop {
        let resp = match client.get(url).header("PRIVATE-TOKEN", token).send().await {
            Ok(r) => r,
            Err(err) => {
                // Retry mid-flight tunnel resets/timeouts, but fail fast when host is unreachable on connect.
                if !err.is_connect() && attempt < retry_delays_ms.len() {
                    let delay = retry_delays_ms[attempt];
                    attempt += 1;
                    tokio::time::sleep(Duration::from_millis(delay)).await;
                    continue;
                }
                return Err(err).with_context(|| format!("请求失败: {url}"));
            }
        };
        let status = resp.status();
        if matches!(status.as_u16(), 429 | 502 | 503 | 504) && attempt < retry_delays_ms.len() {
            let delay = retry_delays_ms[attempt];
            attempt += 1;
            tokio::time::sleep(Duration::from_millis(delay)).await;
            continue;
        }
        let ok = check_response(resp).await?;
        match ok.json::<T>().await {
            Ok(parsed) => return Ok(parsed),
            Err(err) => {
                if !err.is_decode() && attempt < retry_delays_ms.len() {
                    let delay = retry_delays_ms[attempt];
                    attempt += 1;
                    tokio::time::sleep(Duration::from_millis(delay)).await;
                    continue;
                }
                return Err(err).with_context(|| format!("解析 JSON 失败: {url}"));
            }
        }
    }
}

pub async fn test_connection(
    client: &Client,
    account: &SourceAccount,
    token: &str,
) -> Result<SourceAccount> {
    let url = api_url(account, "/user");
    let user: RawGitLabUser = get_json(client, &url, token).await?;
    let mut updated = account.clone();
    updated.username = Some(user.username);
    updated.user_id = Some(user.id);
    updated.avatar_url = user.avatar_url;
    updated.has_token = true;
    Ok(updated)
}

pub async fn list_projects(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    search: &str,
) -> Result<Vec<RemoteProjectOption>> {
    let path = if search.trim().is_empty() {
        "/projects?membership=true&simple=true&per_page=50&order_by=last_activity_at".to_string()
    } else {
        format!(
            "/projects?membership=true&simple=true&per_page=50&order_by=last_activity_at&search={}",
            urlencoding::encode(search.trim())
        )
    };
    let url = api_url(account, &path);
    let raw: Vec<RawGitLabProject> = get_json(client, &url, token).await?;
    Ok(raw
        .into_iter()
        .map(|p| RemoteProjectOption {
            id: p.id,
            name: p.name,
            path_with_namespace: p.path_with_namespace,
            web_url: p.web_url,
            default_branch: p.default_branch,
        })
        .collect())
}

pub async fn fetch_pending_todos(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    projects: &[ProjectConfig],
) -> Result<Vec<TodoItem>> {
    let url = api_url(account, "/todos?state=pending&per_page=100");
    let raw_todos: Vec<RawGitLabTodo> = get_json(client, &url, token).await?;
    Ok(raw_todos
        .into_iter()
        .filter_map(|t| {
            let proj = t.project?;
            let target = t.target?;
            let target_iid = target.iid?;
            let matched_project = projects
                .iter()
                .find(|p| p.account_id == account.id && p.remote_project_id == proj.id);
            Some(TodoItem {
                id: t.id,
                account_id: account.id.clone(),
                project_id: matched_project.map(|p| p.id.clone()),
                remote_project_id: proj.id,
                project_name: matched_project
                    .map(|p| p.name.clone())
                    .or(proj.name_with_namespace)
                    .unwrap_or(proj.name),
                target_type: t.target_type,
                target_iid,
                target_title: target.title.unwrap_or_default(),
                action_name: t.action_name,
                body: t.body,
                author: t.author.map(Into::into),
                target_url: t.target_url,
                created_at: t.created_at,
            })
        })
        .collect())
}

pub async fn sync_project(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    pending_todos: &[TodoItem],
) -> Result<ProjectSnapshot> {
    let pid = project.remote_project_id;
    let boards_url = api_url(account, &format!("/projects/{pid}/boards"));
    let opened_issues_p1_url = api_url(
        account,
        &format!(
            "/projects/{pid}/issues?state=opened&per_page=100&page=1&scope=all&with_labels_details=true&order_by=relative_position&sort=asc"
        ),
    );
    let closed_issues_url = api_url(
        account,
        &format!(
            "/projects/{pid}/issues?state=closed&per_page=50&scope=all&with_labels_details=true&order_by=updated_at&sort=desc"
        ),
    );
    let mrs_url = api_url(
        account,
        &format!(
            "/projects/{pid}/merge_requests?state=opened&per_page=100&with_labels_details=true&order_by=updated_at&sort=desc"
        ),
    );
    let milestones_url = api_url(
        account,
        &format!("/projects/{pid}/milestones?state=active&per_page=100"),
    );
    let members_all_url = api_url(
        account,
        &format!("/projects/{pid}/members/all?per_page=100"),
    );
    let labels_url = api_url(account, &format!("/projects/{pid}/labels?per_page=100"));

    // Fetch in 2-way batches so self-hosted GitLab proxies (Workhorse/Nginx) don't return HTTP 502 under burst load.
    let (boards_res, opened_p1_res) = tokio::join!(
        get_json::<Vec<RawGitLabBoard>>(client, &boards_url, token),
        get_json::<Vec<RawGitLabIssue>>(client, &opened_issues_p1_url, token),
    );
    let mut raw_issues = opened_p1_res?;
    if raw_issues.len() == 100 {
        for page in 2..=3 {
            let page_url = api_url(
                account,
                &format!(
                    "/projects/{pid}/issues?state=opened&per_page=100&page={page}&scope=all&with_labels_details=true&order_by=relative_position&sort=asc"
                ),
            );
            match get_json::<Vec<RawGitLabIssue>>(client, &page_url, token).await {
                Ok(mut extra) => {
                    let full = extra.len() == 100;
                    raw_issues.append(&mut extra);
                    if !full {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    }

    let (closed_res, mrs_res) = tokio::join!(
        get_json::<Vec<RawGitLabIssue>>(client, &closed_issues_url, token),
        get_json::<Vec<RawGitLabMr>>(client, &mrs_url, token),
    );
    let (milestones_res, labels_res) = tokio::join!(
        get_json::<Vec<RawGitLabMilestone>>(client, &milestones_url, token),
        get_json::<Vec<RawGitLabLabel>>(client, &labels_url, token),
    );
    let members_res = get_json::<Vec<RawGitLabUser>>(client, &members_all_url, token).await;

    // Core endpoints must succeed; auxiliary endpoints degrade cleanly when permissions restrict them.
    let raw_boards = boards_res?;
    if let Ok(closed_issues) = closed_res {
        let mut seen_iids: std::collections::HashSet<u64> =
            raw_issues.iter().map(|i| i.iid).collect();
        for issue in closed_issues {
            if seen_iids.insert(issue.iid) {
                raw_issues.push(issue);
            }
        }
    }
    let raw_mrs = mrs_res.unwrap_or_default();
    let raw_milestones = milestones_res.unwrap_or_default();
    let raw_labels = labels_res.unwrap_or_default();
    let raw_members = match members_res {
        Ok(m) => m,
        Err(_) => {
            let fallback_url = api_url(account, &format!("/projects/{pid}/members?per_page=100"));
            get_json::<Vec<RawGitLabUser>>(client, &fallback_url, token)
                .await
                .unwrap_or_default()
        }
    };

    let labels: Vec<LabelInfo> = raw_labels
        .into_iter()
        .map(|l| LabelInfo {
            name: l.name,
            color: l.color,
            text_color: l.text_color,
        })
        .collect();
    let label_catalog: HashMap<String, LabelInfo> =
        labels.iter().map(|l| (l.name.clone(), l.clone())).collect();

    let mut todo_by_issue: HashMap<u64, u64> = HashMap::new();
    let mut todo_by_mr: HashMap<u64, u64> = HashMap::new();
    for todo in pending_todos {
        if todo.remote_project_id == project.remote_project_id && todo.account_id == account.id {
            match todo.target_type.as_str() {
                "Issue" => {
                    todo_by_issue.entry(todo.target_iid).or_insert(todo.id);
                }
                "MergeRequest" => {
                    todo_by_mr.entry(todo.target_iid).or_insert(todo.id);
                }
                _ => {}
            }
        }
    }

    let boards = parse_gitlab_boards(raw_boards);
    let active_board_id = project
        .default_board_id
        .filter(|id| boards.iter().any(|b| b.id == *id))
        .or_else(|| boards.first().map(|b| b.id));

    let issues: Vec<IssueItem> = raw_issues
        .into_iter()
        .map(|i| map_issue(i, project, &label_catalog, &todo_by_issue))
        .collect();
    let merge_requests: Vec<MergeRequestItem> = raw_mrs
        .into_iter()
        .map(|m| map_mr(m, project, &label_catalog, &todo_by_mr))
        .collect();
    let milestones: Vec<MilestoneInfo> = raw_milestones.into_iter().map(Into::into).collect();
    let members: Vec<UserRef> = raw_members.into_iter().map(Into::into).collect();

    Ok(ProjectSnapshot {
        project_id: project.id.clone(),
        synced_at: Utc::now().to_rfc3339(),
        offline: false,
        error_message: None,
        boards,
        active_board_id,
        issues,
        merge_requests,
        milestones,
        members,
        labels,
    })
}

pub fn build_gitlab_issue_update_payload(mutation: &IssueColumnMutation) -> serde_json::Value {
    let mut body = serde_json::Map::new();
    if let Some(labels) = &mutation.labels {
        body.insert(
            "labels".to_string(),
            serde_json::Value::String(labels.join(",")),
        );
    }
    if let Some(mid) = mutation.milestone_id {
        body.insert("milestone_id".to_string(), serde_json::Value::from(mid));
    }
    if let Some(aids) = &mutation.assignee_ids {
        body.insert(
            "assignee_ids".to_string(),
            serde_json::Value::Array(aids.iter().map(|&id| serde_json::Value::from(id)).collect()),
        );
    }
    if let Some(state_event) = &mutation.state_event {
        body.insert(
            "state_event".to_string(),
            serde_json::Value::String(state_event.clone()),
        );
    }
    serde_json::Value::Object(body)
}

pub fn build_gitlab_issue_reorder_payload(req: &ReorderIssueRequest) -> serde_json::Value {
    let mut body = serde_json::Map::new();
    if let Some(after_id) = req.move_after_id {
        body.insert("move_after_id".to_string(), serde_json::Value::from(after_id));
    }
    if let Some(before_id) = req.move_before_id {
        body.insert(
            "move_before_id".to_string(),
            serde_json::Value::from(before_id),
        );
    }
    serde_json::Value::Object(body)
}

pub async fn reorder_issue(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    req: &ReorderIssueRequest,
) -> Result<()> {
    if req.move_after_id.is_none() && req.move_before_id.is_none() {
        return Ok(());
    }
    let payload = build_gitlab_issue_reorder_payload(req);
    let url = api_url(
        account,
        &format!(
            "/projects/{}/issues/{}/reorder",
            project.remote_project_id, req.issue_iid
        ),
    );
    let retry_delays_ms = [350_u64, 800_u64];
    let mut attempt = 0_usize;
    loop {
        let resp = match client
            .put(&url)
            .header("PRIVATE-TOKEN", token)
            .json(&payload)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                if !err.is_connect() && attempt < retry_delays_ms.len() {
                    let delay = retry_delays_ms[attempt];
                    attempt += 1;
                    tokio::time::sleep(Duration::from_millis(delay)).await;
                    continue;
                }
                return Err(err)
                    .with_context(|| format!("调整 Issue #{} 排序失败", req.issue_iid));
            }
        };
        let status = resp.status();
        if matches!(status.as_u16(), 429 | 502 | 503 | 504) && attempt < retry_delays_ms.len() {
            let delay = retry_delays_ms[attempt];
            attempt += 1;
            tokio::time::sleep(Duration::from_millis(delay)).await;
            continue;
        }
        check_response(resp).await?;
        return Ok(());
    }
}

pub async fn move_issue_column(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    snapshot: &ProjectSnapshot,
    req: &MoveIssueColumnRequest,
) -> Result<IssueItem> {
    let board = snapshot
        .boards
        .iter()
        .find(|b| b.id == req.board_id)
        .or_else(|| snapshot.boards.first())
        .ok_or_else(|| anyhow!("未找到目标看板 (board_id={})", req.board_id))?;

    let from_list = board
        .lists
        .iter()
        .find(|l| l.id == req.from_list_id)
        .ok_or_else(|| anyhow!("未找到源列: {}", req.from_list_id))?;
    let to_list = board
        .lists
        .iter()
        .find(|l| l.id == req.to_list_id)
        .ok_or_else(|| anyhow!("未找到目标列: {}", req.to_list_id))?;
    let current_issue = snapshot
        .issues
        .iter()
        .find(|i| i.iid == req.issue_iid)
        .ok_or_else(|| anyhow!("缓存中未找到 Issue #{}", req.issue_iid))?;

    let mutation = compute_column_move_mutation(board, current_issue, from_list, to_list)?;
    let payload = build_gitlab_issue_update_payload(&mutation);

    let url = api_url(
        account,
        &format!(
            "/projects/{}/issues/{}?with_labels_details=true",
            project.remote_project_id, req.issue_iid
        ),
    );
    let retry_delays_ms = [350_u64, 800_u64];
    let mut attempt = 0_usize;
    let raw: RawGitLabIssue = loop {
        let resp = match client
            .put(&url)
            .header("PRIVATE-TOKEN", token)
            .json(&payload)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                if !err.is_connect() && attempt < retry_delays_ms.len() {
                    let delay = retry_delays_ms[attempt];
                    attempt += 1;
                    tokio::time::sleep(Duration::from_millis(delay)).await;
                    continue;
                }
                return Err(err).with_context(|| format!("更新 Issue #{} 失败", req.issue_iid));
            }
        };
        let status = resp.status();
        if matches!(status.as_u16(), 429 | 502 | 503 | 504) && attempt < retry_delays_ms.len() {
            let delay = retry_delays_ms[attempt];
            attempt += 1;
            tokio::time::sleep(Duration::from_millis(delay)).await;
            continue;
        }
        let ok = check_response(resp).await?;
        break ok.json().await.context("解析更新后的 Issue 失败")?;
    };

    let label_catalog: HashMap<String, LabelInfo> = snapshot
        .labels
        .iter()
        .map(|l| (l.name.clone(), l.clone()))
        .collect();
    let mut todos = HashMap::new();
    if let Some(tid) = current_issue.todo_id {
        todos.insert(req.issue_iid, tid);
    }

    Ok(map_issue(raw, project, &label_catalog, &todos))
}

pub fn build_gitlab_issue_meta_payload(req: &UpdateIssueMetaRequest) -> serde_json::Value {
    let mut body = serde_json::Map::new();
    if let Some(aids) = &req.assignee_ids {
        body.insert(
            "assignee_ids".to_string(),
            serde_json::Value::Array(aids.iter().map(|&id| serde_json::Value::from(id)).collect()),
        );
    }
    if let Some(mid) = req.milestone_id {
        body.insert("milestone_id".to_string(), serde_json::Value::from(mid));
    }
    serde_json::Value::Object(body)
}

pub async fn update_issue_meta(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    req: &UpdateIssueMetaRequest,
    snapshot_labels: &[LabelInfo],
    todo_id: Option<u64>,
) -> Result<IssueItem> {
    let payload = build_gitlab_issue_meta_payload(req);
    let url = api_url(
        account,
        &format!(
            "/projects/{}/issues/{}?with_labels_details=true",
            project.remote_project_id, req.issue_iid
        ),
    );
    let retry_delays_ms = [350_u64, 800_u64];
    let mut attempt = 0_usize;
    let raw: RawGitLabIssue = loop {
        let resp = match client
            .put(&url)
            .header("PRIVATE-TOKEN", token)
            .json(&payload)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                if !err.is_connect() && attempt < retry_delays_ms.len() {
                    let delay = retry_delays_ms[attempt];
                    attempt += 1;
                    tokio::time::sleep(Duration::from_millis(delay)).await;
                    continue;
                }
                return Err(err).with_context(|| format!("更新 Issue #{} 失败", req.issue_iid));
            }
        };
        let status = resp.status();
        if matches!(status.as_u16(), 429 | 502 | 503 | 504) && attempt < retry_delays_ms.len() {
            let delay = retry_delays_ms[attempt];
            attempt += 1;
            tokio::time::sleep(Duration::from_millis(delay)).await;
            continue;
        }
        let ok = check_response(resp).await?;
        break ok.json().await.context("解析更新后的 Issue 失败")?;
    };

    let label_catalog: HashMap<String, LabelInfo> = snapshot_labels
        .iter()
        .map(|l| (l.name.clone(), l.clone()))
        .collect();
    let mut todos = HashMap::new();
    if let Some(tid) = todo_id {
        todos.insert(raw.iid, tid);
    }
    Ok(map_issue(raw, project, &label_catalog, &todos))
}

pub async fn get_issue_detail(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    issue_iid: u64,
    snapshot_labels: &[LabelInfo],
    todo_id: Option<u64>,
) -> Result<IssueItem> {
    let url = api_url(
        account,
        &format!(
            "/projects/{}/issues/{issue_iid}?with_labels_details=true",
            project.remote_project_id
        ),
    );
    let raw: RawGitLabIssue = get_json(client, &url, token).await?;
    let label_catalog: HashMap<String, LabelInfo> = snapshot_labels
        .iter()
        .map(|l| (l.name.clone(), l.clone()))
        .collect();
    let mut todos = HashMap::new();
    if let Some(tid) = todo_id {
        todos.insert(raw.iid, tid);
    }
    Ok(map_issue(raw, project, &label_catalog, &todos))
}

pub async fn get_mr_detail(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    mr_iid: u64,
    snapshot_labels: &[LabelInfo],
    todo_id: Option<u64>,
) -> Result<MergeRequestItem> {
    let url = api_url(
        account,
        &format!(
            "/projects/{}/merge_requests/{mr_iid}?with_labels_details=true",
            project.remote_project_id
        ),
    );
    let raw: RawGitLabMr = get_json(client, &url, token).await?;
    let label_catalog: HashMap<String, LabelInfo> = snapshot_labels
        .iter()
        .map(|l| (l.name.clone(), l.clone()))
        .collect();
    let mut todos = HashMap::new();
    if let Some(tid) = todo_id {
        todos.insert(raw.iid, tid);
    }
    Ok(map_mr(raw, project, &label_catalog, &todos))
}

pub async fn get_issue_notes(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    issue_iid: u64,
) -> Result<Vec<NoteItem>> {
    let url = api_url(
        account,
        &format!(
            "/projects/{}/issues/{issue_iid}/notes?sort=asc&order_by=created_at&per_page=100",
            project.remote_project_id
        ),
    );
    let raw: Vec<RawGitLabNote> = get_json(client, &url, token).await?;
    Ok(raw
        .into_iter()
        .map(|n| NoteItem {
            id: n.id,
            body: n.body,
            author: n.author.map(Into::into),
            created_at: n.created_at,
            system: n.system,
        })
        .collect())
}

pub async fn add_issue_note(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    issue_iid: u64,
    body: &str,
) -> Result<NoteItem> {
    let url = api_url(
        account,
        &format!(
            "/projects/{}/issues/{issue_iid}/notes",
            project.remote_project_id
        ),
    );
    let resp = client
        .post(&url)
        .header("PRIVATE-TOKEN", token)
        .json(&serde_json::json!({ "body": body }))
        .send()
        .await?;
    let ok = check_response(resp).await?;
    let n: RawGitLabNote = ok.json().await?;
    Ok(NoteItem {
        id: n.id,
        body: n.body,
        author: n.author.map(Into::into),
        created_at: n.created_at,
        system: n.system,
    })
}

pub async fn get_mr_notes(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    mr_iid: u64,
) -> Result<Vec<NoteItem>> {
    let url = api_url(
        account,
        &format!(
            "/projects/{}/merge_requests/{mr_iid}/notes?sort=asc&order_by=created_at&per_page=100",
            project.remote_project_id
        ),
    );
    let raw: Vec<RawGitLabNote> = get_json(client, &url, token).await?;
    Ok(raw
        .into_iter()
        .map(|n| NoteItem {
            id: n.id,
            body: n.body,
            author: n.author.map(Into::into),
            created_at: n.created_at,
            system: n.system,
        })
        .collect())
}

pub async fn add_mr_note(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    mr_iid: u64,
    body: &str,
) -> Result<NoteItem> {
    let url = api_url(
        account,
        &format!(
            "/projects/{}/merge_requests/{mr_iid}/notes",
            project.remote_project_id
        ),
    );
    let resp = client
        .post(&url)
        .header("PRIVATE-TOKEN", token)
        .json(&serde_json::json!({ "body": body }))
        .send()
        .await?;
    let ok = check_response(resp).await?;
    let n: RawGitLabNote = ok.json().await?;
    Ok(NoteItem {
        id: n.id,
        body: n.body,
        author: n.author.map(Into::into),
        created_at: n.created_at,
        system: n.system,
    })
}

pub fn build_gitlab_merge_request_payload(
    squash: bool,
    should_remove_source_branch: bool,
) -> serde_json::Value {
    serde_json::json!({
        "squash": squash,
        "should_remove_source_branch": should_remove_source_branch,
    })
}

fn format_merge_error(status: u16, body: &str) -> String {
    let server_msg = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| {
            v.get("message")
                .or_else(|| v.get("error"))
                .and_then(|m| m.as_str().map(str::to_string))
        })
        .unwrap_or_default();
    let detail = if server_msg.trim().is_empty() {
        String::new()
    } else {
        format!("（{}）", server_msg.trim())
    };
    match status {
        401 | 403 => format!("无权合并该 MR，请检查账号权限或 Token 是否包含 api 权限{detail}"),
        405 => format!(
            "当前 MR 暂不可合并（可能为 Draft、存在冲突、未通过评审/流水线，或目标分支受保护）{detail}"
        ),
        406 => format!("无法合并：分支存在冲突或目标分支已更新，请刷新后重试{detail}"),
        409 => format!("合并冲突或源分支已有新提交，请刷新后重试{detail}"),
        422 => format!("无法合并（请检查 Draft 状态、未解决讨论或流水线检查）{detail}"),
        _ => format!("合并 MR 失败（HTTP {status}）{detail}"),
    }
}

pub async fn merge_merge_request(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    req: &MergeMergeRequestRequest,
    snapshot_labels: &[LabelInfo],
) -> Result<MergeRequestItem> {
    let url = api_url(
        account,
        &format!(
            "/projects/{}/merge_requests/{}/merge",
            project.remote_project_id, req.mr_iid
        ),
    );
    let payload = build_gitlab_merge_request_payload(req.squash, req.should_remove_source_branch);
    let retry_delays_ms = [350_u64, 800_u64];
    let mut attempt = 0_usize;
    let raw: RawGitLabMr = loop {
        let resp = match client
            .put(&url)
            .header("PRIVATE-TOKEN", token)
            .json(&payload)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                if !err.is_connect() && attempt < retry_delays_ms.len() {
                    let delay = retry_delays_ms[attempt];
                    attempt += 1;
                    tokio::time::sleep(Duration::from_millis(delay)).await;
                    continue;
                }
                return Err(err).with_context(|| format!("合并 MR !{} 请求失败", req.mr_iid));
            }
        };
        let status = resp.status();
        if matches!(status.as_u16(), 429 | 502 | 503 | 504) && attempt < retry_delays_ms.len() {
            let delay = retry_delays_ms[attempt];
            attempt += 1;
            tokio::time::sleep(Duration::from_millis(delay)).await;
            continue;
        }
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(anyhow!(format_merge_error(status.as_u16(), &body)));
        }
        break resp.json().await.context("解析合并后的 MR 数据失败")?;
    };

    let label_catalog: HashMap<String, LabelInfo> = snapshot_labels
        .iter()
        .map(|l| (l.name.clone(), l.clone()))
        .collect();
    let empty_todos = HashMap::new();
    let mut mapped = map_mr(raw, project, &label_catalog, &empty_todos);
    if mapped.state == "opened" {
        mapped.state = "merged".to_string();
    }
    if mapped.merged_at.is_none() {
        mapped.merged_at = Some(Utc::now().to_rfc3339());
    }
    Ok(mapped)
}

pub async fn request_mr_ai_review(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    mr_iid: u64,
    snapshot_labels: &[LabelInfo],
    todo_id: Option<u64>,
) -> Result<MergeRequestItem> {
    // 1. Fetch latest MR labels so concurrent manual labels are preserved.
    let get_url = api_url(
        account,
        &format!(
            "/projects/{}/merge_requests/{mr_iid}?with_labels_details=true",
            project.remote_project_id
        ),
    );
    let current_raw: RawGitLabMr = get_json(client, &get_url, token).await?;
    if current_raw.state != "opened" {
        return Err(anyhow!("仅支持对 Open 状态的 MR 请求 AI 审核"));
    }

    let current_label_names: Vec<String> = current_raw
        .labels
        .into_iter()
        .map(|entry| match entry {
            RawLabelEntry::Object(obj) => obj.name,
            RawLabelEntry::Name(name) => name,
        })
        .collect();

    let (trigger_label, next_labels) =
        compute_mr_request_review_labels(&current_label_names, project);

    // 2. Ensure the trigger label exists in the GitLab project (ignore 409 already exists).
    if !snapshot_labels.iter().any(|l| l.name == trigger_label) {
        let create_label_url = api_url(
            account,
            &format!("/projects/{}/labels", project.remote_project_id),
        );
        let _ = client
            .post(&create_label_url)
            .header("PRIVATE-TOKEN", token)
            .json(&serde_json::json!({
                "name": trigger_label,
                "color": "#1F75CB",
                "description": "触发 AI 自动代码审核队列",
            }))
            .send()
            .await;
    }

    // 3. Update MR labels via standard GitLab API.
    let put_url = api_url(
        account,
        &format!(
            "/projects/{}/merge_requests/{mr_iid}?with_labels_details=true",
            project.remote_project_id
        ),
    );
    let payload = serde_json::json!({ "labels": next_labels.join(",") });
    let retry_delays_ms = [350_u64, 800_u64];
    let mut attempt = 0_usize;
    let raw: RawGitLabMr = loop {
        let resp = match client
            .put(&put_url)
            .header("PRIVATE-TOKEN", token)
            .json(&payload)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                if !err.is_connect() && attempt < retry_delays_ms.len() {
                    let delay = retry_delays_ms[attempt];
                    attempt += 1;
                    tokio::time::sleep(Duration::from_millis(delay)).await;
                    continue;
                }
                return Err(err).with_context(|| format!("更新 MR !{mr_iid} 审核标签失败"));
            }
        };
        let status = resp.status();
        if matches!(status.as_u16(), 429 | 502 | 503 | 504) && attempt < retry_delays_ms.len() {
            let delay = retry_delays_ms[attempt];
            attempt += 1;
            tokio::time::sleep(Duration::from_millis(delay)).await;
            continue;
        }
        let ok = check_response(resp).await?;
        break ok.json().await.context("解析更新后的 MR 失败")?;
    };

    let mut label_catalog: HashMap<String, LabelInfo> = snapshot_labels
        .iter()
        .map(|l| (l.name.clone(), l.clone()))
        .collect();
    label_catalog
        .entry(trigger_label.clone())
        .or_insert_with(|| LabelInfo {
            name: trigger_label,
            color: "#1F75CB".to_string(),
            text_color: Some("#ffffff".to_string()),
        });
    let mut todos = HashMap::new();
    if let Some(tid) = todo_id {
        todos.insert(raw.iid, tid);
    }
    Ok(map_mr(raw, project, &label_catalog, &todos))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawReviewBotHealth {
    #[serde(default)]
    ok: bool,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    offline: bool,
    #[serde(default)]
    active_count: usize,
    #[serde(default)]
    queued_count: usize,
    #[serde(default)]
    current_jobs: Vec<ReviewBotJobSummary>,
}

pub async fn check_review_bot_health(client: &Client, raw_url: &str) -> ReviewBotHealthStatus {
    let url = raw_url.trim();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return ReviewBotHealthStatus {
            reachable: false,
            ok: false,
            mode: None,
            offline: true,
            active_count: 0,
            queued_count: 0,
            current_jobs: vec![],
            error: Some("健康检查地址必须以 http:// 或 https:// 开头".to_string()),
        };
    }

    let resp = match client.get(url).send().await {
        Ok(r) => r,
        Err(err) => {
            return ReviewBotHealthStatus {
                reachable: false,
                ok: false,
                mode: None,
                offline: true,
                active_count: 0,
                queued_count: 0,
                current_jobs: vec![],
                error: Some(format!("{err}")),
            };
        }
    };

    if !resp.status().is_success() {
        return ReviewBotHealthStatus {
            reachable: false,
            ok: false,
            mode: None,
            offline: true,
            active_count: 0,
            queued_count: 0,
            current_jobs: vec![],
            error: Some(format!("HTTP {}", resp.status().as_u16())),
        };
    }

    match resp.json::<RawReviewBotHealth>().await {
        Ok(parsed) => ReviewBotHealthStatus {
            reachable: true,
            ok: parsed.ok,
            mode: parsed.mode,
            offline: parsed.offline,
            active_count: parsed.active_count,
            queued_count: parsed.queued_count,
            current_jobs: parsed.current_jobs,
            error: None,
        },
        Err(err) => ReviewBotHealthStatus {
            reachable: false,
            ok: false,
            mode: None,
            offline: true,
            active_count: 0,
            queued_count: 0,
            current_jobs: vec![],
            error: Some(format!("响应格式无效: {err}")),
        },
    }
}

pub async fn mark_todo_done(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    todo_id: u64,
) -> Result<()> {
    let url = api_url(account, &format!("/todos/{todo_id}/mark_as_done"));
    let resp = client
        .post(&url)
        .header("PRIVATE-TOKEN", token)
        .send()
        .await?;
    let _ = check_response(resp).await?;
    Ok(())
}

pub async fn add_spent_time(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    issue_iid: u64,
    duration: &str,
    summary: Option<&str>,
) -> Result<TimeStats> {
    let url = api_url(
        account,
        &format!(
            "/projects/{}/issues/{issue_iid}/add_spent_time",
            project.remote_project_id
        ),
    );
    let mut payload = serde_json::Map::new();
    payload.insert(
        "duration".to_string(),
        serde_json::Value::String(duration.trim().to_string()),
    );
    if let Some(s) = summary.map(str::trim).filter(|s| !s.is_empty()) {
        payload.insert(
            "summary".to_string(),
            serde_json::Value::String(s.to_string()),
        );
    }
    let resp = client
        .post(&url)
        .header("PRIVATE-TOKEN", token)
        .json(&serde_json::Value::Object(payload))
        .send()
        .await?;
    let ok = check_response(resp).await?;
    let stats: RawGitLabTimeStats = ok.json().await?;
    Ok(stats.into())
}

pub async fn proxy_gitlab_image(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    image_url: &str,
) -> Result<String> {
    let base = normalize_base_url(&account.base_url);
    let trimmed = image_url.trim();
    let candidate_urls = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        vec![trimmed.to_string()]
    } else if trimmed.starts_with("/uploads/") {
        let mut urls = Vec::new();
        let ns = project.path_with_namespace.trim_matches('/');
        if !ns.is_empty() {
            urls.push(format!("{base}/{ns}{trimmed}"));
        }
        urls.push(format!("{base}/-/project/{}{trimmed}", project.remote_project_id));
        urls.push(format!("{base}{trimmed}"));
        urls
    } else if trimmed.starts_with('/') {
        vec![format!("{base}{trimmed}")]
    } else {
        let ns = project.path_with_namespace.trim_matches('/');
        if !ns.is_empty() {
            vec![format!("{base}/{ns}/{trimmed}")]
        } else {
            vec![format!("{base}/-/project/{}/{trimmed}", project.remote_project_id)]
        }
    };

    let base_host = Url::parse(&base).ok().and_then(|u| u.host_str().map(str::to_string));

    let mut last_err = anyhow!("无法拉取图片: {trimmed}");
    for target in candidate_urls {
        let same_host = Url::parse(&target)
            .ok()
            .and_then(|u| u.host_str().map(str::to_string))
            == base_host;
        let mut req = client.get(&target);
        if same_host {
            req = req.header("PRIVATE-TOKEN", token);
        }
        match req.send().await {
            Ok(resp) if resp.status().is_success() => {
                let header_mime = resp
                    .headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.split(';').next().unwrap_or(s).trim().to_string());
                let bytes = resp.bytes().await?;
                let mime = header_mime
                    .filter(|m| m.starts_with("image/"))
                    .unwrap_or_else(|| infer_image_mime(&target).to_string());
                let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                return Ok(format!("data:{mime};base64,{b64}"));
            }
            Ok(resp) => {
                last_err = anyhow!("拉取图片失败 HTTP {} ({target})", resp.status().as_u16());
            }
            Err(err) => {
                last_err = anyhow!("拉取图片异常: {err}");
            }
        }
    }
    Err(last_err)
}

fn infer_image_mime(url: &str) -> &'static str {
    let lower = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else {
        "image/png"
    }
}

pub async fn fetch_weekly_project_items(
    client: &Client,
    account: &SourceAccount,
    token: &str,
    project: &ProjectConfig,
    start_date: &str,
) -> Result<Vec<IssueItem>> {
    let pid = project.remote_project_id;
    // Subtract 1 day as UTC timezone safety buffer; local-date filtering runs afterwards.
    let buffered_start = chrono::NaiveDate::parse_from_str(start_date, "%Y-%m-%d")
        .ok()
        .and_then(|d| d.pred_opt())
        .map(|d| d.format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| start_date.to_string());
    let after_raw = format!("{buffered_start}T00:00:00Z");
    let after = urlencoding::encode(&after_raw);
    let issues_url = api_url(
        account,
        &format!(
            "/projects/{pid}/issues?scope=all&updated_after={after}&per_page=100&with_labels_details=true&order_by=updated_at&sort=desc"
        ),
    );

    let issues_res = get_json::<Vec<RawGitLabIssue>>(client, &issues_url, token).await?;
    let empty_labels = HashMap::new();
    let empty_todos = HashMap::new();

    let issues = issues_res
        .into_iter()
        .map(|i| map_issue(i, project, &empty_labels, &empty_todos))
        .collect();

    Ok(issues)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_all_five_gitlab_board_list_types_and_respects_hide_flags() {
        let json = r##"[
          {
            "id": 10,
            "name": "主看板",
            "hide_backlog_list": false,
            "hide_closed_list": false,
            "lists": [
              {
                "id": 203,
                "position": 2,
                "assignee": { "id": 88, "name": "Alice", "username": "alice", "avatar_url": null }
              },
              {
                "id": 201,
                "position": 0,
                "label": { "name": "进行中", "color": "#3b82f6", "text_color": "#ffffff" }
              },
              {
                "id": 202,
                "position": 1,
                "milestone": { "id": 55, "iid": 4, "title": "v2.4", "state": "active", "due_date": "2026-12-31", "web_url": null }
              }
            ]
          },
          {
            "id": 11,
            "name": "隐藏系统列看板",
            "hide_backlog_list": true,
            "hide_closed_list": true,
            "lists": [
              {
                "id": 301,
                "position": 0,
                "label": { "name": "status::doing", "color": "#0ea5e9", "text_color": "#ffffff" }
              }
            ]
          }
        ]"##;

        let raw: Vec<RawGitLabBoard> = serde_json::from_str(json).unwrap();
        let boards = parse_gitlab_boards(raw);
        assert_eq!(boards.len(), 2);

        let b0 = &boards[0];
        let types: Vec<&str> = b0.lists.iter().map(|l| l.list_type.as_str()).collect();
        assert_eq!(
            types,
            vec!["backlog", "label", "milestone", "assignee", "closed"]
        );
        assert_eq!(b0.lists[1].label_name.as_deref(), Some("进行中"));
        assert_eq!(b0.lists[1].color.as_deref(), Some("#3b82f6"));
        assert_eq!(b0.lists[2].milestone_id, Some(55));
        assert_eq!(b0.lists[3].assignee_id, Some(88));

        let b1 = &boards[1];
        assert_eq!(b1.lists.len(), 1);
        assert_eq!(b1.lists[0].list_type, "label");
        assert_eq!(b1.lists[0].label_name.as_deref(), Some("status::doing"));
    }

    #[test]
    fn detects_private_and_local_urls_for_proxy_bypass() {
        assert!(is_private_or_local_url("http://10.52.3.188"));
        assert!(is_private_or_local_url("http://192.168.1.20:8080"));
        assert!(is_private_or_local_url("http://172.16.4.10/api/v4"));
        assert!(is_private_or_local_url("http://localhost:3000"));
        assert!(is_private_or_local_url("http://gitlab.local"));
        assert!(!is_private_or_local_url("https://gitlab.com"));
    }

    #[test]
    fn builds_gitlab_put_payload_accurately() {
        let mutation = IssueColumnMutation {
            labels: Some(vec!["bug".to_string(), "进行中".to_string()]),
            milestone_id: Some(24),
            assignee_ids: Some(vec![7, 9]),
            state_event: Some("reopen".to_string()),
        };
        let payload = build_gitlab_issue_update_payload(&mutation);
        assert_eq!(payload["labels"], "bug,进行中");
        assert_eq!(payload["milestone_id"], 24);
        assert_eq!(payload["assignee_ids"], serde_json::json!([7, 9]));
        assert_eq!(payload["state_event"], "reopen");
    }

    #[test]
    fn builds_gitlab_merge_payload_and_formats_merge_errors() {
        let payload = build_gitlab_merge_request_payload(true, true);
        assert_eq!(payload["squash"], true);
        assert_eq!(payload["should_remove_source_branch"], true);

        let msg_405 = format_merge_error(405, r#"{"message":"405 Method Not Allowed"}"#);
        assert!(msg_405.contains("暂不可合并"));
        let msg_403 = format_merge_error(403, r#"{"message":"Forbidden"}"#);
        assert!(msg_403.contains("无权合并"));
    }

    #[test]
    fn builds_gitlab_issue_meta_payload_for_assignees_and_milestone() {
        let req = UpdateIssueMetaRequest {
            project_id: "p1".to_string(),
            issue_iid: 42,
            assignee_ids: Some(vec![99, 102]),
            milestone_id: Some(0),
        };
        let payload = build_gitlab_issue_meta_payload(&req);
        assert_eq!(payload["assignee_ids"], serde_json::json!([99, 102]));
        assert_eq!(payload["milestone_id"], 0);
    }

    #[test]
    fn builds_gitlab_reorder_payload_accurately() {
        let req = ReorderIssueRequest {
            project_id: "p1".to_string(),
            issue_iid: 42,
            move_after_id: Some(2001),
            move_before_id: Some(2002),
        };
        let payload = build_gitlab_issue_reorder_payload(&req);
        assert_eq!(payload["move_after_id"], 2001);
        assert_eq!(payload["move_before_id"], 2002);

        let top_only = ReorderIssueRequest {
            project_id: "p1".to_string(),
            issue_iid: 42,
            move_after_id: None,
            move_before_id: Some(2002),
        };
        let top_payload = build_gitlab_issue_reorder_payload(&top_only);
        assert!(top_payload.get("move_after_id").is_none());
        assert_eq!(top_payload["move_before_id"], 2002);
    }
}
