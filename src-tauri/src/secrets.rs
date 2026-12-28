use anyhow::{Context, Result};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const SERVICE_NAME: &str = "com.collie.desktop";
const GENERIC_AI_KEY_NAME: &str = "ai:generic_api_key";

pub fn account_token_key(account_id: &str) -> String {
    format!("account:{account_id}")
}

pub fn generic_ai_key_name() -> &'static str {
    GENERIC_AI_KEY_NAME
}

pub fn collie_home_dir() -> Result<PathBuf> {
    let home = dirs::home_dir().context("无法确定用户主目录")?;
    let dir = home.join(".collie");
    fs::create_dir_all(&dir).with_context(|| format!("无法创建配置目录 {}", dir.display()))?;
    Ok(dir)
}

fn default_secrets_path() -> Result<PathBuf> {
    Ok(collie_home_dir()?.join(".secrets.json"))
}

pub fn set_secret(key: &str, value: &str) -> Result<()> {
    let path = default_secrets_path()?;
    set_secret_with_fallback(key, value, &path, true)
}

pub fn get_secret(key: &str) -> Result<Option<String>> {
    let path = default_secrets_path()?;
    get_secret_with_fallback(key, &path, true)
}

pub fn delete_secret(key: &str) -> Result<()> {
    let path = default_secrets_path()?;
    delete_secret_with_fallback(key, &path, true)
}

/// Persist secrets in the owner-only (`0600`) local file `~/.collie/.secrets.json`.
///
/// Ad-hoc signed macOS apps (`codesign --sign -`) do not have a stable Team ID
/// designated requirement, so macOS Keychain ACLs ("Always Allow") repeatedly
/// prompt for the login password across launches and rebuilds. Storing in a
/// `0600` local file avoids repeated prompts while still migrating any legacy
/// Keychain entry automatically on first read.
pub(crate) fn set_secret_with_fallback(
    key: &str,
    value: &str,
    secrets_path: &Path,
    cleanup_legacy_keychain: bool,
) -> Result<()> {
    write_to_fallback_file(secrets_path, key, value)?;
    if cleanup_legacy_keychain {
        if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, key) {
            let _ = entry.delete_credential();
        }
    }
    Ok(())
}

pub(crate) fn get_secret_with_fallback(
    key: &str,
    secrets_path: &Path,
    migrate_legacy_keychain: bool,
) -> Result<Option<String>> {
    if let Some(secret) = read_from_fallback_file(secrets_path, key)? {
        return Ok(Some(secret));
    }

    if migrate_legacy_keychain {
        if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, key) {
            if let Ok(secret) = entry.get_password() {
                if !secret.trim().is_empty() {
                    let _ = write_to_fallback_file(secrets_path, key, &secret);
                    let _ = entry.delete_credential();
                    return Ok(Some(secret));
                }
            }
        }
    }
    Ok(None)
}

pub(crate) fn delete_secret_with_fallback(
    key: &str,
    secrets_path: &Path,
    cleanup_legacy_keychain: bool,
) -> Result<()> {
    if cleanup_legacy_keychain {
        if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, key) {
            let _ = entry.delete_credential();
        }
    }
    remove_from_fallback_file(secrets_path, key)
}

fn read_fallback_map(path: &Path) -> Result<HashMap<String, String>> {
    if !path.exists() {
        return Ok(HashMap::new());
    }
    let raw = fs::read_to_string(path)
        .with_context(|| format!("读取本地密钥文件失败: {}", path.display()))?;
    if raw.trim().is_empty() {
        return Ok(HashMap::new());
    }
    let map: HashMap<String, String> = serde_json::from_str(&raw)
        .with_context(|| format!("解析本地密钥文件失败: {}", path.display()))?;
    Ok(map)
}

fn save_fallback_map(path: &Path, map: &HashMap<String, String>) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let payload = serde_json::to_string_pretty(map)?;
    fs::write(path, payload)
        .with_context(|| format!("写入本地密钥文件失败: {}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o600);
        fs::set_permissions(path, perms)
            .with_context(|| format!("设置密钥文件权限 0600 失败: {}", path.display()))?;
    }
    Ok(())
}

fn write_to_fallback_file(path: &Path, key: &str, value: &str) -> Result<()> {
    let mut map = read_fallback_map(path).unwrap_or_default();
    map.insert(key.to_string(), value.to_string());
    save_fallback_map(path, &map)
}

fn read_from_fallback_file(path: &Path, key: &str) -> Result<Option<String>> {
    let map = read_fallback_map(path)?;
    Ok(map.get(key).cloned())
}

fn remove_from_fallback_file(path: &Path, key: &str) -> Result<()> {
    if !path.exists() {
        return Ok(());
    }
    let mut map = read_fallback_map(path).unwrap_or_default();
    if map.remove(key).is_some() {
        save_fallback_map(path, &map)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fallback_secret_store_roundtrip_and_permissions() {
        let dir = std::env::temp_dir().join(format!("collie-secrets-test-{}", uuid::Uuid::new_v4()));
        let path = dir.join(".secrets.json");

        let key = account_token_key("acc-1");
        set_secret_with_fallback(&key, "glpat-secret-value", &path, false).unwrap();

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        assert_eq!(
            get_secret_with_fallback(&key, &path, false).unwrap(),
            Some("glpat-secret-value".to_string())
        );

        delete_secret_with_fallback(&key, &path, false).unwrap();
        assert_eq!(get_secret_with_fallback(&key, &path, false).unwrap(), None);

        let _ = fs::remove_dir_all(&dir);
    }
}
