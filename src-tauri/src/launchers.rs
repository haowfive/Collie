use crate::git;
use crate::models::{
    AppSettings, CustomLauncher, IssueItem, LaunchIssueRequest, LinkedThreadInfo, NoteItem,
    ProjectConfig, WorkspaceMode,
};
use crate::secrets::collie_home_dir;
use anyhow::{anyhow, bail, Context, Result};
use chrono::{DateTime, Utc};
use serde_json::Value;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[derive(Debug, Clone)]
pub enum LauncherKind {
    T3Code,
    TerminalCli {
        command_template: String,
        terminal_app: String,
    },
    Editor {
        command_template: String,
    },
    Custom {
        command_template: String,
    },
}

pub struct TemplateVars<'a> {
    pub repo_path: &'a str,
    pub worktree_path: &'a str,
    pub base_branch: &'a str,
    pub new_branch: &'a str,
    pub issue_iid: u64,
    pub issue_title: &'a str,
    pub issue_url: &'a str,
    pub prompt_file: &'a str,
    pub prompt_text: &'a str,
}

#[derive(Debug, Clone)]
pub struct T3StartOutput {
    pub thread_id: String,
    pub link: Option<String>,
    pub worktree_path: Option<String>,
    pub branch_name: Option<String>,
    pub status: String,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone)]
pub struct T3ThreadState {
    pub status: String,
    pub waiting_for_input: bool,
    pub last_reply: Option<String>,
    pub updated_at: Option<String>,
    pub link: Option<String>,
    pub branch_name: Option<String>,
    pub worktree_path: Option<String>,
    pub activity_timestamps: Vec<i64>,
}

pub struct LaunchOutcome {
    pub linked_thread: LinkedThreadInfo,
    pub message: String,
    pub copied_to_clipboard: bool,
    pub activity_timestamps: Vec<i64>,
}

pub fn resolve_launcher(
    launcher_id: &str,
    custom_launchers: &[CustomLauncher],
) -> Result<LauncherKind> {
    if launcher_id == "t3code" {
        return Ok(LauncherKind::T3Code);
    }
    let found = custom_launchers
        .iter()
        .find(|l| l.id == launcher_id)
        .ok_or_else(|| anyhow!("未找到执行器配置: {launcher_id}"))?;

    match found.kind.as_str() {
        "terminal_cli" => Ok(LauncherKind::TerminalCli {
            command_template: found.command_template.clone(),
            terminal_app: found
                .terminal_app
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "Terminal".to_string()),
        }),
        "editor" => Ok(LauncherKind::Editor {
            command_template: found.command_template.clone(),
        }),
        "custom" => Ok(LauncherKind::Custom {
            command_template: found.command_template.clone(),
        }),
        other => bail!("不支持的执行器类型: {other}"),
    }
}

pub fn resolve_t3_bin(configured: &str) -> String {
    let trimmed = configured.trim();
    if !trimmed.is_empty() && Path::new(trimmed).exists() {
        return trimmed.to_string();
    }
    if let Some(home) = dirs::home_dir() {
        let local_bin = home.join(".local/bin/t3");
        if local_bin.exists() {
            return local_bin.to_string_lossy().to_string();
        }
    }
    "t3".to_string()
}

pub fn build_issue_prompt(
    project: &ProjectConfig,
    issue: &IssueItem,
    notes: &[NoteItem],
    base_branch: &str,
    new_branch: &str,
    user_note: &str,
) -> String {
    let labels = if issue.labels.is_empty() {
        "无".to_string()
    } else {
        issue
            .labels
            .iter()
            .map(|l| l.name.as_str())
            .collect::<Vec<_>>()
            .join(", ")
    };

    let recent_comments: Vec<String> = notes
        .iter()
        .filter(|n| !n.system)
        .rev()
        .take(5)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|n| {
            let author = n
                .author
                .as_ref()
                .map(|a| a.name.as_str())
                .unwrap_or("成员");
            format!("- **{author}** ({}): {}", n.created_at, n.body.trim())
        })
        .collect();

    let comments_section = if recent_comments.is_empty() {
        "（暂无评论）".to_string()
    } else {
        recent_comments.join("\n")
    };

    let note_section = if user_note.trim().is_empty() {
        "（无额外补充，按 Issue 描述推进）".to_string()
    } else {
        user_note.trim().to_string()
    };

    let desc = if issue.description.trim().is_empty() {
        "（无正文描述）".to_string()
    } else {
        issue.description.trim().to_string()
    };

    format!(
        "请处理以下任务（工作区已基于最新 {base_branch} 切出分支 {new_branch}）：\n\n\
        - 来源：GitLab · {} · #{}\n\
        - 标题：{}\n\
        - 链接：{}\n\
        - 标签：{labels}\n\n\
        ### 需求描述\n{desc}\n\n\
        ### 最近关键评论\n{comments_section}\n\n\
        ### 我的补充说明\n{note_section}\n\n\
        ### 协作约定\n\
        - 请直接在当前分支开展分析与开发，无需重新切分支。\n\
        - 如需更新 Issue 状态、添加评论或发起 MR，请通过 GitLab MCP 完成（仅创建 MR，不直接点击合并）。",
        project.path_with_namespace, issue.iid, issue.title, issue.web_url
    )
}

pub fn expand_template(template: &str, vars: &TemplateVars<'_>) -> String {
    template
        .replace("{repo_path}", vars.repo_path)
        .replace("{worktree_path}", vars.worktree_path)
        .replace("{base_branch}", vars.base_branch)
        .replace("{new_branch}", vars.new_branch)
        .replace("{issue_iid}", &vars.issue_iid.to_string())
        .replace("{issue_title}", vars.issue_title)
        .replace("{issue_url}", vars.issue_url)
        .replace("{prompt_file}", vars.prompt_file)
        .replace("{prompt_text}", vars.prompt_text)
}

fn write_prompt_file(prompt: &str) -> Result<PathBuf> {
    let prompts_dir = collie_home_dir()?.join("prompts");
    fs::create_dir_all(&prompts_dir)?;
    let path = prompts_dir.join(format!("{}.md", uuid::Uuid::new_v4()));
    fs::write(&path, prompt).with_context(|| format!("写入 Prompt 文件失败: {}", path.display()))?;
    Ok(path)
}

fn copy_to_clipboard(text: &str) -> Result<()> {
    let mut child = Command::new("pbcopy")
        .stdin(Stdio::piped())
        .spawn()
        .context("调用 pbcopy 失败")?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(text.as_bytes())?;
    }
    let status = child.wait()?;
    if !status.success() {
        bail!("pbcopy 退出状态异常");
    }
    Ok(())
}

fn escape_applescript_string(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

fn shell_single_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn enriched_path_env() -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(home) = dirs::home_dir() {
        parts.push(home.join(".local/bin").to_string_lossy().to_string());
    }
    parts.push("/opt/homebrew/bin".to_string());
    parts.push("/usr/local/bin".to_string());
    if let Ok(existing) = std::env::var("PATH") {
        if !existing.is_empty() {
            parts.push(existing);
        }
    }
    parts.join(":")
}

fn run_command_with_stdin(bin: &str, args: &[String], stdin_text: &str) -> Result<String> {
    let mut child = Command::new(bin)
        .env("PATH", enriched_path_env())
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .with_context(|| format!("启动命令失败: {bin}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(stdin_text.as_bytes())?;
    }

    let output = child.wait_with_output()?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        Err(anyhow!("{bin} 执行失败: {msg}"))
    }
}

pub fn ensure_t3_project(t3_bin: &str, repo_path: &str) {
    let _ = Command::new(t3_bin)
        .env("PATH", enriched_path_env())
        .args(["project", "add", repo_path])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

#[derive(Debug, Clone)]
pub struct T3StartParams<'a> {
    pub repo_path: &'a str,
    pub title: &'a str,
    pub prompt: &'a str,
    pub worktree_base: Option<&'a str>,
    pub new_branch: Option<&'a str>,
    pub provider: Option<&'a str>,
    pub model: Option<&'a str>,
    pub model_option: Option<&'a str>,
}

pub fn start_t3_thread(t3_bin: &str, params: &T3StartParams<'_>) -> Result<T3StartOutput> {
    ensure_t3_project(t3_bin, params.repo_path);

    let mut args = vec![
        "thread".to_string(),
        "start".to_string(),
        "--title".to_string(),
        params.title.to_string(),
    ];

    if let Some(base) = params
        .worktree_base
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        args.push("--worktree".to_string());
        args.push(base.to_string());
        if let Some(br) = params.new_branch.map(str::trim).filter(|s| !s.is_empty()) {
            args.push("--branch".to_string());
            args.push(br.to_string());
        }
    }

    let prov = params.provider.map(str::trim).filter(|s| !s.is_empty());
    let mdl = params.model.map(str::trim).filter(|s| !s.is_empty());
    if let (Some(p), Some(m)) = (prov, mdl) {
        args.push("--provider".to_string());
        args.push(p.to_string());
        args.push("--model".to_string());
        args.push(m.to_string());
        if let Some(opt_str) = params.model_option.map(str::trim).filter(|s| !s.is_empty()) {
            for pair in opt_str
                .split(|c: char| c == ',' || c.is_whitespace())
                .map(str::trim)
                .filter(|s| s.contains('='))
            {
                args.push("--option".to_string());
                args.push(pair.to_string());
            }
        }
    }

    args.push("--json".to_string());
    args.push(params.repo_path.to_string());
    args.push("-".to_string());

    let stdout = run_command_with_stdin(t3_bin, &args, params.prompt)?;
    parse_t3_thread_start(&stdout)
}

pub fn parse_t3_thread_start(stdout: &str) -> Result<T3StartOutput> {
    let trimmed = stdout.trim();
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        let thread_obj = val.get("thread").unwrap_or(&val);
        let thread_id = thread_obj
            .get("threadId")
            .or_else(|| thread_obj.get("id"))
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow!("t3 thread start 返回缺少 threadId: {trimmed}"))?
            .to_string();
        let link = thread_obj
            .get("link")
            .and_then(Value::as_str)
            .map(str::to_string);
        let worktree_path = thread_obj
            .get("worktreePath")
            .and_then(Value::as_str)
            .map(str::to_string);
        let branch_name = thread_obj
            .get("branch")
            .and_then(Value::as_str)
            .map(str::to_string);
        let status = normalize_t3_status(
            thread_obj
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("running"),
        );
        let updated_at = thread_obj
            .get("updatedAt")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| Some(Utc::now().to_rfc3339()));

        return Ok(T3StartOutput {
            thread_id,
            link,
            worktree_path,
            branch_name,
            status,
            updated_at,
        });
    }

    // Plain-text fallback: first non-empty whitespace token as threadId.
    let fallback_id = trimmed
        .lines()
        .last()
        .and_then(|l| l.split_whitespace().last())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("无法解析 t3 thread start 输出: {trimmed}"))?;

    Ok(T3StartOutput {
        thread_id: fallback_id.to_string(),
        link: None,
        worktree_path: None,
        branch_name: None,
        status: "running".to_string(),
        updated_at: Some(Utc::now().to_rfc3339()),
    })
}

fn normalize_t3_status(raw: &str) -> String {
    match raw.to_ascii_lowercase().as_str() {
        "running" | "working" | "in_progress" | "queued" => "running".to_string(),
        "waiting" | "waiting_for_input" | "blocked" => "waiting".to_string(),
        "completed" | "done" | "settled" => "completed".to_string(),
        "idle" | "stopped" => "idle".to_string(),
        _ => "unknown".to_string(),
    }
}

fn parse_iso_timestamp(ts: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(ts)
        .ok()
        .map(|dt| dt.timestamp())
}

pub fn parse_t3_thread_show(stdout: &str) -> Result<T3ThreadState> {
    let val: Value = serde_json::from_str(stdout.trim())
        .with_context(|| format!("解析 t3 thread show JSON 失败: {}", stdout.trim()))?;
    let thread_obj = val.get("thread").unwrap_or(&val);

    let raw_status = thread_obj
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or("unknown");
    let pending_requests = thread_obj
        .get("pendingRequestCount")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let explicit_waiting = thread_obj
        .get("waitingForInput")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let waiting_for_input = explicit_waiting || pending_requests > 0;
    let status = if waiting_for_input {
        "waiting".to_string()
    } else {
        normalize_t3_status(raw_status)
    };

    let link = thread_obj
        .get("link")
        .and_then(Value::as_str)
        .map(str::to_string);
    let updated_at = thread_obj
        .get("updatedAt")
        .and_then(Value::as_str)
        .map(str::to_string);
    let branch_name = thread_obj
        .get("branch")
        .and_then(Value::as_str)
        .map(str::to_string);
    let worktree_path = thread_obj
        .get("worktreePath")
        .and_then(Value::as_str)
        .map(str::to_string);

    let mut activity_timestamps = Vec::new();
    if let Some(created) = thread_obj
        .get("createdAt")
        .and_then(Value::as_str)
        .and_then(parse_iso_timestamp)
    {
        activity_timestamps.push(created);
    }
    if let Some(updated) = updated_at.as_deref().and_then(parse_iso_timestamp) {
        activity_timestamps.push(updated);
    }

    let mut last_reply: Option<String> = None;
    if let Some(messages) = val.get("messages").and_then(Value::as_array) {
        for msg in messages {
            if let Some(ts) = msg
                .get("createdAt")
                .and_then(Value::as_str)
                .and_then(parse_iso_timestamp)
            {
                activity_timestamps.push(ts);
            }
            let role = msg.get("role").and_then(Value::as_str).unwrap_or("");
            if role == "assistant" {
                if let Some(text) = msg.get("text").and_then(Value::as_str) {
                    let trimmed = text.trim();
                    if !trimmed.is_empty() {
                        let snippet: String = trimmed.chars().take(600).collect();
                        last_reply = Some(snippet);
                    }
                }
            }
        }
    }

    if status == "running" {
        activity_timestamps.push(Utc::now().timestamp());
    }

    Ok(T3ThreadState {
        status,
        waiting_for_input,
        last_reply,
        updated_at,
        link,
        branch_name,
        worktree_path,
        activity_timestamps,
    })
}

pub fn show_t3_thread(t3_bin: &str, thread_id: &str) -> Result<T3ThreadState> {
    let output = Command::new(t3_bin)
        .env("PATH", enriched_path_env())
        .args(["thread", "show", "--messages", "5", "--json", thread_id])
        .output()
        .with_context(|| format!("调用 {t3_bin} thread show 失败"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        bail!("t3 thread show 失败: {stderr}");
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_t3_thread_show(&stdout)
}

pub fn send_t3_followup(t3_bin: &str, thread_id: &str, message: &str) -> Result<()> {
    let args = vec![
        "thread".to_string(),
        "send".to_string(),
        "--json".to_string(),
        thread_id.to_string(),
        "-".to_string(),
    ];
    let _ = run_command_with_stdin(t3_bin, &args, message)?;
    Ok(())
}

pub fn open_in_t3_code(t3_bin: &str, repo_path: &str) -> Result<()> {
    let output = Command::new(t3_bin)
        .env("PATH", enriched_path_env())
        .args(["app", repo_path])
        .output()
        .with_context(|| format!("调用 {t3_bin} app 失败"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        bail!("打开 T3 Code 失败: {stderr}");
    }
    Ok(())
}

fn launch_macos_terminal(terminal_app: &str, working_dir: &str, command: &str) -> Result<()> {
    let full_cmd = format!("cd {} && {}", shell_single_quote(working_dir), command);
    let escaped_cmd = escape_applescript_string(&full_cmd);
    let script = if terminal_app.to_ascii_lowercase().contains("iterm") {
        format!(
            "tell application \"iTerm\"\n\
             activate\n\
             if (count of windows) = 0 then\n\
               create window with default profile\n\
             else\n\
               tell current window to create tab with default profile\n\
             end if\n\
             tell current session of current window to write text \"{escaped_cmd}\"\n\
             end tell"
        )
    } else {
        format!(
            "tell application \"Terminal\"\n\
             activate\n\
             do script \"{escaped_cmd}\"\n\
             end tell"
        )
    };

    let output = Command::new("osascript")
        .args(["-e", &script])
        .output()
        .context("调用 osascript 启动终端失败")?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        bail!("启动终端失败: {stderr}");
    }
    Ok(())
}

pub fn execute_launch(
    settings: &AppSettings,
    project: &ProjectConfig,
    issue: &IssueItem,
    notes: &[NoteItem],
    req: &LaunchIssueRequest,
) -> Result<LaunchOutcome> {
    let repo_path = project
        .local_repo_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("请先在项目设置中配置本地仓库路径 (localRepoPath)"))?;

    if !Path::new(repo_path).exists() {
        bail!("配置的本地仓库路径不存在: {repo_path}");
    }

    let base_branch = if req.base_branch.trim().is_empty() {
        project.default_base_branch.as_str()
    } else {
        req.base_branch.trim()
    };

    let mut fetch_fallback_note = String::new();
    if req.fetch_first {
        if let Err(err) = git::fetch_origin(repo_path) {
            if git::ref_exists(Path::new(repo_path), base_branch) {
                fetch_fallback_note = "（远端拉取暂不可用，已基于本地最新分支切出）".to_string();
            } else {
                return Err(err);
            }
        }
    }
    let new_branch = if req.new_branch.trim().is_empty() {
        git::render_branch_name(
            &project.branch_template,
            &project.bug_branch_template,
            issue.iid,
            &issue.title,
            &issue.labels,
        )
    } else {
        git::sanitize_branch_name(&req.new_branch)
    };

    let prompt = build_issue_prompt(project, issue, notes, base_branch, &new_branch, &req.user_note);
    let kind = resolve_launcher(&req.launcher_id, &settings.custom_launchers)?;
    let now_ts = Utc::now().timestamp();

    match kind {
        LauncherKind::T3Code => {
            let t3_bin = resolve_t3_bin(&settings.ai.t3_cli_path);
            let title = format!("#{} {}", issue.iid, issue.title);

            let (worktree_arg, branch_arg) = match req.workspace_mode {
                WorkspaceMode::Worktree => (Some(base_branch), Some(new_branch.as_str())),
                WorkspaceMode::Current => {
                    git::prepare_worktree_or_branch(
                        repo_path,
                        &project.path_with_namespace,
                        base_branch,
                        &new_branch,
                        &WorkspaceMode::Current,
                    )?;
                    (None, None)
                }
            };

            let started = start_t3_thread(
                &t3_bin,
                &T3StartParams {
                    repo_path,
                    title: &title,
                    prompt: &prompt,
                    worktree_base: worktree_arg,
                    new_branch: branch_arg,
                    provider: req.provider.as_deref(),
                    model: req.model.as_deref(),
                    model_option: req.model_option.as_deref(),
                },
            )?;

            let linked = LinkedThreadInfo {
                thread_id: started.thread_id,
                launcher_id: "t3code".to_string(),
                repo_path: repo_path.to_string(),
                branch_name: started.branch_name.or_else(|| Some(new_branch.clone())),
                base_branch: Some(base_branch.to_string()),
                worktree_path: started.worktree_path,
                managed_by_collie: false,
                status: started.status,
                waiting_for_input: false,
                last_reply: None,
                updated_at: started.updated_at,
                link: started.link,
            };

            Ok(LaunchOutcome {
                linked_thread: linked,
                message: format!("已在 T3 Code 中启动会话（分支 {new_branch}）{fetch_fallback_note}"),
                copied_to_clipboard: false,
                activity_timestamps: vec![now_ts],
            })
        }
        LauncherKind::TerminalCli {
            command_template,
            terminal_app,
        } => {
            let prep = git::prepare_worktree_or_branch(
                repo_path,
                &project.path_with_namespace,
                base_branch,
                &new_branch,
                &req.workspace_mode,
            )?;
            let prompt_file = write_prompt_file(&prompt)?;
            let prompt_file_str = prompt_file.to_string_lossy().to_string();
            let cmd = expand_template(
                &command_template,
                &TemplateVars {
                    repo_path,
                    worktree_path: &prep.working_path,
                    base_branch,
                    new_branch: &prep.branch_name,
                    issue_iid: issue.iid,
                    issue_title: &issue.title,
                    issue_url: &issue.web_url,
                    prompt_file: &prompt_file_str,
                    prompt_text: &prompt,
                },
            );
            launch_macos_terminal(&terminal_app, &prep.working_path, &cmd)?;

            let linked = LinkedThreadInfo {
                thread_id: format!("cli-{}", uuid::Uuid::new_v4()),
                launcher_id: req.launcher_id.clone(),
                repo_path: repo_path.to_string(),
                branch_name: Some(prep.branch_name.clone()),
                base_branch: Some(base_branch.to_string()),
                worktree_path: prep.worktree_path,
                managed_by_collie: req.workspace_mode == WorkspaceMode::Worktree,
                status: "running".to_string(),
                waiting_for_input: false,
                last_reply: Some(format!("已在 {terminal_app} 启动终端执行器")),
                updated_at: Some(Utc::now().to_rfc3339()),
                link: None,
            };

            Ok(LaunchOutcome {
                linked_thread: linked,
                message: format!("已在 {terminal_app} 中打开工作区并启动命令"),
                copied_to_clipboard: false,
                activity_timestamps: vec![now_ts],
            })
        }
        LauncherKind::Editor { command_template } => {
            let prep = git::prepare_worktree_or_branch(
                repo_path,
                &project.path_with_namespace,
                base_branch,
                &new_branch,
                &req.workspace_mode,
            )?;
            let prompt_file = write_prompt_file(&prompt)?;
            let prompt_file_str = prompt_file.to_string_lossy().to_string();
            let copied = copy_to_clipboard(&prompt).is_ok();
            let cmd = expand_template(
                &command_template,
                &TemplateVars {
                    repo_path,
                    worktree_path: &prep.working_path,
                    base_branch,
                    new_branch: &prep.branch_name,
                    issue_iid: issue.iid,
                    issue_title: &issue.title,
                    issue_url: &issue.web_url,
                    prompt_file: &prompt_file_str,
                    prompt_text: &prompt,
                },
            );

            Command::new("sh")
                .args(["-c", &cmd])
                .current_dir(&prep.working_path)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .with_context(|| format!("启动编辑器命令失败: {cmd}"))?;

            let linked = LinkedThreadInfo {
                thread_id: format!("editor-{}", uuid::Uuid::new_v4()),
                launcher_id: req.launcher_id.clone(),
                repo_path: repo_path.to_string(),
                branch_name: Some(prep.branch_name.clone()),
                base_branch: Some(base_branch.to_string()),
                worktree_path: prep.worktree_path,
                managed_by_collie: req.workspace_mode == WorkspaceMode::Worktree,
                status: "idle".to_string(),
                waiting_for_input: false,
                last_reply: Some("已在编辑器打开工作区，任务 Prompt 已复制到剪贴板".to_string()),
                updated_at: Some(Utc::now().to_rfc3339()),
                link: None,
            };

            Ok(LaunchOutcome {
                linked_thread: linked,
                message: "已打开编辑器并将任务 Prompt 复制到剪贴板（Cmd+V 粘贴）".to_string(),
                copied_to_clipboard: copied,
                activity_timestamps: vec![now_ts],
            })
        }
        LauncherKind::Custom { command_template } => {
            let prep = git::prepare_worktree_or_branch(
                repo_path,
                &project.path_with_namespace,
                base_branch,
                &new_branch,
                &req.workspace_mode,
            )?;
            let prompt_file = write_prompt_file(&prompt)?;
            let prompt_file_str = prompt_file.to_string_lossy().to_string();
            let cmd = expand_template(
                &command_template,
                &TemplateVars {
                    repo_path,
                    worktree_path: &prep.working_path,
                    base_branch,
                    new_branch: &prep.branch_name,
                    issue_iid: issue.iid,
                    issue_title: &issue.title,
                    issue_url: &issue.web_url,
                    prompt_file: &prompt_file_str,
                    prompt_text: &prompt,
                },
            );

            Command::new("sh")
                .args(["-c", &cmd])
                .current_dir(&prep.working_path)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .with_context(|| format!("执行自定义命令失败: {cmd}"))?;

            let linked = LinkedThreadInfo {
                thread_id: format!("custom-{}", uuid::Uuid::new_v4()),
                launcher_id: req.launcher_id.clone(),
                repo_path: repo_path.to_string(),
                branch_name: Some(prep.branch_name.clone()),
                base_branch: Some(base_branch.to_string()),
                worktree_path: prep.worktree_path,
                managed_by_collie: req.workspace_mode == WorkspaceMode::Worktree,
                status: "running".to_string(),
                waiting_for_input: false,
                last_reply: Some("已触发自定义执行器命令".to_string()),
                updated_at: Some(Utc::now().to_rfc3339()),
                link: None,
            };

            Ok(LaunchOutcome {
                linked_thread: linked,
                message: format!("已触发自定义执行器（分支 {}）", prep.branch_name),
                copied_to_clipboard: false,
                activity_timestamps: vec![now_ts],
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_real_t3_thread_show_json_shape() {
        let json = r#"{
            "thread": {
                "threadId": "56dd9194-327c-4b98-8481-4ab20b976421",
                "link": "https://app.t3.codes/threads/env/56dd9194",
                "status": "completed",
                "pendingRequestCount": 0,
                "waitingForInput": false,
                "branch": "feat/issue-142",
                "worktreePath": "/tmp/wt-142",
                "createdAt": "2026-12-26T01:00:58.945Z",
                "updatedAt": "2026-12-26T01:18:02.126Z"
            },
            "messages": [
                { "role": "user", "text": "Fix bug" },
                { "role": "assistant", "text": "  Finished fixing auth refresh token race.  " }
            ]
        }"#;

        let parsed = parse_t3_thread_show(json).unwrap();
        assert_eq!(parsed.status, "completed");
        assert!(!parsed.waiting_for_input);
        assert_eq!(
            parsed.last_reply.as_deref(),
            Some("Finished fixing auth refresh token race.")
        );
        assert_eq!(parsed.branch_name.as_deref(), Some("feat/issue-142"));
        assert_eq!(parsed.activity_timestamps.len(), 2);
    }

    #[test]
    fn detects_waiting_for_input_from_pending_request_count() {
        let json = r#"{
            "thread": {
                "threadId": "abc",
                "status": "running",
                "pendingRequestCount": 1,
                "waitingForInput": false
            },
            "messages": []
        }"#;

        let parsed = parse_t3_thread_show(json).unwrap();
        assert_eq!(parsed.status, "waiting");
        assert!(parsed.waiting_for_input);
    }

    #[test]
    fn expands_custom_launcher_placeholders() {
        let expanded = expand_template(
            "my-cli --dir {worktree_path} --branch {new_branch} --issue #{issue_iid} --prompt {prompt_file}",
            &TemplateVars {
                repo_path: "/repo",
                worktree_path: "/wt/feat-1",
                base_branch: "origin/develop",
                new_branch: "feat/issue-1",
                issue_iid: 1,
                issue_title: "Hello",
                issue_url: "http://gitlab/issues/1",
                prompt_file: "/tmp/p.md",
                prompt_text: "body",
            },
        );
        assert_eq!(
            expanded,
            "my-cli --dir /wt/feat-1 --branch feat/issue-1 --issue #1 --prompt /tmp/p.md"
        );
    }
}
