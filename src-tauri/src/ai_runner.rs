use crate::models::{
    AiConnectionTestResult, AppSettings, BoardInfo, IssueItem, MergeRequestItem,
    WeeklyMaterialItem, WeeklyReportRequest, WeeklyReportResult,
};
use crate::secrets::collie_home_dir;
use anyhow::{anyhow, bail, Context, Result};
use chrono::{DateTime, Local};
use reqwest::{Client, Url};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;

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

pub const WEEKLY_CLOSED_STATUS_KEY: &str = "__closed__";

fn is_issue_completed_on_board(
    issue: &IssueItem,
    board: Option<&BoardInfo>,
    done_labels: &[String],
) -> bool {
    if issue.state == "closed" {
        return true;
    }

    let normalized_done: Vec<String> = done_labels
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    if let Some(board) = board {
        let mut label_lists: Vec<&crate::models::BoardList> = board
            .lists
            .iter()
            .filter(|l| l.list_type == "label" && l.label_name.is_some())
            .collect();
        label_lists.sort_by_key(|l| l.position);

        if !normalized_done.is_empty() {
            if let Some(threshold_idx) = label_lists.iter().position(|l| {
                let lname = l
                    .label_name
                    .as_deref()
                    .unwrap_or("")
                    .trim()
                    .to_ascii_lowercase();
                let title = l.title.trim().to_ascii_lowercase();
                normalized_done.iter().any(|d| d == &lname || d == &title)
            }) {
                for list in &label_lists[threshold_idx..] {
                    if let Some(lbl_name) = list.label_name.as_deref() {
                        if issue
                            .labels
                            .iter()
                            .any(|il| il.name.eq_ignore_ascii_case(lbl_name))
                        {
                            return true;
                        }
                    }
                }
                return false;
            }
        }
    }

    if !normalized_done.is_empty() {
        return issue.labels.iter().any(|il| {
            let name = il.name.trim().to_ascii_lowercase();
            normalized_done.iter().any(|d| d == &name)
        });
    }

    issue
        .labels
        .iter()
        .any(|l| is_done_status_tag(&l.name))
}

fn issue_matches_status_filter(issue: &IssueItem, allowed_statuses: &[String]) -> bool {
    if allowed_statuses.is_empty() {
        return false;
    }
    if issue.state == "closed" {
        return allowed_statuses.iter().any(|s| {
            let clean = s.trim();
            clean.eq_ignore_ascii_case(WEEKLY_CLOSED_STATUS_KEY)
                || clean.eq_ignore_ascii_case("closed")
        });
    }
    allowed_statuses.iter().any(|s| {
        let clean = s.trim();
        if clean.is_empty()
            || clean.eq_ignore_ascii_case(WEEKLY_CLOSED_STATUS_KEY)
            || clean.eq_ignore_ascii_case("closed")
        {
            return false;
        }
        issue
            .labels
            .iter()
            .any(|l| l.name.trim().eq_ignore_ascii_case(clean))
    })
}

#[allow(clippy::too_many_arguments)]
pub fn filter_weekly_materials(
    issues: &[IssueItem],
    mrs: &[MergeRequestItem],
    start_date: &str,
    end_date: &str,
    perspective: &str,
    user_id: Option<u64>,
    username: Option<&str>,
    board: Option<&BoardInfo>,
    done_labels: &[String],
    allowed_statuses: Option<&[String]>,
) -> Vec<WeeklyMaterialItem> {
    let is_personal = perspective != "manager";
    let mut items = Vec::new();

    for issue in issues {
        if is_personal && !issue_belongs_to_user(issue, user_id, username) {
            continue;
        }
        if let Some(allowed) = allowed_statuses {
            if !issue_matches_status_filter(issue, allowed) {
                continue;
            }
        }
        let is_completed = is_issue_completed_on_board(issue, board, done_labels);
        let touched = in_date_range(&issue.updated_at, start_date, end_date)
            || issue
                .closed_at
                .as_deref()
                .map(|c| in_date_range(c, start_date, end_date))
                .unwrap_or(false);
        let active_open_personal = is_personal && issue.state == "opened" && !is_completed;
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
            is_completed,
            time_spent_human,
            time_spent_seconds: issue.time_stats.total_time_spent,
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
            is_completed: mr.state == "merged" || mr.state == "closed",
            time_spent_human: None,
            time_spent_seconds: 0,
            updated_at: mr.updated_at.clone(),
            web_url: mr.web_url.clone(),
            selected: true,
        });
    }

    items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    items
}

fn format_person_days(total_seconds: i64) -> Option<String> {
    if total_seconds <= 0 {
        return None;
    }
    // 1人日 = 8小时 = 28800秒，按 0.5 人日步进四舍五入
    let half_days = ((total_seconds as f64) / 14400.0).round().max(1.0);
    let days = half_days / 2.0;
    if (days - days.round()).abs() < f64::EPSILON {
        Some(format!("{}人日", days.round() as i64))
    } else {
        Some(format!("{days:.1}人日"))
    }
}

fn summarize_project_efforts(selected: &[&WeeklyMaterialItem]) -> String {
    let mut per_project_secs: BTreeMap<&str, i64> = BTreeMap::new();
    for item in selected {
        let secs = if item.time_spent_seconds > 0 {
            item.time_spent_seconds
        } else if let Some(h) = item.time_spent_human.as_deref() {
            crate::time_tracker::parse_duration_to_seconds(h).unwrap_or(0)
        } else {
            0
        };
        *per_project_secs.entry(item.project_name.as_str()).or_insert(0) += secs;
    }

    let lines: Vec<String> = per_project_secs
        .into_iter()
        .map(|(proj, secs)| {
            if let Some(pd) = format_person_days(secs) {
                let hours = (secs as f64) / 3600.0;
                format!("- {proj}：已记录工时 {hours:.1}h（约 {pd}）")
            } else {
                format!("- {proj}：暂未记录具体工时（请结合工作量合理标注人日）")
            }
        })
        .collect();

    if lines.is_empty() {
        "无".to_string()
    } else {
        lines.join("\n")
    }
}

pub fn compose_weekly_prompt(req: &WeeklyReportRequest) -> String {
    let is_manager = req.perspective == "manager";
    let perspective_label = if is_manager {
        "项目进展汇报（管理者视角）"
    } else {
        "个人周报"
    };

    let selected: Vec<&WeeklyMaterialItem> = req.items.iter().filter(|i| i.selected).collect();
    let effort_summary = summarize_project_efforts(&selected);
    let material_lines: Vec<String> = selected
        .iter()
        .map(|item| {
            let prefix = if item.kind == "mr" { "!" } else { "#" };
            let stage = if item.is_completed || is_done_status_tag(&item.status_tag) {
                "归属：本周完成"
            } else {
                "归属：进行中"
            };
            let time_part = item
                .time_spent_human
                .as_deref()
                .map(|t| format!("，耗时 {t}"))
                .unwrap_or_default();
            format!(
                "- [{}][{}] {}{} {}（状态：{}，{}{time_part}） {}",
                item.project_name,
                item.kind.to_uppercase(),
                prefix,
                item.iid,
                item.title,
                item.status_tag,
                stage,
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

    let format_rules = if is_manager {
        "- 保留项目归属与关键交付结果，合并同类细碎条目，不要虚构未提供的事项。\n\
         - 直接输出 Markdown 正文，不要使用 ```markdown 代码块包裹，也不要调用任何工具或读写文件。"
    } else {
        "- 「本周完成」部分必须严格采用如下层级与编号格式（其余「进行中」「下周计划」章节保持模板结构不变）：\n\
         项目名称【X人日】\n\
         1、功能模块/工作主题（由同类 Issue 归纳提炼）\n\
         1）精炼后的具体完成事项（#Issue号）\n\
         2）精炼后的具体完成事项（#Issue号）\n\
         2、另一个功能模块/工作主题\n\
         1）精炼后的具体完成事项（#Issue号）\n\n\
         其他：\n\
         （将上方「额外补充事项」逐条填写在此处；若额外补充事项为“无”，则省略“其他：”小节）\n\
         - 项目标题中的【X人日】参考下方工时统计（1人日=8小时），无工时记录时可结合条目体量合理标注。\n\
         - 严格基于给定素材归纳，不得虚构未提供的事项；同一项目下同类事项归入同一“1、/2、”主题。\n\
         - 直接输出正文，不要使用 ```markdown 代码块包裹，也不要调用任何工具或读写文件。"
    };

    format!(
        "请根据以下真实研发素材，严格按给定模板生成一份结构清晰、言简意赅的中文{perspective_label}（统计区间：{} ~ {}）。\n\n\
        ### 周报模板\n{}\n\n\
        ### 按项目工时汇总（参考，1人日=8小时）\n{effort_summary}\n\n\
        ### 已勾选研发素材\n{materials_block}\n\n\
        ### 额外补充事项（线下沟通/会议/签报等）\n{extra}\n\n\
        ### 输出要求\n{format_rules}",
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

    if req.perspective != "manager" {
        let mut done_by_project: BTreeMap<&str, Vec<&WeeklyMaterialItem>> = BTreeMap::new();
        let mut progress_lines = Vec::new();

        for item in &selected {
            let prefix = if item.kind == "mr" { "!" } else { "#" };
            if item.kind == "mr" || item.is_completed || is_done_status_tag(&item.status_tag) {
                done_by_project
                    .entry(item.project_name.as_str())
                    .or_default()
                    .push(item);
            } else {
                let time_str = item
                    .time_spent_human
                    .as_deref()
                    .map(|t| format!("（已耗时 {t}）"))
                    .unwrap_or_default();
                progress_lines.push(format!(
                    "- [{}] {}{} {}（{}）{time_str}",
                    item.project_name, prefix, item.iid, item.title, item.status_tag
                ));
            }
        }

        let mut done_sections = Vec::new();
        for (proj, items) in done_by_project {
            let total_secs: i64 = items
                .iter()
                .map(|i| {
                    if i.time_spent_seconds > 0 {
                        i.time_spent_seconds
                    } else if let Some(h) = i.time_spent_human.as_deref() {
                        crate::time_tracker::parse_duration_to_seconds(h).unwrap_or(0)
                    } else {
                        0
                    }
                })
                .sum();
            let effort_badge = format_person_days(total_secs)
                .map(|pd| format!("【{pd}】"))
                .unwrap_or_default();
            let mut lines = vec![format!("{proj}{effort_badge}"), "1、功能迭代与优化".to_string()];
            for (idx, item) in items.iter().enumerate() {
                let prefix = if item.kind == "mr" { "!" } else { "#" };
                lines.push(format!(
                    "{}）{}（{}{}）",
                    idx + 1,
                    item.title,
                    prefix,
                    item.iid
                ));
            }
            done_sections.push(lines.join("\n"));
        }

        if !req.extra_notes.trim().is_empty() {
            let extra_lines: Vec<&str> = req
                .extra_notes
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .collect();
            if !extra_lines.is_empty() {
                done_sections.push(format!("其他：\n{}", extra_lines.join("\n")));
            }
        }

        let done_block = if done_sections.is_empty() {
            "本周期暂无已完结条目".to_string()
        } else {
            done_sections.join("\n\n")
        };

        let progress_block = if progress_lines.is_empty() {
            "- 暂无进行中条目".to_string()
        } else {
            progress_lines.join("\n")
        };

        return format!(
            "## 本周完成\n{done_block}\n\n\
            ## 进行中\n{progress_block}\n\n\
            ## 下周计划\n- 继续推进当前进行中事项"
        );
    }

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
        } else if item.is_completed || is_done_status_tag(&item.status_tag) {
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
        "# 项目进展周报（{} ~ {}）\n\n\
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
            .or_else(|| item.get("slug").and_then(Value::as_str))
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

// ---------------------------------------------------------------------------
// Local Codex CLI integration (discovery, connection test, report generation)
// ---------------------------------------------------------------------------

fn codex_home_dir() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("CODEX_HOME") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }
    dirs::home_dir().map(|h| h.join(".codex"))
}

fn augmented_path_env() -> String {
    let mut entries: Vec<String> = vec![
        "/opt/homebrew/bin".to_string(),
        "/usr/local/bin".to_string(),
        "/usr/bin".to_string(),
        "/bin".to_string(),
    ];
    if let Some(home) = dirs::home_dir() {
        for rel in [".local/bin", ".volta/bin", ".npm-global/bin", ".cargo/bin"] {
            entries.push(home.join(rel).to_string_lossy().to_string());
        }
    }
    if let Ok(existing) = std::env::var("PATH") {
        for part in existing.split(':').filter(|s| !s.trim().is_empty()) {
            if !entries.iter().any(|e| e == part) {
                entries.push(part.to_string());
            }
        }
    }
    entries.join(":")
}

pub fn find_codex_binary() -> Result<PathBuf> {
    let mut candidates: Vec<PathBuf> = vec![
        PathBuf::from("/opt/homebrew/bin/codex"),
        PathBuf::from("/usr/local/bin/codex"),
    ];
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".local/bin/codex"));
        candidates.push(home.join(".npm-global/bin/codex"));
        candidates.push(home.join(".volta/bin/codex"));
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in path_var.split(':').filter(|s| !s.trim().is_empty()) {
            candidates.push(PathBuf::from(dir).join("codex"));
        }
    }
    for path in candidates {
        if path.is_file() {
            return Ok(path);
        }
    }
    bail!("未在本机找到 codex CLI（已检查 PATH 与 /opt/homebrew/bin/codex）")
}

#[derive(Debug, Default)]
struct ParsedCodexConfig {
    default_model: Option<String>,
    model_catalog_json: Option<String>,
}

fn parse_top_level_codex_config(toml_text: &str) -> ParsedCodexConfig {
    let mut parsed = ParsedCodexConfig::default();
    for raw_line in toml_text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        // Stop reading top-level keys once the first [table] section begins.
        if line.starts_with('[') {
            break;
        }
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        let key = k.trim();
        let val = v
            .split('#')
            .next()
            .unwrap_or("")
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .trim();
        if val.is_empty() {
            continue;
        }
        match key {
            "model" => parsed.default_model = Some(val.to_string()),
            "model_catalog_json" => parsed.model_catalog_json = Some(val.to_string()),
            _ => {}
        }
    }
    parsed
}

fn parse_codex_catalog_file(path: &Path) -> Vec<String> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    let arr = val
        .get("models")
        .and_then(Value::as_array)
        .or_else(|| val.get("data").and_then(Value::as_array))
        .or_else(|| val.as_array());
    let Some(items) = arr else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in items {
        let slug = item
            .as_str()
            .or_else(|| item.get("slug").and_then(Value::as_str))
            .or_else(|| item.get("id").and_then(Value::as_str))
            .or_else(|| item.get("name").and_then(Value::as_str))
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if let Some(id) = slug {
            if !out.iter().any(|existing: &String| existing == id) {
                out.push(id.to_string());
            }
        }
    }
    out
}

pub fn fetch_codex_models() -> Result<Vec<String>> {
    let _bin = find_codex_binary()?;
    let codex_home = codex_home_dir().ok_or_else(|| anyhow!("无法定位 ~/.codex 目录"))?;
    let config_path = codex_home.join("config.toml");
    let cfg = fs::read_to_string(&config_path)
        .map(|text| parse_top_level_codex_config(&text))
        .unwrap_or_default();

    let mut ordered = Vec::new();
    let mut push_unique = |m: String| {
        if !m.is_empty() && !ordered.iter().any(|existing| existing == &m) {
            ordered.push(m);
        }
    };

    if let Some(default_model) = cfg.default_model {
        push_unique(default_model);
    }

    let mut loaded_from_custom_catalog = false;
    if let Some(catalog_path_str) = cfg.model_catalog_json {
        let expanded = if let Some(rest) = catalog_path_str.strip_prefix("~/") {
            dirs::home_dir()
                .map(|h| h.join(rest))
                .unwrap_or_else(|| PathBuf::from(&catalog_path_str))
        } else {
            PathBuf::from(&catalog_path_str)
        };
        let models = parse_codex_catalog_file(&expanded);
        if !models.is_empty() {
            loaded_from_custom_catalog = true;
            for m in models {
                push_unique(m);
            }
        }
    }

    if !loaded_from_custom_catalog {
        let cache_path = codex_home.join("models_cache.json");
        for m in parse_codex_catalog_file(&cache_path) {
            push_unique(m);
        }
    }

    if ordered.is_empty() {
        bail!("已检测到本机 codex CLI，但未能从 ~/.codex/config.toml 或模型目录中读取到可用模型");
    }
    Ok(ordered)
}

pub async fn run_codex_exec(
    prompt: &str,
    model: Option<&str>,
    timeout_secs: u64,
) -> Result<String> {
    let codex_bin = find_codex_binary()?;
    run_codex_exec_with_bin(&codex_bin, prompt, model, timeout_secs).await
}

async fn run_codex_exec_with_bin(
    codex_bin: &Path,
    prompt: &str,
    model: Option<&str>,
    timeout_secs: u64,
) -> Result<String> {
    let prompt_dir = collie_home_dir()?.join("prompts");
    fs::create_dir_all(&prompt_dir)?;
    let out_path = prompt_dir.join(format!("codex-out-{}.txt", uuid::Uuid::new_v4()));

    let mut cmd = tokio::process::Command::new(codex_bin);
    cmd.env("PATH", augmented_path_env())
        .arg("exec")
        .arg("--skip-git-repo-check")
        .arg("--ephemeral")
        .arg("--sandbox")
        .arg("read-only")
        .arg("--color")
        .arg("never")
        .arg("-C")
        .arg(&prompt_dir)
        .arg("-o")
        .arg(&out_path);

    if let Some(m) = model.map(str::trim).filter(|s| !s.is_empty()) {
        cmd.arg("-m").arg(m);
    }
    cmd.arg("-")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = cmd
        .spawn()
        .with_context(|| format!("启动 codex CLI 失败: {}", codex_bin.display()))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(prompt.as_bytes())
            .await
            .context("向 codex CLI 写入提示词失败")?;
        let _ = stdin.shutdown().await;
    }

    let output = tokio::time::timeout(
        Duration::from_secs(timeout_secs.max(15)),
        child.wait_with_output(),
    )
    .await
    .map_err(|_| anyhow!("codex CLI 执行超时（>{timeout_secs} 秒）"))?
    .context("等待 codex CLI 执行结果失败")?;

    let file_content = fs::read_to_string(&out_path).ok();
    let _ = fs::remove_file(&out_path);

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr
            .lines()
            .rev()
            .map(str::trim)
            .find(|l| !l.is_empty() && !l.starts_with("hook:") && !l.starts_with("tokens used"))
            .unwrap_or("codex exec 返回非零退出码");
        bail!("Codex 执行失败: {detail}");
    }

    let raw = file_content
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| String::from_utf8_lossy(&output.stdout).to_string());
    let cleaned = strip_markdown_code_fence(raw.trim());
    if cleaned.is_empty() {
        bail!("Codex 未返回有效正文内容");
    }
    Ok(cleaned)
}

pub async fn test_codex_connection(model: Option<&str>) -> Result<AiConnectionTestResult> {
    let started = Instant::now();
    let models = fetch_codex_models()?;
    let chosen_model = model
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(str::to_string)
        .or_else(|| models.first().cloned());

    let _ = run_codex_exec(
        "只回复OK两个字，不要调用任何工具，也不要输出其他内容。",
        chosen_model.as_deref(),
        60,
    )
    .await?;

    let latency_ms = started.elapsed().as_millis() as u64;
    let label = chosen_model.as_deref().unwrap_or("默认模型");
    let message = format!(
        "Codex 连接成功，模型「{label}」响应正常，共发现 {} 个可用模型（{latency_ms} ms）",
        models.len()
    );

    Ok(AiConnectionTestResult {
        ok: true,
        latency_ms,
        models,
        tested_model: chosen_model,
        message,
    })
}

pub async fn generate_weekly_report(
    client: &Client,
    settings: &AppSettings,
    generic_api_key: Option<&str>,
    req: &WeeklyReportRequest,
) -> Result<WeeklyReportResult> {
    let codex_bin = if settings.ai.provider.eq_ignore_ascii_case("codex") {
        find_codex_binary().ok()
    } else {
        None
    };
    generate_weekly_report_with_codex_bin(client, settings, generic_api_key, req, codex_bin).await
}

async fn generate_weekly_report_with_codex_bin(
    client: &Client,
    settings: &AppSettings,
    generic_api_key: Option<&str>,
    req: &WeeklyReportRequest,
    codex_bin: Option<PathBuf>,
) -> Result<WeeklyReportResult> {
    let prompt = compose_weekly_prompt(req);
    let mut codex_missing_fallback = false;

    if settings.ai.provider.eq_ignore_ascii_case("codex") {
        if let Some(bin) = codex_bin {
            let model = settings.ai.codex_model.trim();
            if model.is_empty() {
                bail!("请先在「设置 → AI 与周报」中拉取并选择 Codex 模型");
            }
            let content = run_codex_exec_with_bin(&bin, &prompt, Some(model), 180).await?;
            return Ok(WeeklyReportResult {
                mode: "codex".to_string(),
                content,
                fallback_notice: None,
            });
        }
        codex_missing_fallback = true;
    }

    let base_url = settings.ai.generic_base_url.trim();
    let generic_model = settings.ai.generic_model.trim();
    let cli_cmd = settings
        .ai
        .generic_cli_command
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let can_use_openai = if codex_missing_fallback {
        !base_url.is_empty() && !generic_model.is_empty()
    } else {
        !base_url.is_empty()
    };

    if can_use_openai {
        if generic_model.is_empty() {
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
            "model": generic_model,
            "messages": messages,
            "temperature": 0.3
        });

        let data = match send_chat_completion(client, &url, generic_api_key, payload).await {
            Ok(v) => v,
            Err(first_err) => {
                let err_text = format!("{first_err:#}").to_ascii_lowercase();
                if err_text.contains("temperature") {
                    let fallback_payload = serde_json::json!({
                        "model": generic_model,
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
            fallback_notice: if codex_missing_fallback {
                Some("未找到本机 codex CLI，已自动回退至 OpenAI 兼容接口生成".to_string())
            } else {
                None
            },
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
            fallback_notice: if codex_missing_fallback {
                Some("未找到本机 codex CLI，已自动回退至自定义 CLI 生成".to_string())
            } else {
                None
            },
        });
    }

    Ok(WeeklyReportResult {
        mode: "local".to_string(),
        content: render_local_weekly_markdown(req),
        fallback_notice: if codex_missing_fallback {
            Some("未找到本机 codex CLI，已自动回退至本地模板整理".to_string())
        } else {
            None
        },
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
    fn parses_top_level_codex_config_without_bleeding_into_sections() {
        let sample = r#"
model_provider = "magpie"
model = "shenggongsi/DeepSeek-V4.1-Flash-1214"
model_catalog_json = "/Users/ahao/.codex/magpie-models.json"

[agents.reviewer]
model = "should-not-override"
"#;
        let parsed = parse_top_level_codex_config(sample);
        assert_eq!(
            parsed.default_model.as_deref(),
            Some("shenggongsi/DeepSeek-V4.1-Flash-1214")
        );
        assert_eq!(
            parsed.model_catalog_json.as_deref(),
            Some("/Users/ahao/.codex/magpie-models.json")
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
    fn formats_personal_weekly_report_with_person_days_and_other_notes() {
        let req = WeeklyReportRequest {
            start_date: "2026-12-21".to_string(),
            end_date: "2026-12-27".to_string(),
            perspective: "personal".to_string(),
            template_content: crate::models::DEFAULT_PERSONAL_WEEKLY_TEMPLATE.to_string(),
            items: vec![WeeklyMaterialItem {
                key: "issue:p1:62".to_string(),
                kind: "issue".to_string(),
                project_id: "p1".to_string(),
                project_name: "BidMind".to_string(),
                iid: 62,
                title: "新增报价依据列，支持多样本追溯".to_string(),
                status_tag: "rc-ready".to_string(),
                is_completed: true,
                time_spent_human: Some("4d".to_string()),
                time_spent_seconds: 4 * 8 * 3600,
                updated_at: "2026-12-26T08:00:00Z".to_string(),
                web_url: "http://10.52.3.188/g/bidmind/-/issues/62".to_string(),
                selected: true,
            }],
            extra_notes: "协同基金申请签报准备".to_string(),
        };
        let prompt = compose_weekly_prompt(&req);
        assert!(prompt.contains("BidMind：已记录工时 32.0h（约 4人日）"));
        assert!(prompt.contains("项目名称【X人日】"));
        assert!(prompt.contains("协同基金申请签报准备"));

        let local = render_local_weekly_markdown(&req);
        assert!(local.contains("BidMind【4人日】"));
        assert!(local.contains("1）新增报价依据列，支持多样本追溯（#62）"));
        assert!(local.contains("其他：\n协同基金申请签报准备"));
        assert!(local.contains("## 进行中"));
        assert!(local.contains("## 下周计划"));
    }

    #[tokio::test]
    async fn falls_back_to_local_when_codex_binary_is_missing() {
        let mut settings = AppSettings::default();
        settings.ai.provider = "codex".to_string();
        settings.ai.codex_model = "shenggongsi/DeepSeek-V4.1-Flash-1214".to_string();
        let req = WeeklyReportRequest {
            start_date: "2026-12-21".to_string(),
            end_date: "2026-12-27".to_string(),
            perspective: "personal".to_string(),
            template_content: crate::models::DEFAULT_PERSONAL_WEEKLY_TEMPLATE.to_string(),
            items: vec![WeeklyMaterialItem {
                key: "issue:p1:62".to_string(),
                kind: "issue".to_string(),
                project_id: "p1".to_string(),
                project_name: "BidMind".to_string(),
                iid: 62,
                title: "新增报价依据列".to_string(),
                status_tag: "rc-ready".to_string(),
                is_completed: true,
                time_spent_human: Some("8h".to_string()),
                time_spent_seconds: 8 * 3600,
                updated_at: "2026-12-26T08:00:00Z".to_string(),
                web_url: "http://10.52.3.188/g/bidmind/-/issues/62".to_string(),
                selected: true,
            }],
            extra_notes: "协同基金申请签报准备".to_string(),
        };
        let client = Client::new();
        let res = generate_weekly_report_with_codex_bin(&client, &settings, None, &req, None)
            .await
            .unwrap();
        assert_eq!(res.mode, "local");
        assert!(res
            .fallback_notice
            .as_deref()
            .unwrap_or("")
            .contains("未找到本机 codex CLI"));
        assert!(res.content.contains("BidMind【1人日】"));
    }

    #[test]
    fn filters_weekly_materials_strictly_by_selected_workflow_labels_and_threshold() {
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
                BoardList {
                    id: "l3".to_string(),
                    list_type: "label".to_string(),
                    position: 3,
                    title: "已验收".to_string(),
                    color: None,
                    label_name: Some("已验收".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
            ],
        };
        let make = |iid: u64, state: &str, label: Option<&str>| IssueItem {
            id: iid,
            iid,
            project_id: "p1".to_string(),
            remote_project_id: 146,
            project_name: "BidMind".to_string(),
            title: format!("Issue {iid}"),
            description: String::new(),
            state: state.to_string(),
            labels: label
                .map(|n| {
                    vec![LabelInfo {
                        name: n.to_string(),
                        color: "#3b82f6".to_string(),
                        text_color: None,
                    }]
                })
                .unwrap_or_default(),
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

        let issues = vec![
            make(1, "opened", None),             // Backlog (no workflow label)
            make(2, "opened", Some("Doing")),    // Active
            make(3, "opened", Some("rc-ready")), // Threshold done
            make(4, "opened", Some("已验收")),   // After threshold -> done
            make(5, "closed", None),             // Closed
        ];
        let done_labels = vec!["rc-ready".to_string()];
        let allowed = vec![
            "rc-ready".to_string(),
            "已验收".to_string(),
            WEEKLY_CLOSED_STATUS_KEY.to_string(),
        ];

        let items = filter_weekly_materials(
            &issues,
            &[],
            "2026-12-21",
            "2026-12-27",
            "manager",
            None,
            None,
            Some(&board),
            &done_labels,
            Some(&allowed),
        );
        let iids: Vec<u64> = items.iter().map(|i| i.iid).collect();
        assert_eq!(iids, vec![3, 4, 5]);
        assert!(items.iter().all(|i| i.is_completed));
    }

    #[test]
    fn personal_weekly_report_only_includes_issues_assigned_to_user_not_merely_authored() {
        let me = crate::models::UserRef {
            id: 99,
            name: "吴豪".to_string(),
            username: "wuhao".to_string(),
            avatar_url: None,
        };
        let teammate = crate::models::UserRef {
            id: 100,
            name: "同事".to_string(),
            username: "alice".to_string(),
            avatar_url: None,
        };

        let mut authored_delegated = IssueItem {
            id: 1,
            iid: 10,
            project_id: "p1".to_string(),
            remote_project_id: 146,
            project_name: "BidMind".to_string(),
            title: "我创建但指派给别人的任务".to_string(),
            description: String::new(),
            state: "opened".to_string(),
            labels: vec![LabelInfo {
                name: "Doing".to_string(),
                color: "#3b82f6".to_string(),
                text_color: None,
            }],
            assignees: vec![teammate],
            author: Some(me.clone()),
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
        let mut assigned_to_me = authored_delegated.clone();
        assigned_to_me.id = 2;
        assigned_to_me.iid = 11;
        assigned_to_me.title = "指派给我的任务".to_string();
        assigned_to_me.assignees = vec![me];
        authored_delegated.labels[0].name = "Doing".to_string();

        let allowed = vec!["Doing".to_string()];
        let items = filter_weekly_materials(
            &[authored_delegated, assigned_to_me],
            &[],
            "2026-12-21",
            "2026-12-27",
            "personal",
            Some(99),
            Some("wuhao"),
            None,
            &[],
            Some(&allowed),
        );
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].iid, 11);
    }
}
