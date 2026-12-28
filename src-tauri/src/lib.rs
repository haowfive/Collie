pub mod ai_runner;
pub mod cache;
pub mod demo;
pub mod models;
pub mod providers;
pub mod review_bot;
pub mod secrets;
pub mod time_tracker;
pub mod window;

use cache::CacheDb;
use chrono::Utc;
use demo::DemoStore;
use models::{
    AccountStatus, AiConnectionTestResult, AppSettings, IssueItem, MergeMergeRequestRequest,
    MergeRequestItem, MoveIssueColumnRequest, NoteItem, OverviewSnapshot, ProjectConfig,
    ProjectRole, ProjectSnapshot, ProviderKind, RemoteProjectOption, ReorderIssueRequest,
    RequestMrReviewRequest, ReviewBotHealthStatus, SourceAccount, TimeSuggestion,
    UpdateIssueMetaRequest, WeeklyMaterialItem, WeeklyReportRequest, WeeklyReportResult,
};
use providers::gitlab;
use reqwest::Client;
use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;
use std::time::Instant;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tokio::task::JoinSet;

pub struct AppState {
    pub cache: Mutex<CacheDb>,
    pub demo: Mutex<DemoStore>,
    pub pinned: AtomicBool,
    pub window_mode: Mutex<String>,
    pub tray_anchor_x: Mutex<Option<f64>>,
    pub last_blur_hide_at: Mutex<Option<Instant>>,
    pub http_clients: Mutex<HashMap<(u64, bool, bool), Client>>,
    pub shortcut_registered: Mutex<Option<String>>,
}

impl AppState {
    pub fn new(cache: CacheDb) -> Self {
        Self {
            cache: Mutex::new(cache),
            demo: Mutex::new(DemoStore::new()),
            pinned: AtomicBool::new(false),
            window_mode: Mutex::new("compact".to_string()),
            tray_anchor_x: Mutex::new(None),
            last_blur_hide_at: Mutex::new(None),
            http_clients: Mutex::new(HashMap::new()),
            shortcut_registered: Mutex::new(None),
        }
    }

    pub fn http_client(
        &self,
        timeout_secs: u64,
        insecure_tls: bool,
        bypass_proxy: bool,
    ) -> Result<Client, String> {
        let key = (timeout_secs.max(1), insecure_tls, bypass_proxy);
        let mut map = self
            .http_clients
            .lock()
            .map_err(|_| "HTTP 客户端池锁异常".to_string())?;
        if let Some(client) = map.get(&key) {
            return Ok(client.clone());
        }
        let client = gitlab::build_http_client(key.0, key.1, key.2).map_err(|e| format!("{e:#}"))?;
        map.insert(key, client.clone());
        Ok(client)
    }

    pub fn http_client_for_account(&self, account: &SourceAccount) -> Result<Client, String> {
        let bypass = gitlab::is_private_or_local_url(&account.base_url);
        self.http_client(account.timeout_secs, account.insecure_tls, bypass)
    }

    pub fn http_client_for_account_with_min_timeout(
        &self,
        account: &SourceAccount,
        min_timeout_secs: u64,
    ) -> Result<Client, String> {
        let bypass = gitlab::is_private_or_local_url(&account.base_url);
        self.http_client(
            account.timeout_secs.max(min_timeout_secs),
            account.insecure_tls,
            bypass,
        )
    }

    fn load_persisted_settings(&self) -> Result<AppSettings, String> {
        let db = self.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        db.get_settings().map_err(|e| format!("{e:#}"))
    }

    fn effective_settings(&self) -> Result<AppSettings, String> {
        let mut settings = self.load_persisted_settings()?;
        if settings.demo_mode {
            let demo = self.demo.lock().map_err(|_| "Demo 状态锁异常".to_string())?;
            settings.accounts = demo.accounts.clone();
            settings.projects = demo.projects.clone();
        }
        Ok(settings)
    }

    fn is_demo_context(&self, id: Option<&str>) -> Result<bool, String> {
        if let Some(target_id) = id {
            if DemoStore::is_demo_id(target_id) {
                return Ok(true);
            }
        }
        Ok(self.load_persisted_settings()?.demo_mode)
    }

    fn resolve_project_and_account(
        &self,
        project_id: &str,
    ) -> Result<(ProjectConfig, SourceAccount, String), String> {
        let settings = self.load_persisted_settings()?;
        if let Some(project) = settings.projects.iter().find(|p| p.id == project_id).cloned() {
            let account = settings
                .accounts
                .iter()
                .find(|a| a.id == project.account_id)
                .cloned()
                .ok_or_else(|| format!("未找到项目关联的账号: {}", project.account_id))?;
            let token = secrets::get_secret(&secrets::account_token_key(&account.id))
                .map_err(|e| format!("{e:#}"))?
                .filter(|t| !t.trim().is_empty())
                .ok_or_else(|| format!("账号「{}」未配置 Access Token", account.name))?;
            return Ok((project, account, token));
        }

        // Support on-demand viewing/replying for @me todos from unconfigured GitLab projects
        // encoded as `remote:{account_id}:{remote_project_id}`.
        if let Some((account_id, remote_project_id)) = parse_remote_project_id(project_id) {
            if let Some(existing) = settings
                .projects
                .iter()
                .find(|p| p.account_id == account_id && p.remote_project_id == remote_project_id)
                .cloned()
            {
                let (account, token) = self.resolve_account_and_token(&existing.account_id)?;
                return Ok((existing, account, token));
            }
            let (account, token) = self.resolve_account_and_token(account_id)?;
            let fallback_name = self
                .cache
                .lock()
                .ok()
                .and_then(|db| db.get_overview().ok().flatten())
                .and_then(|ov| {
                    ov.todos
                        .into_iter()
                        .find(|t| {
                            t.account_id == account_id && t.remote_project_id == remote_project_id
                        })
                        .map(|t| t.project_name)
                })
                .unwrap_or_else(|| format!("项目 #{remote_project_id}"));
            let synthetic = ProjectConfig {
                id: project_id.to_string(),
                account_id: account.id.clone(),
                remote_project_id,
                name: fallback_name,
                path_with_namespace: String::new(),
                web_url: account.base_url.clone(),
                role: ProjectRole::Participant,
                default_board_id: None,
                review_label_prefix: models::DEFAULT_MR_REVIEW_PREFIX.to_string(),
                review_labels: models::DEFAULT_MR_REVIEW_LABELS
                    .iter()
                    .map(|s| s.to_string())
                    .collect(),
                review_stage_labels: None,
                review_bot_health_url: None,
                done_labels: vec![],
                enabled: false,
            };
            return Ok((synthetic, account, token));
        }

        Err(format!("未找到项目配置: {project_id}"))
    }

    fn resolve_account_and_token(&self, account_id: &str) -> Result<(SourceAccount, String), String> {
        let settings = self.load_persisted_settings()?;
        let account = settings
            .accounts
            .iter()
            .find(|a| a.id == account_id)
            .cloned()
            .ok_or_else(|| format!("未找到账号配置: {account_id}"))?;
        let token = secrets::get_secret(&secrets::account_token_key(&account.id))
            .map_err(|e| format!("{e:#}"))?
            .filter(|t| !t.trim().is_empty())
            .ok_or_else(|| format!("账号「{}」未配置 Access Token", account.name))?;
        Ok((account, token))
    }
}

fn parse_remote_project_id(project_id: &str) -> Option<(&str, u64)> {
    let rest = project_id.strip_prefix("remote:")?;
    let (account_id, pid_str) = rest.rsplit_once(':')?;
    if account_id.is_empty() {
        return None;
    }
    let remote_pid = pid_str.parse::<u64>().ok()?;
    Some((account_id, remote_pid))
}

fn err_str(e: anyhow::Error) -> String {
    format!("{e:#}")
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.effective_settings()
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    mut settings: AppSettings,
) -> Result<AppSettings, String> {
    let previous = state.load_persisted_settings()?;

    // Never persist ephemeral demo-* accounts/projects over the user's real GitLab config.
    if settings.demo_mode {
        settings.accounts = previous.accounts.clone();
        settings.projects = previous.projects.clone();
    } else if previous.demo_mode {
        let no_real_accounts = settings.accounts.iter().all(|a| DemoStore::is_demo_id(&a.id));
        if no_real_accounts {
            settings.accounts = previous.accounts.clone();
        } else {
            settings.accounts.retain(|a| !DemoStore::is_demo_id(&a.id));
        }

        let no_real_projects = settings.projects.iter().all(|p| DemoStore::is_demo_id(&p.id));
        if no_real_projects {
            settings.projects = previous.projects.clone();
        } else {
            settings.projects.retain(|p| !DemoStore::is_demo_id(&p.id));
        }
    }

    {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        db.save_settings(&settings).map_err(err_str)?;
    }

    if previous.demo_mode != settings.demo_mode {
        let count = if settings.demo_mode {
            state
                .demo
                .lock()
                .map(|d| d.overview.todos.len())
                .unwrap_or(0)
        } else {
            state
                .cache
                .lock()
                .ok()
                .and_then(|db| db.get_overview().ok().flatten())
                .map(|o| o.todos.len())
                .unwrap_or(0)
        };
        let _ = window::update_tray_badge(&app, count);
    }

    if !settings.shortcut.trim().is_empty() && settings.shortcut != previous.shortcut {
        let _ = window::register_global_shortcut(&app, &settings.shortcut);
    }

    state.effective_settings()
}

#[tauri::command]
fn save_account(
    app: AppHandle,
    state: State<'_, AppState>,
    mut account: SourceAccount,
    token: Option<String>,
) -> Result<SourceAccount, String> {
    if DemoStore::is_demo_id(&account.id) {
        return Err("演示账号不可直接编辑，请先退出演示模式后再添加真实账号".to_string());
    }
    if account.id.trim().is_empty() {
        account.id = format!("acc-{}", uuid::Uuid::new_v4().simple());
    }
    account.base_url = gitlab::normalize_base_url(&account.base_url);
    if account.timeout_secs == 0 {
        account.timeout_secs = 3;
    }

    let key = secrets::account_token_key(&account.id);
    if let Some(tok) = token.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        secrets::set_secret(&key, tok).map_err(err_str)?;
        account.has_token = true;
    } else {
        account.has_token = secrets::get_secret(&key)
            .ok()
            .flatten()
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false);
    }

    let mut settings = state.load_persisted_settings()?;
    let exited_demo = settings.demo_mode;
    // Adding or editing a real GitLab account exits Demo Mode automatically so real config is visible immediately.
    settings.demo_mode = false;
    if let Some(existing) = settings.accounts.iter_mut().find(|a| a.id == account.id) {
        *existing = account.clone();
    } else {
        settings.accounts.push(account.clone());
    }

    {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        db.save_settings(&settings).map_err(err_str)?;
    }

    if exited_demo {
        let count = state
            .cache
            .lock()
            .ok()
            .and_then(|db| db.get_overview().ok().flatten())
            .map(|o| o.todos.len())
            .unwrap_or(0);
        let _ = window::update_tray_badge(&app, count);
    }

    Ok(account)
}

#[tauri::command]
fn delete_account(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
) -> Result<(), String> {
    let mut settings = state.load_persisted_settings()?;
    if DemoStore::is_demo_id(&account_id) {
        // Removing the demo account exits Demo Mode and reveals persisted real accounts.
        settings.demo_mode = false;
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        db.save_settings(&settings).map_err(err_str)?;
        let count = db
            .get_overview()
            .ok()
            .flatten()
            .map(|o| o.todos.len())
            .unwrap_or(0);
        drop(db);
        let _ = window::update_tray_badge(&app, count);
        return Ok(());
    }

    let _ = secrets::delete_secret(&secrets::account_token_key(&account_id));
    settings.accounts.retain(|a| a.id != account_id);
    settings.projects.retain(|p| p.account_id != account_id);

    let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
    db.save_settings(&settings).map_err(err_str)?;
    Ok(())
}

#[tauri::command]
async fn test_account_connection(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<SourceAccount, String> {
    if DemoStore::is_demo_id(&account_id) {
        let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return demo
            .accounts
            .iter()
            .find(|a| a.id == account_id)
            .cloned()
            .ok_or_else(|| "Demo 账号不存在".to_string());
    }

    let (account, token) = state.resolve_account_and_token(&account_id)?;
    if account.provider != ProviderKind::Gitlab {
        return Err("Phase 1 仅支持 GitLab 账号连接测试".to_string());
    }
    let client = state.http_client_for_account(&account)?;
    let updated = gitlab::test_connection(&client, &account, &token)
        .await
        .map_err(err_str)?;

    let mut settings = state.load_persisted_settings()?;
    if let Some(existing) = settings.accounts.iter_mut().find(|a| a.id == updated.id) {
        *existing = updated.clone();
    }
    let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
    db.save_settings(&settings).map_err(err_str)?;
    Ok(updated)
}

#[tauri::command]
async fn list_remote_projects(
    state: State<'_, AppState>,
    account_id: String,
    search: Option<String>,
) -> Result<Vec<RemoteProjectOption>, String> {
    let query = search.unwrap_or_default();
    if DemoStore::is_demo_id(&account_id) {
        let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        let lower = query.to_ascii_lowercase();
        return Ok(demo
            .projects
            .iter()
            .filter(|p| {
                lower.is_empty()
                    || p.name.to_ascii_lowercase().contains(&lower)
                    || p.path_with_namespace.to_ascii_lowercase().contains(&lower)
            })
            .map(|p| RemoteProjectOption {
                id: p.remote_project_id,
                name: p.name.clone(),
                path_with_namespace: p.path_with_namespace.clone(),
                web_url: p.web_url.clone(),
                default_branch: Some("develop".to_string()),
            })
            .collect());
    }

    let (account, token) = state.resolve_account_and_token(&account_id)?;
    if account.provider != ProviderKind::Gitlab {
        return Err("Phase 1 仅支持 GitLab 项目拉取".to_string());
    }
    let client = state.http_client_for_account(&account)?;
    gitlab::list_projects(&client, &account, &token, &query)
        .await
        .map_err(err_str)
}

#[tauri::command]
fn save_generic_ai_key(state: State<'_, AppState>, api_key: String) -> Result<(), String> {
    let trimmed = api_key.trim();
    let has_key = if trimmed.is_empty() {
        let _ = secrets::delete_secret(secrets::generic_ai_key_name());
        false
    } else {
        secrets::set_secret(secrets::generic_ai_key_name(), trimmed).map_err(err_str)?;
        true
    };

    let mut settings = state.load_persisted_settings()?;
    settings.ai.generic_has_api_key = has_key;
    let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
    db.save_settings(&settings).map_err(err_str)?;
    Ok(())
}

fn resolve_ai_api_key(inline_api_key: Option<String>) -> Option<String> {
    if let Some(key) = inline_api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        return Some(key.to_string());
    }
    secrets::get_secret(secrets::generic_ai_key_name())
        .ok()
        .flatten()
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
}

#[tauri::command]
async fn fetch_ai_models(
    state: State<'_, AppState>,
    base_url: String,
    api_key: Option<String>,
) -> Result<Vec<String>, String> {
    let resolved_key = resolve_ai_api_key(api_key);
    let bypass = gitlab::is_private_or_local_url(&base_url);
    let client = state.http_client(20, false, bypass)?;
    ai_runner::fetch_ai_models(&client, &base_url, resolved_key.as_deref())
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn test_ai_connection(
    state: State<'_, AppState>,
    base_url: String,
    api_key: Option<String>,
    model: Option<String>,
) -> Result<AiConnectionTestResult, String> {
    let resolved_key = resolve_ai_api_key(api_key);
    let bypass = gitlab::is_private_or_local_url(&base_url);
    let client = state.http_client(25, false, bypass)?;
    ai_runner::test_ai_connection(&client, &base_url, resolved_key.as_deref(), model.as_deref())
        .await
        .map_err(err_str)
}

#[tauri::command]
fn fetch_codex_models() -> Result<Vec<String>, String> {
    ai_runner::fetch_codex_models().map_err(err_str)
}

#[tauri::command]
async fn test_codex_connection(model: Option<String>) -> Result<AiConnectionTestResult, String> {
    ai_runner::test_codex_connection(model.as_deref())
        .await
        .map_err(err_str)
}

#[tauri::command]
fn get_cached_overview(state: State<'_, AppState>) -> Result<Option<OverviewSnapshot>, String> {
    if state.is_demo_context(None)? {
        let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return Ok(Some(demo.get_overview()));
    }
    let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
    db.get_overview().map_err(err_str)
}

#[tauri::command]
async fn sync_overview(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<OverviewSnapshot, String> {
    if state.is_demo_context(None)? {
        let overview = {
            let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
            demo.get_overview()
        };
        let _ = window::update_tray_badge(&app, overview.todos.len());
        return Ok(overview);
    }

    let settings = state.load_persisted_settings()?;
    let mut join_set = JoinSet::new();

    let cached_todos: Vec<models::TodoItem> = state
        .cache
        .lock()
        .ok()
        .and_then(|db| db.get_overview().ok().flatten())
        .map(|o| o.todos)
        .unwrap_or_default();

    for account in settings.accounts.clone() {
        let projects = settings.projects.clone();
        let account_cached_todos: Vec<models::TodoItem> = cached_todos
            .iter()
            .filter(|t| t.account_id == account.id)
            .cloned()
            .collect();
        let token = secrets::get_secret(&secrets::account_token_key(&account.id))
            .ok()
            .flatten()
            .filter(|t| !t.trim().is_empty());
        let client_res = state.http_client_for_account(&account);

        join_set.spawn(async move {
            if account.provider != ProviderKind::Gitlab {
                return (
                    AccountStatus {
                        account_id: account.id,
                        account_name: account.name,
                        offline: false,
                        error_message: Some("GitHub 将在 Phase 2 支持".to_string()),
                    },
                    vec![],
                );
            }
            let Some(token) = token else {
                return (
                    AccountStatus {
                        account_id: account.id,
                        account_name: account.name,
                        offline: true,
                        error_message: Some("暂不可用：未配置 Access Token".to_string()),
                    },
                    account_cached_todos,
                );
            };
            let client = match client_res {
                Ok(c) => c,
                Err(e) => {
                    return (
                        AccountStatus {
                            account_id: account.id,
                            account_name: account.name,
                            offline: true,
                            error_message: Some(format!("暂不可用：{e}")),
                        },
                        account_cached_todos,
                    );
                }
            };

            match gitlab::fetch_pending_todos(&client, &account, &token, &projects).await {
                Ok(todos) => (
                    AccountStatus {
                        account_id: account.id,
                        account_name: account.name,
                        offline: false,
                        error_message: None,
                    },
                    todos,
                ),
                Err(err) => (
                    AccountStatus {
                        account_id: account.id,
                        account_name: account.name,
                        offline: true,
                        error_message: Some(format!("暂不可用：{err}")),
                    },
                    account_cached_todos,
                ),
            }
        });
    }

    let mut statuses = Vec::new();
    let mut todos = Vec::new();
    while let Some(res) = join_set.join_next().await {
        if let Ok((status, account_todos)) = res {
            statuses.push(status);
            todos.extend(account_todos);
        }
    }
    todos.sort_by(|a, b| b.created_at.cmp(&a.created_at));

    let overview = OverviewSnapshot {
        synced_at: Utc::now().to_rfc3339(),
        todos,
        account_statuses: statuses,
    };

    {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        db.save_overview(&overview).map_err(err_str)?;
    }

    let _ = window::update_tray_badge(&app, overview.todos.len());
    Ok(overview)
}

#[tauri::command]
fn get_cached_project_snapshot(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Option<ProjectSnapshot>, String> {
    if state.is_demo_context(Some(&project_id))? {
        let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return Ok(demo.get_project_snapshot(&project_id));
    }
    let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
    db.get_project_snapshot(&project_id).map_err(err_str)
}

#[tauri::command]
async fn sync_project(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<ProjectSnapshot, String> {
    if state.is_demo_context(Some(&project_id))? {
        let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return demo
            .get_project_snapshot(&project_id)
            .ok_or_else(|| format!("Demo 项目不存在: {project_id}"));
    }

    let (project, account, token) = state.resolve_project_and_account(&project_id)?;
    if account.provider != ProviderKind::Gitlab {
        return Err("Phase 1 仅支持 GitLab 项目同步".to_string());
    }

    let (pending_todos, cached_snapshot) = {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        let todos = db
            .get_overview()
            .ok()
            .flatten()
            .map(|o| o.todos)
            .unwrap_or_default();
        let cached = db.get_project_snapshot(&project_id).ok().flatten();
        (todos, cached)
    };

    let client = state.http_client_for_account(&account)?;
    match gitlab::sync_project(&client, &account, &token, &project, &pending_todos).await {
        Ok(snapshot) => {
            let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
            db.save_project_snapshot(&snapshot).map_err(err_str)?;
            Ok(snapshot)
        }
        Err(err) => {
            let msg = format!("暂不可用：{err}");
            let fallback = match cached_snapshot {
                Some(mut old) => {
                    old.offline = true;
                    old.error_message = Some(msg);
                    old
                }
                None => ProjectSnapshot {
                    project_id,
                    synced_at: Utc::now().to_rfc3339(),
                    offline: true,
                    error_message: Some(msg),
                    boards: vec![],
                    active_board_id: None,
                    issues: vec![],
                    merge_requests: vec![],
                    milestones: vec![],
                    members: vec![],
                    labels: vec![],
                },
            };
            Ok(fallback)
        }
    }
}

#[tauri::command]
async fn move_issue_column(
    state: State<'_, AppState>,
    req: MoveIssueColumnRequest,
) -> Result<IssueItem, String> {
    if state.is_demo_context(Some(&req.project_id))? {
        let mut demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return demo
            .move_issue_column(
                &req.project_id,
                req.issue_iid,
                req.board_id,
                &req.from_list_id,
                &req.to_list_id,
            )
            .map_err(err_str);
    }

    let (project, account, token) = state.resolve_project_and_account(&req.project_id)?;
    let snapshot = {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        db.get_project_snapshot(&req.project_id)
            .map_err(err_str)?
            .ok_or_else(|| "尚未同步该项目看板数据".to_string())?
    };

    let client = state.http_client_for_account(&account)?;
    let updated =
        gitlab::move_issue_column(&client, &account, &token, &project, &snapshot, &req)
            .await
            .map_err(err_str)?;

    {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        if let Ok(Some(mut snap)) = db.get_project_snapshot(&req.project_id) {
            if let Some(slot) = snap.issues.iter_mut().find(|i| i.iid == updated.iid) {
                *slot = updated.clone();
            }
            let _ = db.save_project_snapshot(&snap);
        }
    }

    Ok(updated)
}

#[tauri::command]
async fn reorder_issue(
    state: State<'_, AppState>,
    req: ReorderIssueRequest,
) -> Result<(), String> {
    if state.is_demo_context(Some(&req.project_id))? {
        let mut demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return demo.reorder_issue(&req).map_err(err_str);
    }

    let (project, account, token) = state.resolve_project_and_account(&req.project_id)?;
    let client = state.http_client_for_account(&account)?;
    gitlab::reorder_issue(&client, &account, &token, &project, &req)
        .await
        .map_err(err_str)?;

    {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        if let Ok(Some(mut snap)) = db.get_project_snapshot(&req.project_id) {
            if models::reorder_issue_in_vec(
                &mut snap.issues,
                req.issue_iid,
                req.move_after_id,
                req.move_before_id,
            ) {
                let _ = db.save_project_snapshot(&snap);
            }
        }
    }

    Ok(())
}

#[tauri::command]
async fn update_issue_meta(
    app: AppHandle,
    state: State<'_, AppState>,
    req: UpdateIssueMetaRequest,
) -> Result<IssueItem, String> {
    if state.is_demo_context(Some(&req.project_id))? {
        let (updated, remaining) = {
            let mut demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
            let updated = demo.update_issue_meta(&req).map_err(err_str)?;
            (updated, demo.overview.todos.len())
        };
        let _ = window::update_tray_badge(&app, remaining);
        return Ok(updated);
    }

    let (project, account, token) = state.resolve_project_and_account(&req.project_id)?;
    let (snapshot_labels, matching_todo_ids) = {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        let labels = db
            .get_project_snapshot(&req.project_id)
            .ok()
            .flatten()
            .map(|s| s.labels)
            .unwrap_or_default();
        let tids: Vec<u64> = db
            .get_overview()
            .ok()
            .flatten()
            .map(|ov| {
                ov.todos
                    .into_iter()
                    .filter(|t| {
                        t.account_id == account.id
                            && t.remote_project_id == project.remote_project_id
                            && t.target_type == "Issue"
                            && t.target_iid == req.issue_iid
                    })
                    .map(|t| t.id)
                    .collect()
            })
            .unwrap_or_default();
        (labels, tids)
    };

    let client = state.http_client_for_account(&account)?;
    let mut updated = gitlab::update_issue_meta(
        &client,
        &account,
        &token,
        &project,
        &req,
        &snapshot_labels,
        matching_todo_ids.first().copied(),
    )
    .await
    .map_err(err_str)?;

    // When the user hands off / unassigns themselves from this issue, auto-dismiss its @me todos.
    let handed_off_from_me = req.assignee_ids.is_some()
        && !updated.assignees.iter().any(|u| {
            account.user_id.map(|id| id == u.id).unwrap_or(false)
                || account
                    .username
                    .as_deref()
                    .map(|un| un.eq_ignore_ascii_case(&u.username))
                    .unwrap_or(false)
        });

    if handed_off_from_me && !matching_todo_ids.is_empty() {
        let mut dismissed_ids = Vec::new();
        for tid in &matching_todo_ids {
            if gitlab::mark_todo_done(&client, &account, &token, *tid)
                .await
                .is_ok()
            {
                dismissed_ids.push(*tid);
            }
        }
        if !dismissed_ids.is_empty() {
            let remaining = {
                let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
                if let Ok(Some(mut ov)) = db.get_overview() {
                    ov.todos.retain(|t| !dismissed_ids.contains(&t.id));
                    let rem = ov.todos.len();
                    let _ = db.save_overview(&ov);
                    Some(rem)
                } else {
                    None
                }
            };
            if dismissed_ids.len() == matching_todo_ids.len() {
                updated.has_mention_for_me = false;
                updated.todo_id = None;
            }
            if let Some(rem) = remaining {
                let _ = window::update_tray_badge(&app, rem);
            }
        }
    }

    {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        if let Ok(Some(mut snap)) = db.get_project_snapshot(&req.project_id) {
            if let Some(slot) = snap.issues.iter_mut().find(|i| i.iid == updated.iid) {
                *slot = updated.clone();
                let _ = db.save_project_snapshot(&snap);
            }
        }
    }

    Ok(updated)
}

#[tauri::command]
async fn get_issue_detail(
    state: State<'_, AppState>,
    project_id: String,
    issue_iid: u64,
) -> Result<IssueItem, String> {
    if state.is_demo_context(Some(&project_id))? {
        let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return demo.get_issue_detail(&project_id, issue_iid).map_err(err_str);
    }

    let (project, account, token) = state.resolve_project_and_account(&project_id)?;
    let (snapshot_labels, todo_id) = {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        let labels = db
            .get_project_snapshot(&project_id)
            .ok()
            .flatten()
            .map(|s| s.labels)
            .unwrap_or_default();
        let tid = db
            .get_overview()
            .ok()
            .flatten()
            .and_then(|ov| {
                ov.todos
                    .into_iter()
                    .find(|t| {
                        t.account_id == account.id
                            && t.remote_project_id == project.remote_project_id
                            && t.target_type == "Issue"
                            && t.target_iid == issue_iid
                    })
                    .map(|t| t.id)
            });
        (labels, tid)
    };

    let client = state.http_client_for_account(&account)?;
    gitlab::get_issue_detail(
        &client,
        &account,
        &token,
        &project,
        issue_iid,
        &snapshot_labels,
        todo_id,
    )
    .await
    .map_err(err_str)
}

#[tauri::command]
async fn get_mr_detail(
    state: State<'_, AppState>,
    project_id: String,
    mr_iid: u64,
) -> Result<MergeRequestItem, String> {
    if state.is_demo_context(Some(&project_id))? {
        let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return demo.get_mr_detail(&project_id, mr_iid).map_err(err_str);
    }

    let (project, account, token) = state.resolve_project_and_account(&project_id)?;
    let (snapshot_labels, todo_id) = {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        let labels = db
            .get_project_snapshot(&project_id)
            .ok()
            .flatten()
            .map(|s| s.labels)
            .unwrap_or_default();
        let tid = db
            .get_overview()
            .ok()
            .flatten()
            .and_then(|ov| {
                ov.todos
                    .into_iter()
                    .find(|t| {
                        t.account_id == account.id
                            && t.remote_project_id == project.remote_project_id
                            && t.target_type == "MergeRequest"
                            && t.target_iid == mr_iid
                    })
                    .map(|t| t.id)
            });
        (labels, tid)
    };

    let client = state.http_client_for_account(&account)?;
    gitlab::get_mr_detail(
        &client,
        &account,
        &token,
        &project,
        mr_iid,
        &snapshot_labels,
        todo_id,
    )
    .await
    .map_err(err_str)
}

#[tauri::command]
async fn get_issue_notes(
    state: State<'_, AppState>,
    project_id: String,
    issue_iid: u64,
) -> Result<Vec<NoteItem>, String> {
    if state.is_demo_context(Some(&project_id))? {
        let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return Ok(demo.get_issue_notes(&project_id, issue_iid));
    }

    let (project, account, token) = state.resolve_project_and_account(&project_id)?;
    let client = state.http_client_for_account(&account)?;
    gitlab::get_issue_notes(&client, &account, &token, &project, issue_iid)
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn add_issue_note(
    state: State<'_, AppState>,
    project_id: String,
    issue_iid: u64,
    body: String,
) -> Result<NoteItem, String> {
    if body.trim().is_empty() {
        return Err("评论内容不能为空".to_string());
    }
    if state.is_demo_context(Some(&project_id))? {
        let mut demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return Ok(demo.add_issue_note(&project_id, issue_iid, body.trim()));
    }

    let (project, account, token) = state.resolve_project_and_account(&project_id)?;
    let client = state.http_client_for_account(&account)?;
    gitlab::add_issue_note(&client, &account, &token, &project, issue_iid, body.trim())
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn get_mr_notes(
    state: State<'_, AppState>,
    project_id: String,
    mr_iid: u64,
) -> Result<Vec<NoteItem>, String> {
    if state.is_demo_context(Some(&project_id))? {
        let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return Ok(demo.get_mr_notes(&project_id, mr_iid));
    }

    let (project, account, token) = state.resolve_project_and_account(&project_id)?;
    let client = state.http_client_for_account(&account)?;
    gitlab::get_mr_notes(&client, &account, &token, &project, mr_iid)
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn add_mr_note(
    state: State<'_, AppState>,
    project_id: String,
    mr_iid: u64,
    body: String,
) -> Result<NoteItem, String> {
    if body.trim().is_empty() {
        return Err("评论内容不能为空".to_string());
    }
    if state.is_demo_context(Some(&project_id))? {
        let mut demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return Ok(demo.add_mr_note(&project_id, mr_iid, body.trim()));
    }

    let (project, account, token) = state.resolve_project_and_account(&project_id)?;
    let client = state.http_client_for_account(&account)?;
    gitlab::add_mr_note(&client, &account, &token, &project, mr_iid, body.trim())
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn merge_merge_request(
    app: AppHandle,
    state: State<'_, AppState>,
    req: MergeMergeRequestRequest,
) -> Result<MergeRequestItem, String> {
    if state.is_demo_context(Some(&req.project_id))? {
        let (merged, remaining) = {
            let mut demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
            let merged = demo
                .merge_merge_request(&req.project_id, req.mr_iid)
                .map_err(err_str)?;
            (merged, demo.overview.todos.len())
        };
        let _ = window::update_tray_badge(&app, remaining);
        return Ok(merged);
    }

    let (project, account, token) = state.resolve_project_and_account(&req.project_id)?;
    let snapshot_labels = {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        db.get_project_snapshot(&req.project_id)
            .ok()
            .flatten()
            .map(|s| s.labels)
            .unwrap_or_default()
    };

    let client = state.http_client_for_account(&account)?;
    let merged = gitlab::merge_merge_request(
        &client,
        &account,
        &token,
        &project,
        &req,
        &snapshot_labels,
    )
    .await
    .map_err(err_str)?;

    {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        if let Ok(Some(mut snap)) = db.get_project_snapshot(&req.project_id) {
            if let Some(slot) = snap.merge_requests.iter_mut().find(|m| m.iid == merged.iid) {
                *slot = merged.clone();
            }
            let _ = db.save_project_snapshot(&snap);
        }
    }

    Ok(merged)
}

#[tauri::command]
async fn request_mr_ai_review(
    state: State<'_, AppState>,
    req: RequestMrReviewRequest,
) -> Result<MergeRequestItem, String> {
    if state.is_demo_context(Some(&req.project_id))? {
        let mut demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return demo
            .request_mr_ai_review(&req.project_id, req.mr_iid)
            .map_err(err_str);
    }

    let (project, account, token) = state.resolve_project_and_account(&req.project_id)?;
    let (snapshot_labels, todo_id) = {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        let labels = db
            .get_project_snapshot(&req.project_id)
            .ok()
            .flatten()
            .map(|s| s.labels)
            .unwrap_or_default();
        let tid = db
            .get_overview()
            .ok()
            .flatten()
            .and_then(|ov| {
                ov.todos
                    .into_iter()
                    .find(|t| {
                        t.account_id == account.id
                            && t.remote_project_id == project.remote_project_id
                            && t.target_type == "MergeRequest"
                            && t.target_iid == req.mr_iid
                    })
                    .map(|t| t.id)
            });
        (labels, tid)
    };

    let client = state.http_client_for_account(&account)?;
    let updated = gitlab::request_mr_ai_review(
        &client,
        &account,
        &token,
        &project,
        req.mr_iid,
        &snapshot_labels,
        todo_id,
    )
    .await
    .map_err(err_str)?;

    {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        if let Ok(Some(mut snap)) = db.get_project_snapshot(&req.project_id) {
            if let Some(slot) = snap.merge_requests.iter_mut().find(|m| m.iid == updated.iid) {
                *slot = updated.clone();
            }
            for lbl in &updated.labels {
                if !snap.labels.iter().any(|existing| existing.name == lbl.name) {
                    snap.labels.push(lbl.clone());
                }
            }
            let _ = db.save_project_snapshot(&snap);
        }
    }

    Ok(updated)
}

#[tauri::command]
async fn check_review_bot_health(
    state: State<'_, AppState>,
    url: String,
) -> Result<ReviewBotHealthStatus, String> {
    let bypass = gitlab::is_private_or_local_url(&url);
    let client = state.http_client(3, false, bypass)?;
    Ok(review_bot::check_review_bot_health(&client, &url).await)
}

#[tauri::command]
async fn mark_todo_done(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
    todo_id: u64,
) -> Result<usize, String> {
    if state.is_demo_context(Some(&account_id))? {
        let remaining = {
            let mut demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
            demo.mark_todo_done(todo_id);
            demo.overview.todos.len()
        };
        window::update_tray_badge(&app, remaining).map_err(err_str)?;
        return Ok(remaining);
    }

    let (account, token) = state.resolve_account_and_token(&account_id)?;
    let client = state.http_client_for_account(&account)?;
    gitlab::mark_todo_done(&client, &account, &token, todo_id)
        .await
        .map_err(err_str)?;

    let mut remaining: usize = 0;
    {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        if let Ok(Some(mut overview)) = db.get_overview() {
            overview.todos.retain(|t| t.id != todo_id);
            remaining = overview.todos.len();
            let _ = db.save_overview(&overview);
        }
        if let Ok(snapshots) = db.list_project_snapshots() {
            for mut snap in snapshots {
                let mut touched = false;
                for issue in &mut snap.issues {
                    if issue.todo_id == Some(todo_id) {
                        issue.todo_id = None;
                        issue.has_mention_for_me = false;
                        touched = true;
                    }
                }
                for mr in &mut snap.merge_requests {
                    if mr.todo_id == Some(todo_id) {
                        mr.todo_id = None;
                        mr.has_mention_for_me = false;
                        touched = true;
                    }
                }
                if touched {
                    let _ = db.save_project_snapshot(&snap);
                }
            }
        }
    }
    window::update_tray_badge(&app, remaining).map_err(err_str)?;
    Ok(remaining)
}

#[tauri::command]
async fn proxy_gitlab_image(
    state: State<'_, AppState>,
    project_id: String,
    image_url: String,
) -> Result<String, String> {
    if state.is_demo_context(Some(&project_id))? {
        return Ok(DemoStore::proxy_demo_image(&image_url));
    }

    let (project, account, token) = state.resolve_project_and_account(&project_id)?;
    let client = state.http_client_for_account_with_min_timeout(&account, 5)?;
    gitlab::proxy_gitlab_image(&client, &account, &token, &project, &image_url)
        .await
        .map_err(err_str)
}

#[tauri::command]
fn estimate_issue_time(
    state: State<'_, AppState>,
    project_id: String,
    issue_iid: u64,
) -> Result<TimeSuggestion, String> {
    if state.is_demo_context(Some(&project_id))? {
        let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return Ok(demo.estimate_issue_time(&project_id, issue_iid));
    }

    let time_estimate = {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        db.get_project_snapshot(&project_id)
            .ok()
            .flatten()
            .and_then(|snap| snap.issues.into_iter().find(|i| i.iid == issue_iid))
            .map(|i| i.time_stats.time_estimate)
            .unwrap_or(0)
    };

    Ok(time_tracker::suggest_issue_time(
        &project_id,
        issue_iid,
        time_estimate,
    ))
}

#[tauri::command]
async fn add_spent_time(
    state: State<'_, AppState>,
    project_id: String,
    issue_iid: u64,
    duration: String,
    summary: Option<String>,
) -> Result<IssueItem, String> {
    if state.is_demo_context(Some(&project_id))? {
        let mut demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return demo
            .add_spent_time(&project_id, issue_iid, &duration)
            .map_err(err_str);
    }

    let (project, account, token) = state.resolve_project_and_account(&project_id)?;
    let client = state.http_client_for_account(&account)?;
    let stats = gitlab::add_spent_time(
        &client,
        &account,
        &token,
        &project,
        issue_iid,
        &duration,
        summary.as_deref(),
    )
    .await
    .map_err(err_str)?;

    let snapshot_labels = {
        let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
        if let Ok(Some(mut snap)) = db.get_project_snapshot(&project_id) {
            if let Some(issue) = snap.issues.iter_mut().find(|i| i.iid == issue_iid) {
                issue.time_stats = stats;
                issue.updated_at = Utc::now().to_rfc3339();
                let updated_issue = issue.clone();
                let _ = db.save_project_snapshot(&snap);
                return Ok(updated_issue);
            }
            snap.labels
        } else {
            vec![]
        }
    };

    gitlab::get_issue_detail(
        &client,
        &account,
        &token,
        &project,
        issue_iid,
        &snapshot_labels,
        None,
    )
    .await
    .map_err(err_str)
}

#[tauri::command]
async fn collect_weekly_materials(
    state: State<'_, AppState>,
    project_ids: Vec<String>,
    start_date: String,
    end_date: String,
    perspective: String,
    status_filters: Option<HashMap<String, Vec<String>>>,
) -> Result<Vec<WeeklyMaterialItem>, String> {
    if state.is_demo_context(project_ids.first().map(String::as_str))? {
        let demo = state.demo.lock().map_err(|_| "Demo 锁异常".to_string())?;
        return Ok(demo.collect_weekly_materials(
            &project_ids,
            &start_date,
            &end_date,
            &perspective,
            status_filters.as_ref(),
        ));
    }

    let settings = state.load_persisted_settings()?;
    let target_projects: Vec<ProjectConfig> = settings
        .projects
        .iter()
        .filter(|p| {
            p.enabled
                && (project_ids.is_empty() || project_ids.iter().any(|id| id == &p.id))
        })
        .cloned()
        .collect();

    let mut all_items = Vec::new();
    for project in target_projects {
        let account = settings
            .accounts
            .iter()
            .find(|a| a.id == project.account_id)
            .cloned();
        let Some(account) = account else {
            continue;
        };

        let token = secrets::get_secret(&secrets::account_token_key(&account.id))
            .ok()
            .flatten()
            .filter(|t| !t.trim().is_empty());

        let cached_snapshot = {
            let db = state.cache.lock().map_err(|_| "数据库锁异常".to_string())?;
            db.get_project_snapshot(&project.id).ok().flatten()
        };
        let active_board = cached_snapshot.as_ref().and_then(|snap| {
            let bid = project.default_board_id.or(snap.active_board_id);
            bid.and_then(|id| snap.boards.iter().find(|b| b.id == id))
                .or_else(|| snap.boards.first())
                .cloned()
        });

        let issues = match (
            token,
            state.http_client_for_account_with_min_timeout(&account, 5),
        ) {
            (Some(tok), Ok(client)) if account.provider == ProviderKind::Gitlab => {
                match gitlab::fetch_weekly_project_items(&client, &account, &tok, &project, &start_date)
                    .await
                {
                    Ok(list) => list,
                    Err(_) => cached_snapshot.map(|s| s.issues).unwrap_or_default(),
                }
            }
            _ => cached_snapshot.map(|s| s.issues).unwrap_or_default(),
        };

        let allowed_statuses = status_filters
            .as_ref()
            .and_then(|m| m.get(&project.id))
            .map(|v| v.as_slice());

        let items = ai_runner::filter_weekly_materials(
            &issues,
            &start_date,
            &end_date,
            &perspective,
            account.user_id,
            account.username.as_deref(),
            active_board.as_ref(),
            &project.done_labels,
            allowed_statuses,
        );
        all_items.extend(items);
    }

    all_items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(all_items)
}

#[tauri::command]
async fn generate_weekly_report(
    state: State<'_, AppState>,
    req: WeeklyReportRequest,
) -> Result<WeeklyReportResult, String> {
    let settings = state.effective_settings()?;
    let using_codex = settings.ai.provider.eq_ignore_ascii_case("codex")
        && ai_runner::find_codex_binary().is_ok();
    let needs_openai_key = !using_codex && !settings.ai.generic_base_url.trim().is_empty();
    let api_key = if needs_openai_key {
        secrets::get_secret(secrets::generic_ai_key_name())
            .ok()
            .flatten()
    } else {
        None
    };
    let bypass = gitlab::is_private_or_local_url(&settings.ai.generic_base_url);
    let client = state.http_client(90, false, bypass)?;
    ai_runner::generate_weekly_report(&client, &settings, api_key.as_deref(), &req)
        .await
        .map_err(err_str)
}

#[tauri::command]
fn get_window_mode(state: State<'_, AppState>) -> Result<String, String> {
    let mode = state
        .window_mode
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "compact".to_string());
    Ok(mode)
}

#[tauri::command]
fn set_window_mode(
    app: AppHandle,
    state: State<'_, AppState>,
    mode: String,
) -> Result<String, String> {
    window::set_window_mode(&app, &state, &mode).map_err(err_str)
}

#[tauri::command]
fn set_window_pinned(
    app: AppHandle,
    state: State<'_, AppState>,
    pinned: bool,
) -> Result<bool, String> {
    Ok(window::set_window_pinned(&app, &state, pinned))
}

#[tauri::command]
fn hide_main_window(app: AppHandle) -> Result<(), String> {
    window::hide_main_window(&app);
    Ok(())
}

#[tauri::command]
async fn update_tray_badge(app: AppHandle, mention_count: usize) -> Result<(), String> {
    window::update_tray_badge(&app, mention_count).map_err(err_str)
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err(format!("仅允许打开 http/https 链接: {trimmed}"));
    }
    app.opener()
        .open_url(trimmed, None::<&str>)
        .map_err(|e| format!("打开外部链接失败: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let cache = CacheDb::open_default().expect("failed to open Collie SQLite cache database");
    let initial_shortcut = cache
        .get_settings()
        .map(|s| s.shortcut)
        .unwrap_or_else(|_| "Alt+Shift+K".to_string());
    let state = AppState::new(cache);

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(state)
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }
            window::setup_tray_and_window(app, &initial_shortcut)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            save_account,
            delete_account,
            test_account_connection,
            list_remote_projects,
            save_generic_ai_key,
            fetch_ai_models,
            test_ai_connection,
            fetch_codex_models,
            test_codex_connection,
            get_cached_overview,
            sync_overview,
            get_cached_project_snapshot,
            sync_project,
            move_issue_column,
            reorder_issue,
            update_issue_meta,
            get_issue_detail,
            get_mr_detail,
            get_issue_notes,
            add_issue_note,
            get_mr_notes,
            add_mr_note,
            merge_merge_request,
            request_mr_ai_review,
            check_review_bot_health,
            mark_todo_done,
            proxy_gitlab_image,
            estimate_issue_time,
            add_spent_time,
            collect_weekly_materials,
            generate_weekly_report,
            get_window_mode,
            set_window_mode,
            set_window_pinned,
            hide_main_window,
            update_tray_badge,
            open_external_url,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Collie application")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                window::show_main_window(app);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_synthetic_remote_project_id() {
        assert_eq!(
            parse_remote_project_id("remote:acc-company-gitlab:53"),
            Some(("acc-company-gitlab", 53))
        );
        assert_eq!(parse_remote_project_id("proj-company-122"), None);
        assert_eq!(parse_remote_project_id("remote::53"), None);
        assert_eq!(parse_remote_project_id("remote:acc:abc"), None);
    }
}
