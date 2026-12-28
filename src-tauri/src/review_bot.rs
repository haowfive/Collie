use crate::models::{ReviewBotHealthStatus, ReviewBotJobSummary};
use reqwest::{Client, Url};
use serde::Deserialize;
use std::time::Duration;

const HEALTH_CHECK_TIMEOUT_SECS: u64 = 3;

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

pub fn unreachable_health(error: impl Into<String>) -> ReviewBotHealthStatus {
    ReviewBotHealthStatus {
        reachable: false,
        ok: false,
        mode: None,
        offline: true,
        active_count: 0,
        queued_count: 0,
        current_jobs: vec![],
        error: Some(error.into()),
    }
}

pub fn validate_health_url(raw_url: &str) -> Result<Url, String> {
    let trimmed = raw_url.trim();
    let parsed = Url::parse(trimmed)
        .map_err(|_| "健康检查地址格式无效，请填写完整的 http:// 或 https:// 地址".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("健康检查地址必须以 http:// 或 https:// 开头".to_string());
    }
    if parsed.host_str().map(str::trim).unwrap_or("").is_empty() {
        return Err("健康检查地址缺少主机名".to_string());
    }
    Ok(parsed)
}

pub async fn check_review_bot_health(client: &Client, raw_url: &str) -> ReviewBotHealthStatus {
    let parsed_url = match validate_health_url(raw_url) {
        Ok(u) => u,
        Err(msg) => return unreachable_health(msg),
    };

    let resp = match client
        .get(parsed_url)
        .timeout(Duration::from_secs(HEALTH_CHECK_TIMEOUT_SECS))
        .send()
        .await
    {
        Ok(r) => r,
        Err(err) => return unreachable_health(format!("{err}")),
    };

    if !resp.status().is_success() {
        return unreachable_health(format!("HTTP {}", resp.status().as_u16()));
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
            error: if parsed.ok {
                None
            } else {
                Some("审核服务返回 ok=false".to_string())
            },
        },
        Err(err) => unreachable_health(format!("响应格式无效: {err}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_health_check_urls_strictly() {
        assert!(validate_health_url("http://127.0.0.1:4789/healthz").is_ok());
        assert!(validate_health_url("https://bot.internal/healthz").is_ok());
        assert!(validate_health_url("ftp://127.0.0.1/healthz").is_err());
        assert!(validate_health_url("http://").is_err());
        assert!(validate_health_url("not-a-url").is_err());
    }

    #[test]
    fn constructs_unreachable_health_status() {
        let st = unreachable_health("connection refused");
        assert!(!st.reachable);
        assert!(!st.ok);
        assert!(st.offline);
        assert_eq!(st.error.as_deref(), Some("connection refused"));
    }
}
