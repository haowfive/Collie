use crate::models::TimeSuggestion;
use anyhow::{bail, Result};
use regex::Regex;

pub const DEFAULT_IDLE_THRESHOLD_SECS: i64 = 1500; // 25 minutes
pub const DEFAULT_SEGMENT_BUFFER_SECS: i64 = 300; // 5 minutes per active segment

pub fn cluster_active_seconds(
    timestamps: &[i64],
    idle_threshold_secs: i64,
    segment_buffer_secs: i64,
) -> i64 {
    if timestamps.is_empty() {
        return 0;
    }

    let mut sorted = timestamps.to_vec();
    sorted.sort_unstable();
    sorted.dedup();

    let mut total: i64 = 0;
    let mut seg_start = sorted[0];
    let mut seg_end = sorted[0];

    for &ts in &sorted[1..] {
        if ts - seg_end <= idle_threshold_secs {
            seg_end = ts;
        } else {
            total += (seg_end - seg_start) + segment_buffer_secs;
            seg_start = ts;
            seg_end = ts;
        }
    }
    total += (seg_end - seg_start) + segment_buffer_secs;
    total
}

pub fn round_suggested_seconds(raw_seconds: i64) -> i64 {
    if raw_seconds <= 0 {
        return 0;
    }
    let step = if raw_seconds <= 7200 { 900 } else { 1800 }; // 15m up to 2h, 30m above 2h
    let rounded = ((raw_seconds + step / 2) / step) * step;
    rounded.max(900)
}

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

pub fn estimate_issue_time(
    project_id: &str,
    issue_iid: u64,
    thread_timestamps: &[i64],
    git_timestamps: &[i64],
) -> TimeSuggestion {
    let thread_active_seconds = cluster_active_seconds(
        thread_timestamps,
        DEFAULT_IDLE_THRESHOLD_SECS,
        DEFAULT_SEGMENT_BUFFER_SECS,
    );
    let git_active_seconds = cluster_active_seconds(
        git_timestamps,
        DEFAULT_IDLE_THRESHOLD_SECS,
        DEFAULT_SEGMENT_BUFFER_SECS,
    );

    let mut combined = Vec::with_capacity(thread_timestamps.len() + git_timestamps.len());
    combined.extend_from_slice(thread_timestamps);
    combined.extend_from_slice(git_timestamps);
    let combined_active = cluster_active_seconds(
        &combined,
        DEFAULT_IDLE_THRESHOLD_SECS,
        DEFAULT_SEGMENT_BUFFER_SECS,
    );

    let (suggested_seconds, basis_summary) = if combined_active == 0 {
        (
            1800,
            "暂无关联会话或提交记录，默认给出 30m 参考值，可直接使用快捷胶囊录入".to_string(),
        )
    } else {
        let rounded = round_suggested_seconds(combined_active);
        let mut parts = Vec::new();
        if thread_active_seconds > 0 {
            parts.push(format!(
                "T3 会话活跃 {}",
                format_duration_label(thread_active_seconds)
            ));
        }
        if !git_timestamps.is_empty() {
            parts.push(format!(
                "{} 次提交（Git 活跃 {}）",
                git_timestamps.len(),
                format_duration_label(git_active_seconds)
            ));
        }
        (rounded, format!("参考：{}", parts.join(" · ")))
    };

    TimeSuggestion {
        project_id: project_id.to_string(),
        issue_iid,
        suggested_seconds,
        suggested_label: format_duration_label(suggested_seconds),
        thread_active_seconds,
        git_active_seconds,
        commit_count: git_timestamps.len(),
        basis_summary,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clusters_active_sessions_with_25_minute_idle_gap() {
        assert_eq!(cluster_active_seconds(&[], 1500, 300), 0);

        // Single observation gets the 5m segment buffer.
        assert_eq!(cluster_active_seconds(&[1000], 1500, 300), 300);

        // Session 1: t=0, t=600, t=1800 (gaps 10m, 20m <= 25m) => 1800 + 300 = 2100s
        // Idle gap: 1800 -> 5400 (60m > 25m) => split!
        // Session 2: t=5400, t=6300 (gap 15m <= 25m) => 900 + 300 = 1200s
        // Total = 3300s (55m), even when given unsorted with duplicates.
        let ts = vec![6300, 0, 1800, 600, 5400, 600];
        assert_eq!(cluster_active_seconds(&ts, 1500, 300), 3300);
    }

    #[test]
    fn rounds_and_formats_suggestions_without_double_counting_overlapping_signals() {
        // Thread active 0..3600 (20m intervals <= 25m => 3600 + 300 = 3900s),
        // commits at 1200, 2400, 3600 inside same window (2400 + 300 = 2700s).
        // Union active stays 3900s (65m) -> rounds to 1h (3600s) rather than summing 65m + 45m.
        let suggestion = estimate_issue_time("p1", 7, &[0, 1200, 2400, 3600], &[1200, 2400, 3600]);
        assert_eq!(suggestion.thread_active_seconds, 3900);
        assert_eq!(suggestion.git_active_seconds, 2700);
        assert_eq!(suggestion.commit_count, 3);
        assert_eq!(suggestion.suggested_seconds, 3600);
        assert_eq!(suggestion.suggested_label, "1h");

        // > 2h rounds to 30m increments: 2h20m (8400s) -> 2h 30m (9000s)
        assert_eq!(round_suggested_seconds(8400), 9000);
        assert_eq!(format_duration_label(9000), "2h 30m");
        assert_eq!(format_duration_label(5400), "1h 30m");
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
