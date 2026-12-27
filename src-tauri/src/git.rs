use crate::models::{GitBranchInfo, GitRepoStatus, LabelInfo, WorkspaceMode};
use crate::providers::gitlab::is_private_or_local_url;
use crate::secrets::collie_home_dir;
use anyhow::{anyhow, bail, Context, Result};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct PreparedWorkspace {
    pub working_path: String,
    pub worktree_path: Option<String>,
    pub branch_name: String,
}

fn run_git(repo_path: &Path, args: &[&str]) -> Result<String> {
    let output = Command::new("git")
        .current_dir(repo_path)
        .args(args)
        .output()
        .with_context(|| format!("执行 git {:?} 失败", args))?;

    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        Err(anyhow!("git {} 失败: {}", args.join(" "), msg))
    }
}

pub fn inspect_git_repo(repo_path: &str) -> Result<GitRepoStatus> {
    let path = Path::new(repo_path);
    if !path.exists() || !path.is_dir() {
        return Ok(GitRepoStatus {
            is_git_repo: false,
            is_dirty: false,
            current_branch: None,
            branches: vec![],
        });
    }

    let inside = run_git(path, &["rev-parse", "--is-inside-work-tree"]);
    if !inside
        .map(|s| s.trim() == "true")
        .unwrap_or(false)
    {
        return Ok(GitRepoStatus {
            is_git_repo: false,
            is_dirty: false,
            current_branch: None,
            branches: vec![],
        });
    }

    let status_out = run_git(path, &["status", "--porcelain"]).unwrap_or_default();
    let is_dirty = !status_out.trim().is_empty();

    let current_branch = run_git(path, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|b| !b.is_empty() && b != "HEAD");

    let refs_out = run_git(
        path,
        &[
            "for-each-ref",
            "--format=%(refname:short)|%(refname)",
            "refs/heads",
            "refs/remotes",
        ],
    )
    .unwrap_or_default();

    let mut branches = Vec::new();
    for line in refs_out.lines() {
        let Some((short, full)) = line.split_once('|') else {
            continue;
        };
        let short = short.trim();
        if short.is_empty() || short.ends_with("/HEAD") {
            continue;
        }
        let is_remote = full.starts_with("refs/remotes/");
        let is_current = !is_remote && current_branch.as_deref() == Some(short);
        branches.push(GitBranchInfo {
            name: short.to_string(),
            is_remote,
            is_current,
        });
    }

    Ok(GitRepoStatus {
        is_git_repo: true,
        is_dirty,
        current_branch,
        branches,
    })
}

pub fn ref_exists(repo_path: &Path, git_ref: &str) -> bool {
    let trimmed = git_ref.trim();
    if trimmed.is_empty() {
        return false;
    }
    Command::new("git")
        .current_dir(repo_path)
        .args(["rev-parse", "--verify", "--quiet", trimmed])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

pub fn fetch_origin(repo_path: &str) -> Result<()> {
    let path = Path::new(repo_path);
    if !path.exists() {
        bail!("本地仓库路径不存在: {repo_path}");
    }

    let origin_url = run_git(path, &["remote", "get-url", "origin"]).unwrap_or_default();
    let bypass_proxy = is_private_or_local_url(origin_url.trim());

    let retry_delays_ms = [400_u64, 900_u64];
    let mut attempt = 0_usize;
    loop {
        let mut cmd = Command::new("git");
        cmd.current_dir(path);
        if bypass_proxy {
            for key in [
                "HTTP_PROXY",
                "HTTPS_PROXY",
                "ALL_PROXY",
                "http_proxy",
                "https_proxy",
                "all_proxy",
            ] {
                cmd.env_remove(key);
            }
            cmd.args(["-c", "http.proxy=", "-c", "https.proxy="]);
        }
        cmd.args(["fetch", "origin", "--prune"]);

        let output = cmd.output().context("执行 git fetch origin --prune 失败")?;
        if output.status.success() {
            return Ok(());
        }

        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        if attempt < retry_delays_ms.len() {
            thread::sleep(Duration::from_millis(retry_delays_ms[attempt]));
            attempt += 1;
            continue;
        }
        return Err(anyhow!("git fetch origin --prune 失败: {msg}"));
    }
}

pub fn sanitize_branch_name(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_dash = false;
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '/' | '_' | '.') {
            out.push(ch);
            prev_dash = false;
        } else if ch == '-' || ch.is_whitespace() {
            if !prev_dash {
                out.push('-');
                prev_dash = true;
            }
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    let cleaned = out
        .replace("..", "-")
        .replace("//", "/")
        .trim_matches(|c| c == '-' || c == '/' || c == '.')
        .to_string();
    if cleaned.is_empty() {
        "task-branch".to_string()
    } else {
        cleaned
    }
}

pub fn sanitize_path_segment(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_dash = false;
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "workspace".to_string()
    } else {
        trimmed
    }
}

pub fn render_branch_name(
    template: &str,
    bug_template: &str,
    issue_iid: u64,
    title: &str,
    labels: &[LabelInfo],
) -> String {
    let is_bug = labels.iter().any(|l| {
        let lower = l.name.to_ascii_lowercase();
        lower.contains("bug")
            || lower.contains("fix")
            || lower.contains("defect")
            || l.name.contains("缺陷")
    });
    let chosen = if is_bug && !bug_template.trim().is_empty() {
        bug_template
    } else if !template.trim().is_empty() {
        template
    } else {
        "feat/issue-{iid}"
    };

    let slug = sanitize_path_segment(title);
    let rendered = chosen
        .replace("{iid}", &issue_iid.to_string())
        .replace("{slug}", &slug);
    sanitize_branch_name(&rendered)
}

fn branch_exists_locally(repo_path: &Path, branch: &str) -> bool {
    let ref_name = format!("refs/heads/{branch}");
    Command::new("git")
        .current_dir(repo_path)
        .args(["show-ref", "--verify", "--quiet", &ref_name])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

pub fn prepare_worktree_or_branch(
    repo_path: &str,
    project_slug: &str,
    base_branch: &str,
    new_branch: &str,
    mode: &WorkspaceMode,
) -> Result<PreparedWorkspace> {
    let worktrees_root = collie_home_dir()?.join("worktrees");
    prepare_worktree_or_branch_in(
        Path::new(repo_path),
        &worktrees_root,
        project_slug,
        base_branch,
        new_branch,
        mode,
    )
}

pub(crate) fn prepare_worktree_or_branch_in(
    repo_path: &Path,
    worktrees_root: &Path,
    project_slug: &str,
    base_branch: &str,
    new_branch: &str,
    mode: &WorkspaceMode,
) -> Result<PreparedWorkspace> {
    if !repo_path.exists() {
        bail!("本地仓库路径不存在: {}", repo_path.display());
    }

    let clean_branch = sanitize_branch_name(new_branch);
    let base = base_branch.trim();

    match mode {
        WorkspaceMode::Worktree => {
            let proj_dir = worktrees_root.join(sanitize_path_segment(project_slug));
            fs::create_dir_all(&proj_dir)?;
            let wt_path: PathBuf = proj_dir.join(sanitize_path_segment(&clean_branch));

            if wt_path.exists() && wt_path.join(".git").exists() {
                return Ok(PreparedWorkspace {
                    working_path: wt_path.to_string_lossy().to_string(),
                    worktree_path: Some(wt_path.to_string_lossy().to_string()),
                    branch_name: clean_branch,
                });
            }

            let wt_str = wt_path.to_string_lossy().to_string();
            if branch_exists_locally(repo_path, &clean_branch) {
                run_git(repo_path, &["worktree", "add", &wt_str, &clean_branch])?;
            } else {
                let start_ref = if base.is_empty() { "HEAD" } else { base };
                run_git(
                    repo_path,
                    &["worktree", "add", "-b", &clean_branch, &wt_str, start_ref],
                )?;
            }

            Ok(PreparedWorkspace {
                working_path: wt_str.clone(),
                worktree_path: Some(wt_str),
                branch_name: clean_branch,
            })
        }
        WorkspaceMode::Current => {
            let dirty = run_git(repo_path, &["status", "--porcelain"])?;
            if !dirty.trim().is_empty() {
                bail!("当前工作区存在未提交改动，已阻止在当前目录直接切分支；请先提交/暂存或改用独立 Worktree");
            }
            if branch_exists_locally(repo_path, &clean_branch) {
                run_git(repo_path, &["checkout", &clean_branch])?;
            } else {
                let start_ref = if base.is_empty() { "HEAD" } else { base };
                run_git(repo_path, &["checkout", "-b", &clean_branch, start_ref])?;
            }
            Ok(PreparedWorkspace {
                working_path: repo_path.to_string_lossy().to_string(),
                worktree_path: None,
                branch_name: clean_branch,
            })
        }
    }
}

pub fn cleanup_worktree(repo_path: &str, worktree_path: &str) -> Result<()> {
    let repo = Path::new(repo_path);
    if !repo.exists() {
        bail!("本地仓库路径不存在: {repo_path}");
    }
    let wt = Path::new(worktree_path);
    if wt.exists() {
        let _ = run_git(repo, &["worktree", "remove", "--force", worktree_path]);
        if wt.exists() {
            let _ = fs::remove_dir_all(wt);
        }
    }
    let _ = run_git(repo, &["worktree", "prune"]);
    Ok(())
}

pub fn collect_branch_commit_timestamps(
    repo_path: &str,
    branch: Option<&str>,
    base_branch: Option<&str>,
) -> Vec<i64> {
    let path = Path::new(repo_path);
    if !path.exists() {
        return vec![];
    }

    let output = match (base_branch, branch) {
        (Some(base), Some(br)) if !base.trim().is_empty() && !br.trim().is_empty() => {
            let range = format!("{}..{}", base.trim(), br.trim());
            run_git(path, &["log", "-n", "200", "--format=%ct", &range])
                .ok()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| {
                    run_git(path, &["log", "-n", "50", "--format=%ct", br.trim()]).ok()
                })
        }
        (_, Some(br)) if !br.trim().is_empty() => {
            run_git(path, &["log", "-n", "50", "--format=%ct", br.trim()]).ok()
        }
        _ => None,
    };

    let Some(raw) = output else {
        return vec![];
    };

    let mut timestamps: Vec<i64> = raw
        .lines()
        .filter_map(|line| line.trim().parse::<i64>().ok())
        .collect();
    timestamps.sort_unstable();
    timestamps
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_and_sanitizes_branch_templates() {
        let feat_labels = vec![LabelInfo {
            name: "前端".to_string(),
            color: "#3b82f6".to_string(),
            text_color: None,
        }];
        assert_eq!(
            render_branch_name(
                "feat/issue-{iid}-{slug}",
                "fix/issue-{iid}",
                142,
                "Add Liquid Glass Board!",
                &feat_labels
            ),
            "feat/issue-142-add-liquid-glass-board"
        );

        let bug_labels = vec![LabelInfo {
            name: "Bug".to_string(),
            color: "#ef4444".to_string(),
            text_color: None,
        }];
        assert_eq!(
            render_branch_name(
                "feat/issue-{iid}",
                "fix/issue-{iid}",
                88,
                "Fix login crash",
                &bug_labels
            ),
            "fix/issue-88"
        );

        assert_eq!(
            sanitize_branch_name("  feat//bad..branch name@@!  "),
            "feat/bad-branch-name"
        );
    }

    #[test]
    fn inspects_repo_refuses_dirty_current_checkout_and_manages_worktree() {
        let base = std::env::temp_dir().join(format!("collie-git-test-{}", uuid::Uuid::new_v4()));
        let repo = base.join("repo");
        let worktrees = base.join("worktrees");
        fs::create_dir_all(&repo).unwrap();

        run_git(&repo, &["init", "-b", "main"]).unwrap();
        run_git(&repo, &["config", "user.email", "test@collie.local"]).unwrap();
        run_git(&repo, &["config", "user.name", "Collie Test"]).unwrap();
        fs::write(repo.join("README.md"), "hello\n").unwrap();
        run_git(&repo, &["add", "."]).unwrap();
        run_git(&repo, &["commit", "-m", "initial"]).unwrap();

        let status = inspect_git_repo(repo.to_str().unwrap()).unwrap();
        assert!(status.is_git_repo);
        assert!(!status.is_dirty);
        assert_eq!(status.current_branch.as_deref(), Some("main"));
        assert!(status.branches.iter().any(|b| b.name == "main" && b.is_current));

        // Create worktree from main and verify commit timestamp collection
        let prep = prepare_worktree_or_branch_in(
            &repo,
            &worktrees,
            "ai/bidmind",
            "main",
            "feat/issue-101",
            &WorkspaceMode::Worktree,
        )
        .unwrap();
        let wt_path = PathBuf::from(prep.worktree_path.as_ref().unwrap());
        assert!(wt_path.exists());

        fs::write(wt_path.join("feature.txt"), "work\n").unwrap();
        run_git(&wt_path, &["add", "."]).unwrap();
        run_git(&wt_path, &["commit", "-m", "implement feature"]).unwrap();

        let ts = collect_branch_commit_timestamps(
            repo.to_str().unwrap(),
            Some("feat/issue-101"),
            Some("main"),
        );
        assert_eq!(ts.len(), 1);

        // Dirty main repo must refuse current-dir checkout
        fs::write(repo.join("README.md"), "dirty change\n").unwrap();
        let err = prepare_worktree_or_branch_in(
            &repo,
            &worktrees,
            "ai/bidmind",
            "main",
            "feat/issue-102",
            &WorkspaceMode::Current,
        );
        assert!(err.is_err());

        // Cleanup worktree
        cleanup_worktree(repo.to_str().unwrap(), wt_path.to_str().unwrap()).unwrap();
        assert!(!wt_path.exists());

        let _ = fs::remove_dir_all(&base);
    }
}
