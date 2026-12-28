use crate::models::{
    AiConnectionTestResult, AppSettings, BoardInfo, IssueItem, MergeRequestItem,
    WeeklyMaterialItem, WeeklyReportRequest, WeeklyReportResult,
};
use crate::secrets::collie_home_dir;
use anyhow::{anyhow, bail, Context, Result};
use chrono::{DateTime, Local};
use reqwest::{Client, Url};
use serde_json::Value;
use std::collections::BTreeSet;
use std::fs;
use std::process::Command;
use std::time::Instant;

fn local_date_string(ts: &str) -> String {
    if let Ok(dt) = DateTime::parse_from_rfc3339(ts) {
        return dt.with_timezone(&Local).format("%Y-%m-%d").to_string();
    }
    if ts.len() >= 10 {
        ts[..10].to_string()
    } else {
        ts.to_string()
    }
}

fn in_date_range(ts: &str, start_date: &str, end_date: &str) -> bool {
    let d = local_date_string(ts);
    if d.len() < 10 {
        return false;
    }
    let after_start = start_date.is_empty() || d.as_str() >= start_date;
    let before_end = end_date.is_empty() || d.as_str() <= end_date;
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

fn infer_issue_status_tag(issue: &IssueItem, board: Option<&BoardInfo>) -> String {
    if issue.state == "closed" {
        return "已完成".to_string();
    }

    if let Some(board) = board {
        let mut lists = board.lists.clone();
        lists.sort_by_key(|l| l.position);
        for list in &lists {
            if list.list_type == "label" {
                if let Some(lbl_name) = list.label_name.as_deref() {
                    if issue
                        .labels
                        .iter()
                        .any(|l| l.name.eq_ignore_ascii_case(lbl_name))
                    {
                        return list.title.clone();
                    }
                }
            }
        }
    }

    for label in &issue.labels {
        let lower = label.name.to_ascii_lowercase();
        if label.name == "已完成"
            || label.name == "已验收"
            || lower == "status::done"
            || lower == "done"
            || lower == "ready_to_release"
            || lower == "rc-ready"
        {
            return label.name.clone();
        }
        if label.name == "验收中"
            || lower == "status::review"
            || lower == "review"
            || lower == "dev-ready"
        {
            return label.name.clone();
        }
        if label.name == "进行中"
            || lower == "status::doing"
            || lower == "doing"
            || lower == "in progress"
        {
            return label.name.clone();
        }
    }
    "待处理".to_string()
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
    board: Option<&BoardInfo>,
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
        let status_tag = infer_issue_status_tag(issue, board);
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

pub fn compose_weekly_prompt(req: &WeeklyReportRequest) -> String {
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

    format!(
        "请根据以下真实研发素材，严格按给定模板生成一份结构清晰、言简意赅的中文{perspective_label}（统计区间：{} ~ {}）。\n\n\
        ### 周报模板\n{}\n\n\
        ### 已勾选研发素材\n{materials_block}\n\n\
        ### 额外补充事项（线下沟通/会议等）\n{extra}\n\n\
        ### 输出要求\n\
        - 保留项目归属与关键交付结果，合并同类细碎条目，不要虚构未提供的事项。\n\
        - 直接输出 Markdown 正文，不要使用 ```markdown 代码块包裹。",
        req.start_date, req.end_date, req.template_content
    )
}

fn is_done_status_tag(tag: &str) -> bool {
    let lower = tag.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "已完成"
            | "已验收"
            | "验收中"
            | "done"
            | "completed"
            | "rc-ready"
            | "ready_to_release"
            | "status::done"
            | "status::review"
    )
}

pub fn render_local_weekly_markdown(req: &WeeklyReportRequest) -> String {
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
        } else if is_done_status_tag(&item.status_tag) {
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

    let heading = if req.perspective == "manager" {
        "项目进展周报"
    } else {
        "个人周报"
    };

    format!(
        "# {heading}（{} ~ {}）\n\n\
        ## 本周完成与验收\n{done_block}\n\n\
        ## 进行中与下周计划\n{progress_block}\n\n\
        ## 代码评审与 MR 进展\n{mr_block}{extra_block}",
        req.start_date, req.end_date
    )
}

pub fn normalize_openai_base_url(base_url: &str) -> Result<String> {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        bail!("请先填写 AI 接口 Base URL");
    }
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        bail!("Base URL 必须以 http:// 或 https:// 开头");
    }

    let stripped = trimmed
        .strip_suffix("/chat/completions")
        .or_else(|| trimmed.strip_suffix("/models"))
        .unwrap_or(trimmed)
        .trim_end_matches('/');

    let parsed = Url::parse(stripped).with_context(|| format!("无效的 Base URL: {base_url}"))?;
    let path = parsed.path().trim_end_matches('/');
    if path.is_empty() {
        Ok(format!("{stripped}/v1"))
    } else {
        Ok(stripped.to_string())
    }
}

pub fn build_models_url(base_url: &str) -> Result<String> {
    let normalized = normalize_openai_base_url(base_url)?;
    Ok(format!("{normalized}/models"))
}

pub fn build_chat_completions_url(base_url: &str) -> Result<String> {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/chat/completions") {
        if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
            bail!("Base URL 必须以 http:// 或 https:// 开头");
        }
        return Ok(trimmed.to_string());
    }
    let normalized = normalize_openai_base_url(base_url)?;
    Ok(format!("{normalized}/chat/completions"))
}

pub fn parse_models_response(data: &Value) -> Result<Vec<String>> {
    if let Some(err_msg) = extract_api_error_message(data) {
        bail!("AI 接口返回错误: {err_msg}");
    }

    let raw_list = data
        .get("data")
        .and_then(Value::as_array)
        .or_else(|| data.get("models").and_then(Value::as_array))
        .or_else(|| data.as_array())
        .ok_or_else(|| anyhow!("无法解析模型列表响应（缺少 data 或 models 数组）"))?;

    let mut set = BTreeSet::new();
    for item in raw_list {
        let id = item
            .as_str()
            .or_else(|| item.get("id").and_then(Value::as_str))
            .or_else(|| item.get("name").and_then(Value::as_str))
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if let Some(model_id) = id {
            set.insert(model_id.to_string());
        }
    }

    Ok(set.into_iter().collect())
}

fn extract_api_error_message(data: &Value) -> Option<String> {
    let err = data.get("error")?;
    if err.is_null() {
        return None;
    }
    if let Some(s) = err.as_str() {
        let clean = s.trim();
        return if clean.is_empty() {
            None
        } else {
            Some(clean.to_string())
        };
    }
    if let Some(msg) = err.get("message").and_then(Value::as_str) {
        let clean = msg.trim();
        if !clean.is_empty() {
            return Some(clean.to_string());
        }
    }
    Some(err.to_string())
}

fn extract_assistant_content(data: &Value) -> Result<String> {
    if let Some(err_msg) = extract_api_error_message(data) {
        bail!("AI 接口返回错误: {err_msg}");
    }

    let content_val = data
        .pointer("/choices/0/message/content")
        .ok_or_else(|| anyhow!("AI 响应缺少 choices[0].message.content"))?;

    let raw = if let Some(text) = content_val.as_str() {
        text.to_string()
    } else if let Some(parts) = content_val.as_array() {
        let mut buf = Vec::new();
        for part in parts {
            if let Some(t) = part.as_str() {
                buf.push(t.to_string());
            } else if let Some(t) = part.get("text").and_then(Value::as_str) {
                buf.push(t.to_string());
            }
        }
        buf.join("\n")
    } else {
        bail!("AI 响应的 content 格式不受支持");
    };

    let cleaned = strip_markdown_code_fence(raw.trim());
    if cleaned.is_empty() {
        bail!("AI 返回了空内容");
    }
    Ok(cleaned)
}

fn strip_markdown_code_fence(text: &str) -> String {
    let trimmed = text.trim();
    if let Some(rest) = trimmed.strip_prefix("```") {
        if let Some(nl_idx) = rest.find('\n') {
            let lang = rest[..nl_idx].trim().to_ascii_lowercase();
            if lang.is_empty() || lang == "markdown" || lang == "md" {
                let body = &rest[nl_idx + 1..];
                if let Some(inner) = body.strip_suffix("```") {
                    return inner.trim().to_string();
                }
            }
        }
    }
    trimmed.to_string()
}

fn format_http_error(status: reqwest::StatusCode, body: &str) -> String {
    let snippet: String = body.trim().chars().take(240).collect();
    let hint = match status.as_u16() {
        401 | 403 => "（鉴权失败，请检查 API Key）",
        404 => "（接口路径不存在，请检查 Base URL）",
        429 => "（请求过于频繁或额度不足）",
        _ => "",
    };
    if snippet.is_empty() {
        format!("AI 接口返回 HTTP {}{hint}", status.as_u16())
    } else {
        format!("AI 接口返回 HTTP {}{hint}: {snippet}", status.as_u16())
    }
}

pub async fn fetch_ai_models(
    client: &Client,
    base_url: &str,
    api_key: Option<&str>,
) -> Result<Vec<String>> {
    let url = build_models_url(base_url)?;
    let mut builder = client.get(&url);
    if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
        builder = builder.header("Authorization", format!("Bearer {key}"));
    }

    let resp = builder
        .send()
        .await
        .with_context(|| format!("拉取模型列表失败: {url}"))?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        bail!("{}", format_http_error(status, &body));
    }

    let data: Value = resp.json().await.context("解析模型列表 JSON 失败")?;
    let models = parse_models_response(&data)?;
    if models.is_empty() {
        bail!("接口连接正常，但未返回任何可用模型");
    }
    Ok(models)
}

async fn send_chat_completion(
    client: &Client,
    url: &str,
    api_key: Option<&str>,
    payload: Value,
) -> Result<Value> {
    let mut builder = client.post(url).json(&payload);
    if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
        builder = builder.header("Authorization", format!("Bearer {key}"));
    }

    let resp = builder
        .send()
        .await
        .with_context(|| format!("调用 AI 接口失败: {url}"))?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        bail!("{}", format_http_error(status, &body));
    }

    resp.json().await.context("解析 AI 响应 JSON 失败")
}

pub async fn test_ai_connection(
    client: &Client,
    base_url: &str,
    api_key: Option<&str>,
    model: Option<&str>,
) -> Result<AiConnectionTestResult> {
    let started = Instant::now();
    let trimmed_model = model
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(str::to_string);

    let models_result = fetch_ai_models(client, base_url, api_key).await;

    if let Some(selected_model) = trimmed_model {
        let chat_url = build_chat_completions_url(base_url)?;
        let minimal_payload = serde_json::json!({
            "model": selected_model,
            "messages": [
                {
                    "role": "user",
                    "content": "Reply OK"
                }
            ],
            "max_tokens": 16
        });

        let data = match send_chat_completion(client, &chat_url, api_key, minimal_payload).await {
            Ok(v) => v,
            Err(first_err) => {
                let err_text = format!("{first_err:#}").to_ascii_lowercase();
                if err_text.contains("max_tokens") || err_text.contains("unsupported") {
                    let fallback_payload = serde_json::json!({
                        "model": selected_model,
                        "messages": [
                            {
                                "role": "user",
                                "content": "Reply OK"
                            }
                        ]
                    });
                    send_chat_completion(client, &chat_url, api_key, fallback_payload).await?
                } else {
                    return Err(first_err);
                }
            }
        };

        let _ = extract_assistant_content(&data)?;
        let latency_ms = started.elapsed().as_millis() as u64;
        let models = models_result.unwrap_or_default();
        let message = if models.is_empty() {
            format!("连接成功，模型「{selected_model}」响应正常（{latency_ms} ms）")
        } else {
            format!(
                "连接成功，模型「{selected_model}」响应正常，共发现 {} 个模型（{latency_ms} ms）",
                models.len()
            )
        };

        return Ok(AiConnectionTestResult {
            ok: true,
            latency_ms,
            models,
            tested_model: Some(selected_model),
            message,
        });
    }

    let models = models_result?;
    let latency_ms = started.elapsed().as_millis() as u64;
    Ok(AiConnectionTestResult {
        ok: true,
        latency_ms,
        message: format!(
            "连接成功，已拉取 {} 个可用模型（{latency_ms} ms）",
            models.len()
        ),
        models,
        tested_model: None,
    })
}

pub async fn generate_weekly_report(
    client: &Client,
    settings: &AppSettings,
    generic_api_key: Option<&str>,
    req: &WeeklyReportRequest,
) -> Result<WeeklyReportResult> {
    let prompt = compose_weekly_prompt(req);
    let base_url = settings.ai.generic_base_url.trim();
    let cli_cmd = settings
        .ai
        .generic_cli_command
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if !base_url.is_empty() {
        let model = settings.ai.generic_model.trim();
        if model.is_empty() {
            bail!("请先在「设置 → AI 与周报」中拉取并选择模型");
        }
        let url = build_chat_completions_url(base_url)?;
        let messages = serde_json::json!([
            {
                "role": "system",
                "content": "你是一位精炼专业的研发工程师助手，负责基于真实 GitLab Issue 与 MR 数据整理中文周报。"
            },
            {
                "role": "user",
                "content": prompt
            }
        ]);

        let payload = serde_json::json!({
            "model": model,
            "messages": messages,
            "temperature": 0.3
        });

        let data = match send_chat_completion(client, &url, generic_api_key, payload).await {
            Ok(v) => v,
            Err(first_err) => {
                let err_text = format!("{first_err:#}").to_ascii_lowercase();
                if err_text.contains("temperature") {
                    let fallback_payload = serde_json::json!({
                        "model": model,
                        "messages": messages
                    });
                    send_chat_completion(client, &url, generic_api_key, fallback_payload).await?
                } else {
                    return Err(first_err);
                }
            }
        };

        let content = extract_assistant_content(&data)?;
        return Ok(WeeklyReportResult {
            mode: "ai".to_string(),
            content,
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
            .with_context(|| format!("执行自定义 CLI 命令失败: {cmd}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            bail!("CLI 执行失败: {}", stderr.trim());
        }
        let content = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Ok(WeeklyReportResult {
            mode: "ai".to_string(),
            content,
        });
    }

    Ok(WeeklyReportResult {
        mode: "local".to_string(),
        content: render_local_weekly_markdown(req),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{BoardList, LabelInfo, TimeStats};

    #[test]
    fn builds_openai_compatible_urls_for_all_provider_formats() {
        assert_eq!(
            build_chat_completions_url("https://api.openai.com").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            build_models_url("https://api.openai.com").unwrap(),
            "https://api.openai.com/v1/models"
        );
        assert_eq!(
            build_chat_completions_url("https://api.openai.com/v1/").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            build_models_url("https://api.openai.com/v1/").unwrap(),
            "https://api.openai.com/v1/models"
        );
        assert_eq!(
            build_chat_completions_url("https://open.bigmodel.cn/api/paas/v4").unwrap(),
            "https://open.bigmodel.cn/api/paas/v4/chat/completions"
        );
        assert_eq!(
            build_models_url("https://open.bigmodel.cn/api/paas/v4").unwrap(),
            "https://open.bigmodel.cn/api/paas/v4/models"
        );
        assert_eq!(
            build_models_url("https://dashscope.aliyuncs.com/compatible-mode/v1").unwrap(),
            "https://dashscope.aliyuncs.com/compatible-mode/v1/models"
        );
        assert_eq!(
            build_models_url("http://localhost:11434/v1/chat/completions").unwrap(),
            "http://localhost:11434/v1/models"
        );
        assert_eq!(
            build_chat_completions_url("http://localhost:11434/v1/chat/completions").unwrap(),
            "http://localhost:11434/v1/chat/completions"
        );
    }

    #[test]
    fn parses_models_from_openai_and_ollama_payloads() {
        let openai = serde_json::json!({
            "object": "list",
            "data": [
                { "id": "gpt-4.1-mini" },
                { "id": "deepseek-chat" },
                { "id": "gpt-4.1-mini" }
            ]
        });
        assert_eq!(
            parse_models_response(&openai).unwrap(),
            vec!["deepseek-chat".to_string(), "gpt-4.1-mini".to_string()]
        );

        let ollama = serde_json::json!({
            "models": [
                { "name": "qwen2.5:14b" },
                { "id": "llama3.2" }
            ]
        });
        assert_eq!(
            parse_models_response(&ollama).unwrap(),
            vec!["llama3.2".to_string(), "qwen2.5:14b".to_string()]
        );
    }

    #[test]
    fn strips_outer_markdown_fence_and_extracts_array_content() {
        let wrapped = serde_json::json!({
            "choices": [{
                "message": {
                    "content": "```markdown\n## 本周完成\n- 优化缓存\n```"
                }
            }]
        });
        assert_eq!(
            extract_assistant_content(&wrapped).unwrap(),
            "## 本周完成\n- 优化缓存"
        );

        let parts = serde_json::json!({
            "choices": [{
                "message": {
                    "content": [
                        { "type": "text", "text": "## 标题" },
                        { "type": "text", "text": "- 内容" }
                    ]
                }
            }]
        });
        assert_eq!(extract_assistant_content(&parts).unwrap(), "## 标题\n- 内容");
    }

    #[test]
    fn infers_real_board_column_status_for_weekly_materials() {
        let board = BoardInfo {
            id: 1,
            name: "Dev".to_string(),
            hide_backlog_list: false,
            hide_closed_list: false,
            lists: vec![
                BoardList {
                    id: "l1".to_string(),
                    list_type: "label".to_string(),
                    position: 1,
                    title: "Doing".to_string(),
                    color: None,
                    label_name: Some("Doing".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "l2".to_string(),
                    list_type: "label".to_string(),
                    position: 2,
                    title: "rc-ready".to_string(),
                    color: None,
                    label_name: Some("rc-ready".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
            ],
        };
        let issue = IssueItem {
            id: 1,
            iid: 5,
            project_id: "p1".to_string(),
            remote_project_id: 146,
            project_name: "BidMind".to_string(),
            title: "标书解析".to_string(),
            description: String::new(),
            state: "opened".to_string(),
            labels: vec![LabelInfo {
                name: "rc-ready".to_string(),
                color: "#22c55e".to_string(),
                text_color: None,
            }],
            assignees: vec![],
            author: None,
            milestone: None,
            time_stats: TimeStats::default(),
            user_notes_count: 0,
            merge_requests_count: 0,
            web_url: String::new(),
            created_at: "2026-12-20T08:00:00Z".to_string(),
            updated_at: "2026-12-25T08:00:00Z".to_string(),
            closed_at: None,
            has_mention_for_me: false,
            todo_id: None,
        };
        assert_eq!(infer_issue_status_tag(&issue, Some(&board)), "rc-ready");
    }

    #[test]
    fn composes_clean_weekly_prompt_and_local_markdown_fallback() {
        let req = WeeklyReportRequest {
            start_date: "2026-12-21".to_string(),
            end_date: "2026-12-27".to_string(),
            perspective: "personal".to_string(),
            template_content: "## 本周完成".to_string(),
            items: vec![WeeklyMaterialItem {
                key: "issue:p1:12".to_string(),
                kind: "issue".to_string(),
                project_id: "p1".to_string(),
                project_name: "BidMind".to_string(),
                iid: 12,
                title: "优化检索缓存".to_string(),
                status_tag: "rc-ready".to_string(),
                time_spent_human: Some("2h".to_string()),
                updated_at: "2026-12-26T08:00:00Z".to_string(),
                web_url: "http://10.52.3.188/g/bidmind/-/issues/12".to_string(),
                selected: true,
            }],
            extra_notes: "周三需求评审".to_string(),
        };
        let prompt = compose_weekly_prompt(&req);
        assert!(prompt.contains("优化检索缓存"));
        assert!(prompt.contains("周三需求评审"));

        let local = render_local_weekly_markdown(&req);
        assert!(local.contains("个人周报"));
        assert!(local.contains("#12 优化检索缓存"));
        assert!(local.contains("周三需求评审"));
    }
}
