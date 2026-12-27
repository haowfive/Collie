use crate::launchers;
use crate::models::{
    AppSettings, IssueItem, MergeRequestItem, WeeklyMaterialItem, WeeklyReportRequest,
    WeeklyReportResult,
};
use crate::secrets::collie_home_dir;
use anyhow::{anyhow, bail, Context, Result};
use reqwest::Client;
use serde_json::Value;
use std::fs;
use std::process::Command;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AiChannel {
    T3Code,
    Generic,
}

impl AiChannel {
    pub fn parse(raw: &str) -> Result<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "t3code" | "t3" => Ok(Self::T3Code),
            "generic" | "openai" => Ok(Self::Generic),
            other => bail!("不支持的 AI 通道: {other}"),
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::T3Code => "t3code",
            Self::Generic => "generic",
        }
    }
}

fn date_prefix(ts: &str) -> &str {
    if ts.len() >= 10 {
        &ts[..10]
    } else {
        ts
    }
}

fn in_date_range(ts: &str, start_date: &str, end_date: &str) -> bool {
    let d = date_prefix(ts);
    if d.len() < 10 {
        return false;
    }
    let after_start = start_date.is_empty() || d >= start_date;
    let before_end = end_date.is_empty() || d <= end_date;
    after_start && before_end
}

fn issue_belongs_to_user(
    issue: &IssueItem,
    user_id: Option<u64>,
    username: Option<&str>,
) -> bool {
    if user_id.is_none() && username.is_none() {
        return true;
    }
    let match_user = |uid: u64, uname: &str| {
        user_id.map(|id| id == uid).unwrap_or(false)
            || username
                .map(|u| u.eq_ignore_ascii_case(uname))
                .unwrap_or(false)
    };
    issue.assignees.iter().any(|u| match_user(u.id, &u.username))
        || issue
            .author
            .as_ref()
            .map(|u| match_user(u.id, &u.username))
            .unwrap_or(false)
}

fn mr_belongs_to_user(
    mr: &MergeRequestItem,
    user_id: Option<u64>,
    username: Option<&str>,
) -> bool {
    if user_id.is_none() && username.is_none() {
        return true;
    }
    let match_user = |uid: u64, uname: &str| {
        user_id.map(|id| id == uid).unwrap_or(false)
            || username
                .map(|u| u.eq_ignore_ascii_case(uname))
                .unwrap_or(false)
    };
    mr.author
        .as_ref()
        .map(|u| match_user(u.id, &u.username))
        .unwrap_or(false)
        || mr.assignees.iter().any(|u| match_user(u.id, &u.username))
        || mr.reviewers.iter().any(|u| match_user(u.id, &u.username))
}

fn infer_issue_status_tag(issue: &IssueItem) -> String {
    if issue.state == "closed" {
        return "已完成".to_string();
    }
    for label in &issue.labels {
        let lower = label.name.to_ascii_lowercase();
        if label.name == "已完成" || lower == "status::done" || lower == "done" {
            return "已完成".to_string();
        }
        if label.name == "验收中" || lower == "status::review" || lower == "review" {
            return "验收中".to_string();
        }
        if label.name == "进行中" || lower == "status::doing" || lower == "doing" {
            return "进行中".to_string();
        }
    }
    "排期中".to_string()
}

fn infer_mr_status_tag(mr: &MergeRequestItem) -> String {
    match mr.state.as_str() {
        "merged" => "已合并".to_string(),
        "closed" => "已关闭".to_string(),
        _ => mr
            .review_labels
            .first()
            .map(|l| l.name.clone())
            .unwrap_or_else(|| "评审中".to_string()),
    }
}

pub fn filter_weekly_materials(
    issues: &[IssueItem],
    mrs: &[MergeRequestItem],
    start_date: &str,
    end_date: &str,
    perspective: &str,
    user_id: Option<u64>,
    username: Option<&str>,
) -> Vec<WeeklyMaterialItem> {
    let is_personal = perspective != "manager";
    let mut items = Vec::new();

    for issue in issues {
        if is_personal && !issue_belongs_to_user(issue, user_id, username) {
            continue;
        }
        let touched = in_date_range(&issue.updated_at, start_date, end_date)
            || issue
                .closed_at
                .as_deref()
                .map(|c| in_date_range(c, start_date, end_date))
                .unwrap_or(false);
        let active_open_personal = is_personal && issue.state == "opened";
        if !touched && !active_open_personal {
            continue;
        }
        let status_tag = infer_issue_status_tag(issue);
        let time_spent_human = issue
            .time_stats
            .human_total_time_spent
            .clone()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                if issue.time_stats.total_time_spent > 0 {
                    Some(crate::time_tracker::format_duration_label(
                        issue.time_stats.total_time_spent,
                    ))
                } else {
                    None
                }
            });

        items.push(WeeklyMaterialItem {
            key: format!("issue:{}:{}", issue.project_id, issue.iid),
            kind: "issue".to_string(),
            project_id: issue.project_id.clone(),
            project_name: issue.project_name.clone(),
            iid: issue.iid,
            title: issue.title.clone(),
            status_tag,
            time_spent_human,
            updated_at: issue.updated_at.clone(),
            web_url: issue.web_url.clone(),
            selected: true,
        });
    }

    for mr in mrs {
        if is_personal && !mr_belongs_to_user(mr, user_id, username) {
            continue;
        }
        let touched = in_date_range(&mr.updated_at, start_date, end_date)
            || mr
                .merged_at
                .as_deref()
                .map(|m| in_date_range(m, start_date, end_date))
                .unwrap_or(false);
        if !touched {
            continue;
        }
        items.push(WeeklyMaterialItem {
            key: format!("mr:{}:{}", mr.project_id, mr.iid),
            kind: "mr".to_string(),
            project_id: mr.project_id.clone(),
            project_name: mr.project_name.clone(),
            iid: mr.iid,
            title: mr.title.clone(),
            status_tag: infer_mr_status_tag(mr),
            time_spent_human: None,
            updated_at: mr.updated_at.clone(),
            web_url: mr.web_url.clone(),
            selected: true,
        });
    }

    items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    items
}

pub fn compose_weekly_prompt(req: &WeeklyReportRequest, channel: AiChannel) -> String {
    let perspective_label = if req.perspective == "manager" {
        "项目进展汇报（管理者视角）"
    } else {
        "个人周报"
    };

    let selected: Vec<&WeeklyMaterialItem> = req.items.iter().filter(|i| i.selected).collect();
    let material_lines: Vec<String> = selected
        .iter()
        .map(|item| {
            let prefix = if item.kind == "mr" { "!" } else { "#" };
            let time_part = item
                .time_spent_human
                .as_deref()
                .map(|t| format!("，耗时 {t}"))
                .unwrap_or_default();
            format!(
                "- [{}][{}] {}{} {}（状态：{}{time_part}） {}",
                item.project_name,
                item.kind.to_uppercase(),
                prefix,
                item.iid,
                item.title,
                item.status_tag,
                item.web_url
            )
        })
        .collect();

    let materials_block = if material_lines.is_empty() {
        "（暂无勾选的 Issue/MR 素材，请仅结合补充说明整理）".to_string()
    } else {
        material_lines.join("\n")
    };

    let extra = if req.extra_notes.trim().is_empty() {
        "无".to_string()
    } else {
        req.extra_notes.trim().to_string()
    };

    let dingtalk_clause = if channel == AiChannel::T3Code && req.write_to_dingtalk {
        "\n\n### 钉钉 MCP 写入要求\n请先展示周报草稿供我确认，确认后通过钉钉 MCP 写入钉钉。"
    } else {
        ""
    };

    format!(
        "请根据以下真实研发素材，严格按给定模板生成一份结构清晰、言简意赅的中文{perspective_label}（统计区间：{} ~ {}）。\n\n\
        ### 周报模板\n{}\n\n\
        ### 已勾选研发素材\n{materials_block}\n\n\
        ### 额外补充事项（线下沟通/会议等）\n{extra}\n\n\
        ### 输出要求\n\
        - 保留项目归属与关键交付结果，合并同类细碎条目，不要虚构未提供的事项。\n\
        - 直接输出 Markdown 正文。{dingtalk_clause}",
        req.start_date, req.end_date, req.template_content
    )
}

pub fn render_offline_demo_weekly_markdown(req: &WeeklyReportRequest) -> String {
    let selected: Vec<&WeeklyMaterialItem> = req.items.iter().filter(|i| i.selected).collect();
    let mut done_lines = Vec::new();
    let mut progress_lines = Vec::new();
    let mut mr_lines = Vec::new();

    for item in &selected {
        let time_str = item
            .time_spent_human
            .as_deref()
            .map(|t| format!("（实际耗时 {t}）"))
            .unwrap_or_default();
        if item.kind == "mr" {
            mr_lines.push(format!(
                "- **[{}]** !{} {}（{}）",
                item.project_name, item.iid, item.title, item.status_tag
            ));
        } else if item.status_tag == "已完成" || item.status_tag == "验收中" {
            done_lines.push(format!(
                "- **[{}]** #{} {}（{}）{time_str}",
                item.project_name, item.iid, item.title, item.status_tag
            ));
        } else {
            progress_lines.push(format!(
                "- **[{}]** #{} {}（{}）{time_str}",
                item.project_name, item.iid, item.title, item.status_tag
            ));
        }
    }

    let done_block = if done_lines.is_empty() {
        "- 本周期暂无已完结条目".to_string()
    } else {
        done_lines.join("\n")
    };
    let progress_block = if progress_lines.is_empty() {
        "- 暂无进行中条目".to_string()
    } else {
        progress_lines.join("\n")
    };
    let mr_block = if mr_lines.is_empty() {
        "- 本周期暂无关联 MR".to_string()
    } else {
        mr_lines.join("\n")
    };

    let extra_block = if req.extra_notes.trim().is_empty() {
        String::new()
    } else {
        format!("\n\n## 其他沟通与协作\n- {}", req.extra_notes.trim())
    };

    format!(
        "# 周报（{} ~ {}）\n\n\
        ## 本周完成与验收\n{done_block}\n\n\
        ## 进行中与下周计划\n{progress_block}\n\n\
        ## 代码评审与 MR 进展\n{mr_block}{extra_block}",
        req.start_date, req.end_date
    )
}

fn build_chat_completions_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/chat/completions") {
        trimmed.to_string()
    } else if trimmed.ends_with("/v1") {
        format!("{trimmed}/chat/completions")
    } else {
        format!("{trimmed}/v1/chat/completions")
    }
}

pub async fn generate_weekly_report(
    client: &Client,
    settings: &AppSettings,
    generic_api_key: Option<&str>,
    req: &WeeklyReportRequest,
) -> Result<WeeklyReportResult> {
    let channel = AiChannel::parse(&req.channel)?;
    let prompt = compose_weekly_prompt(req, channel);

    match channel {
        AiChannel::T3Code => {
            if settings.demo_mode {
                let draft = render_offline_demo_weekly_markdown(req);
                let note = if req.write_to_dingtalk {
                    "\n\n> [Demo 模式] 真实环境下已将此草稿与钉钉 MCP 写入指令派发至 T3 Code 会话，确认后自动写入钉钉。"
                } else {
                    "\n\n> [Demo 模式] 真实环境下已通过 `t3 thread start` 创建 T3 Code 会话并生成草稿。"
                };
                return Ok(WeeklyReportResult {
                    channel: channel.as_str().to_string(),
                    content: format!("{draft}{note}"),
                    thread_id: Some("demo-weekly-thread-001".to_string()),
                    thread_link: Some("https://app.t3.codes/threads/demo/weekly-001".to_string()),
                });
            }

            let project_path = settings
                .ai
                .t3_weekly_project_path
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .or_else(|| {
                    settings
                        .projects
                        .iter()
                        .filter(|p| p.enabled)
                        .find_map(|p| {
                            p.local_repo_path
                                .as_deref()
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(str::to_string)
                        })
                })
                .or_else(|| dirs::home_dir().map(|p| p.to_string_lossy().to_string()))
                .ok_or_else(|| anyhow!("无法确定 T3 Code 周报会话工作目录"))?;

            let t3_bin = launchers::resolve_t3_bin(&settings.ai.t3_cli_path);
            let title = format!("周报 {}~{}", req.start_date, req.end_date);
            let started = launchers::start_t3_thread(
                &t3_bin,
                &launchers::T3StartParams {
                    repo_path: &project_path,
                    title: &title,
                    prompt: &prompt,
                    worktree_base: None,
                    new_branch: None,
                    provider: None,
                    model: None,
                    model_option: None,
                },
            )?;

            let dingtalk_hint = if req.write_to_dingtalk {
                "Agent 会先展示周报草稿供确认，确认后通过钉钉 MCP 写入钉钉。"
            } else {
                "请前往 T3 Code 查看实时生成的周报草稿。"
            };

            Ok(WeeklyReportResult {
                channel: channel.as_str().to_string(),
                content: format!(
                    "已在 T3 Code 中启动周报会话（Thread ID: `{}`）。\n{}\n\n---\n### 已发送给 T3 Code 的素材与指令\n{}",
                    started.thread_id, dingtalk_hint, prompt
                ),
                thread_id: Some(started.thread_id),
                thread_link: started.link,
            })
        }
        AiChannel::Generic => {
            let base_url = settings.ai.generic_base_url.trim();
            let cli_cmd = settings
                .ai
                .generic_cli_command
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());

            if settings.demo_mode && base_url.is_empty() && cli_cmd.is_none() {
                return Ok(WeeklyReportResult {
                    channel: channel.as_str().to_string(),
                    content: render_offline_demo_weekly_markdown(req),
                    thread_id: None,
                    thread_link: None,
                });
            }

            if !base_url.is_empty() {
                let model = settings.ai.generic_model.trim();
                if model.is_empty() {
                    bail!("请先在设置中填写通用 AI 模型名称 (genericModel)");
                }
                let url = build_chat_completions_url(base_url);
                let mut builder = client.post(&url).json(&serde_json::json!({
                    "model": model,
                    "messages": [
                        {
                            "role": "system",
                            "content": "你是一位精炼专业的研发工程师助手，负责基于真实 GitLab Issue 与 MR 数据整理中文周报。"
                        },
                        {
                            "role": "user",
                            "content": prompt
                        }
                    ],
                    "temperature": 0.3
                }));
                if let Some(key) = generic_api_key.map(str::trim).filter(|k| !k.is_empty()) {
                    builder = builder.header("Authorization", format!("Bearer {key}"));
                }

                let resp = builder
                    .send()
                    .await
                    .with_context(|| format!("调用通用 AI 接口失败: {url}"))?;
                let status = resp.status();
                if !status.is_success() {
                    let body = resp.text().await.unwrap_or_default();
                    bail!(
                        "通用 AI 接口返回 HTTP {}: {}",
                        status.as_u16(),
                        body.chars().take(240).collect::<String>()
                    );
                }
                let data: Value = resp.json().await.context("解析通用 AI 响应 JSON 失败")?;
                let content = data
                    .pointer("/choices/0/message/content")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow!("通用 AI 响应缺少 choices[0].message.content"))?
                    .trim()
                    .to_string();

                return Ok(WeeklyReportResult {
                    channel: channel.as_str().to_string(),
                    content,
                    thread_id: None,
                    thread_link: None,
                });
            }

            if let Some(cmd_template) = cli_cmd {
                let prompt_dir = collie_home_dir()?.join("prompts");
                fs::create_dir_all(&prompt_dir)?;
                let prompt_path = prompt_dir.join(format!("weekly-{}.md", uuid::Uuid::new_v4()));
                fs::write(&prompt_path, &prompt)?;
                let cmd = cmd_template
                    .replace("{prompt_file}", &prompt_path.to_string_lossy())
                    .replace("{prompt_text}", &prompt);
                let output = Command::new("sh")
                    .args(["-c", &cmd])
                    .output()
                    .with_context(|| format!("执行通用 CLI 命令失败: {cmd}"))?;
                if !output.status.success() {
                    let stderr = String::from_utf8_lossy(&output.stderr);
                    bail!("通用 CLI 执行失败: {}", stderr.trim());
                }
                let content = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(WeeklyReportResult {
                    channel: channel.as_str().to_string(),
                    content,
                    thread_id: None,
                    thread_link: None,
                });
            }

            bail!("请先在设置中配置通用 AI 的 Base URL / Model（或切换至 T3 Code 通道）")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_openai_compatible_url_for_all_base_formats() {
        assert_eq!(
            build_chat_completions_url("https://api.openai.com"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            build_chat_completions_url("https://api.openai.com/v1/"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            build_chat_completions_url("http://localhost:11434/v1/chat/completions"),
            "http://localhost:11434/v1/chat/completions"
        );
    }

    #[test]
    fn t3_prompt_includes_dingtalk_confirmation_clause_only_when_requested() {
        let req = WeeklyReportRequest {
            start_date: "2026-12-21".to_string(),
            end_date: "2026-12-27".to_string(),
            perspective: "personal".to_string(),
            channel: "t3code".to_string(),
            template_content: "## 本周完成".to_string(),
            items: vec![],
            extra_notes: "周三需求评审".to_string(),
            write_to_dingtalk: true,
        };
        let p_t3 = compose_weekly_prompt(&req, AiChannel::T3Code);
        assert!(p_t3.contains("钉钉 MCP"));
        let p_generic = compose_weekly_prompt(&req, AiChannel::Generic);
        assert!(!p_generic.contains("钉钉 MCP"));
    }
}
