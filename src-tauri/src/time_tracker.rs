use crate::models::TimeSuggestion;
use anyhow::{bail, Result};
use regex::Regex;

pub fn format_duration_label(seconds: i64) -> String {
    if seconds <= 0 {
        return "0m".to_string();
    }
    let total_mins = (seconds + 30) / 60;
    let hours = total_mins / 60;
    let mins = total_mins % 60;
    match (hours, mins) {
        (0, m) => format!("{m}m"),
        (h, 0) => format!("{h}h"),
        (h, m) => format!("{h}h {m}m"),
    }
}

pub fn parse_duration_to_seconds(input: &str) -> Result<i64> {
    let trimmed = input.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        bail!("工时不能为空");
    }

    let re = Regex::new(r"(\d+(?:\.\d+)?)\s*(d|h|m|s)")?;
    let mut total_secs: f64 = 0.0;
    let mut matched_any = false;

    for cap in re.captures_iter(&trimmed) {
        matched_any = true;
        let val: f64 = cap[1].parse()?;
        let multiplier = match &cap[2] {
            "d" => 8.0 * 3600.0, // GitLab workday = 8h
            "h" => 3600.0,
            "m" => 60.0,
            "s" => 1.0,
            _ => 0.0,
        };
        total_secs += val * multiplier;
    }

    if !matched_any {
        if let Ok(hours) = trimmed.parse::<f64>() {
            if hours > 0.0 {
                return Ok((hours * 3600.0).round() as i64);
            }
        }
        bail!("无法解析工时格式: {input}（示例: 30m, 1h 30m, 1.5h）");
    }

    let secs = total_secs.round() as i64;
    if secs <= 0 {
        bail!("工时必须大于 0");
    }
    Ok(secs)
}

pub fn suggest_issue_time(
    project_id: &str,
    issue_iid: u64,
    time_estimate_secs: i64,
) -> TimeSuggestion {
    if time_estimate_secs > 0 {
        let label = format_duration_label(time_estimate_secs);
        TimeSuggestion {
            project_id: project_id.to_string(),
            issue_iid,
            suggested_seconds: time_estimate_secs,
            suggested_label: label.clone(),
            basis_summary: format!("参考预估工时 {label}，可直接一键补录"),
        }
    } else {
        TimeSuggestion {
            project_id: project_id.to_string(),
            issue_iid,
            suggested_seconds: 3600,
            suggested_label: "1h".to_string(),
            basis_summary: "未设置预估工时，可直接使用下方快捷胶囊补录".to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suggests_from_time_estimate_or_clean_default() {
        let with_est = suggest_issue_time("p1", 7, 5400);
        assert_eq!(with_est.suggested_seconds, 5400);
        assert_eq!(with_est.suggested_label, "1h 30m");
        assert!(with_est.basis_summary.contains("1h 30m"));

        let without_est = suggest_issue_time("p1", 8, 0);
        assert_eq!(without_est.suggested_seconds, 3600);
        assert_eq!(without_est.suggested_label, "1h");
    }

    #[test]
    fn parses_human_duration_strings() {
        assert_eq!(parse_duration_to_seconds("30m").unwrap(), 1800);
        assert_eq!(parse_duration_to_seconds("1.5h").unwrap(), 5400);
        assert_eq!(parse_duration_to_seconds("1h 30m").unwrap(), 5400);
        assert_eq!(parse_duration_to_seconds("1d").unwrap(), 28800);
        assert!(parse_duration_to_seconds("invalid").is_err());
    }
}
