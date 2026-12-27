import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Play,
  Search,
  Terminal,
  X,
} from "lucide-react";
import { api } from "../services/bridge";
import { useCollieStore } from "../stores/useCollieStore";
import type { GitRepoStatus, WorkspaceMode } from "../types/collie";
import {
  findInProgressList,
  findPrimaryListForIssue,
  renderBranchName,
} from "../utils/boardHelpers";

export function LaunchModal() {
  const launchTarget = useCollieStore((s) => s.launchTarget);
  const settings = useCollieStore((s) => s.settings);
  const snapshots = useCollieStore((s) => s.snapshots);
  const activeBoardIds = useCollieStore((s) => s.activeBoardIds);

  const closeLaunchModal = useCollieStore((s) => s.closeLaunchModal);
  const updateLinkedThread = useCollieStore((s) => s.updateLinkedThread);
  const syncProject = useCollieStore((s) => s.syncProject);
  const showToast = useCollieStore((s) => s.showToast);

  const project = useMemo(
    () =>
      launchTarget
        ? settings?.projects.find((p) => p.id === launchTarget.projectId) ?? null
        : null,
    [launchTarget, settings]
  );

  const snapshot = launchTarget ? snapshots[launchTarget.projectId] ?? null : null;
  const issue = useMemo(
    () =>
      launchTarget && snapshot
        ? snapshot.issues.find((i) => i.iid === launchTarget.issueIid) ?? null
        : null,
    [launchTarget, snapshot]
  );

  const board = useMemo(() => {
    if (!snapshot || !launchTarget) return null;
    const bid =
      launchTarget.boardId ??
      activeBoardIds[launchTarget.projectId] ??
      snapshot.activeBoardId;
    return snapshot.boards.find((b) => b.id === bid) ?? snapshot.boards[0] ?? null;
  }, [snapshot, launchTarget, activeBoardIds]);

  const inProgressList = useMemo(
    () => (board ? findInProgressList(board) : null),
    [board]
  );

  const currentList = useMemo(
    () => (board && issue ? findPrimaryListForIssue(board, issue) : null),
    [board, issue]
  );

  const [launcherId, setLauncherId] = useState("t3code");
  const [overrideModel, setOverrideModel] = useState(false);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [modelOption, setModelOption] = useState("");
  const [baseBranch, setBaseBranch] = useState("origin/develop");
  const [branchSearch, setBranchSearch] = useState("");
  const [branchDropdownOpen, setBranchDropdownOpen] = useState(false);
  const [fetchFirst, setFetchFirst] = useState(true);
  const [newBranch, setNewBranch] = useState("");
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("worktree");
  const [userNote, setUserNote] = useState("");
  const [autoMoveInProgress, setAutoMoveInProgress] = useState(true);
  const [gitStatus, setGitStatus] = useState<GitRepoStatus | null>(null);
  const [inspectingGit, setInspectingGit] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const branchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!launchTarget || !project || !issue) return;
    setLauncherId(project.defaultLauncherId || "t3code");
    setOverrideModel(false);
    setProvider("");
    setModel("");
    setModelOption("");
    setBaseBranch(project.defaultBaseBranch || "origin/develop");
    setBranchSearch("");
    setBranchDropdownOpen(false);
    setFetchFirst(true);
    setNewBranch(
      renderBranchName(
        project.branchTemplate,
        project.bugBranchTemplate,
        issue
      )
    );
    setWorkspaceMode(project.defaultWorkspaceMode || "worktree");
    setUserNote("");
    setAutoMoveInProgress(
      Boolean(inProgressList && currentList?.id !== inProgressList.id)
    );

    if (project.localRepoPath) {
      setInspectingGit(true);
      api
        .inspectGitRepo(project.localRepoPath)
        .then((status) => setGitStatus(status))
        .catch(() => setGitStatus(null))
        .finally(() => setInspectingGit(false));
    } else {
      setGitStatus(null);
    }
  }, [launchTarget, project, issue, inProgressList, currentList]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (
        branchBoxRef.current &&
        !branchBoxRef.current.contains(e.target as Node)
      ) {
        setBranchDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  if (!launchTarget || !project || !issue) return null;

  const launcherOptions = [
    { id: "t3code", name: "T3 Code（直连真实会话）" },
    ...(settings?.customLaunchers ?? []).map((l) => ({
      id: l.id,
      name: l.name,
    })),
  ];

  const branches = gitStatus?.branches ?? [];
  const filteredBranches = branches.filter((b) =>
    b.name.toLowerCase().includes(branchSearch.trim().toLowerCase())
  );
  const showDirtyWarning =
    Boolean(gitStatus?.isDirty) && workspaceMode === "current";
  const missingRepoPath = !project.localRepoPath?.trim();

  const handleLaunch = async () => {
    if (submitting || missingRepoPath || !newBranch.trim()) return;
    setSubmitting(true);
    try {
      const fromListId =
        launchTarget.fromListId ?? currentList?.id ?? null;
      const shouldMove =
        autoMoveInProgress &&
        inProgressList &&
        board &&
        fromListId !== inProgressList.id;

      const result = await api.launchIssue({
        projectId: project.id,
        issueIid: issue.iid,
        launcherId,
        baseBranch: baseBranch.trim() || project.defaultBaseBranch,
        newBranch: newBranch.trim(),
        fetchFirst,
        workspaceMode,
        userNote: userNote.trim(),
        moveToListId: shouldMove ? inProgressList.id : null,
        boardId: shouldMove ? board.id : null,
        fromListId: shouldMove ? fromListId : null,
        provider:
          launcherId === "t3code" && overrideModel && provider.trim()
            ? provider.trim()
            : null,
        model:
          launcherId === "t3code" && overrideModel && model.trim()
            ? model.trim()
            : null,
        modelOption:
          launcherId === "t3code" && overrideModel && modelOption.trim()
            ? modelOption.trim()
            : null,
      });

      if (result.linkedThread) {
        updateLinkedThread(project.id, issue.iid, result.linkedThread);
      }
      if (shouldMove) {
        void syncProject(project.id, true);
      }

      const clipHint = result.copiedToClipboard
        ? "（Prompt 已复制到剪贴板）"
        : "";
      showToast(`${result.message}${clipHint}`, "success");
      closeLaunchModal();
    } catch (err) {
      showToast(
        `启动失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "var(--collie-backdrop)" }}
      onClick={closeLaunchModal}
    >
      <div
        className="glass-popover w-full max-w-lg rounded-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-2"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs">
              <Terminal
                className="w-3.5 h-3.5"
                style={{ color: "var(--collie-accent)" }}
              />
              <span className="font-semibold">去处理</span>
              <span
                className="font-mono tabular-nums"
                style={{ color: "var(--collie-text-muted)" }}
              >
                #{issue.iid}
              </span>
            </div>
            <p
              className="text-xs truncate mt-0.5"
              style={{ color: "var(--collie-text-secondary)" }}
            >
              {issue.title}
            </p>
          </div>
          <button
            type="button"
            onClick={closeLaunchModal}
            className="glass-pill w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto collie-scroll space-y-3.5 text-xs">
          {missingRepoPath && (
            <div
              className="rounded-xl p-2.5 border flex items-center gap-2"
              style={{
                background: "var(--collie-danger-soft)",
                borderColor: "rgba(220, 38, 38, 0.25)",
                color: "var(--collie-danger)",
              }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                该项目尚未配置本地仓库目录，请先在「设置 → 账号与项目」中绑定本地路径。
              </span>
            </div>
          )}

          {/* Launcher */}
          <div className="space-y-1">
            <label
              className="block font-medium"
              style={{ color: "var(--collie-text-secondary)" }}
            >
              执行器（Launcher）
            </label>
            <select
              value={launcherId}
              onChange={(e) => setLauncherId(e.target.value)}
              className="glass-input w-full h-9 px-2.5 rounded-xl text-xs"
            >
              {launcherOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>
          </div>

          {/* T3 Code Model Override Toggle */}
          {launcherId === "t3code" && (
            <div
              className="rounded-xl p-2.5 border space-y-2"
              style={{
                background: "var(--collie-glass-subtle)",
                borderColor: "var(--collie-border)",
              }}
            >
              <button
                type="button"
                onClick={() => setOverrideModel((v) => !v)}
                className="w-full flex items-center justify-between text-left"
              >
                <span className="font-medium">
                  {overrideModel
                    ? "本次临时指定模型参数"
                    : "继承 T3 Code 项目默认模型"}
                </span>
                <span
                  className="inline-flex items-center gap-1 text-[11px]"
                  style={{ color: "var(--collie-accent-text)" }}
                >
                  {overrideModel ? "收起" : "临时切换模型"}
                  {overrideModel ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </span>
              </button>

              {overrideModel && (
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <input
                    type="text"
                    value={provider}
                    onChange={(e) => setProvider(e.target.value)}
                    placeholder="provider (可选)"
                    className="glass-input h-8 px-2 rounded-lg text-xs"
                  />
                  <input
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="model (可选)"
                    className="glass-input h-8 px-2 rounded-lg text-xs"
                  />
                  <input
                    type="text"
                    value={modelOption}
                    onChange={(e) => setModelOption(e.target.value)}
                    placeholder="option (可选)"
                    className="glass-input h-8 px-2 rounded-lg text-xs"
                  />
                </div>
              )}
            </div>
          )}

          {/* Base Branch (Live Searchable Dropdown) */}
          <div className="space-y-1" ref={branchBoxRef}>
            <div className="flex items-center justify-between">
              <label
                className="font-medium"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                基准分支（母分支）
              </label>
              <span
                className="text-[11px]"
                style={{ color: "var(--collie-text-muted)" }}
              >
                {inspectingGit
                  ? "正在读取分支..."
                  : gitStatus?.isGitRepo
                  ? `已读取 ${branches.length} 个分支`
                  : "可手动输入"}
              </span>
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setBranchDropdownOpen((v) => !v)}
                className="glass-input w-full h-9 px-2.5 rounded-xl flex items-center justify-between gap-2 text-left font-mono text-xs"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <GitBranch className="w-3.5 h-3.5 shrink-0 opacity-70" />
                  <span className="truncate">{baseBranch}</span>
                </span>
                <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
              </button>

              {branchDropdownOpen && (
                <div className="glass-popover absolute left-0 right-0 top-10 rounded-xl p-2 z-30 space-y-1.5">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 opacity-60" />
                    <input
                      type="text"
                      value={branchSearch}
                      onChange={(e) => setBranchSearch(e.target.value)}
                      placeholder="搜索本地/远端分支，或直接输入分支名..."
                      autoFocus
                      className="glass-input w-full h-8 pl-8 pr-2.5 rounded-lg text-xs font-mono"
                    />
                  </div>
                  <div className="max-h-44 overflow-y-auto collie-scroll space-y-0.5">
                    {filteredBranches.map((br) => (
                      <button
                        key={br.name}
                        type="button"
                        onClick={() => {
                          setBaseBranch(br.name);
                          setBranchDropdownOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-left font-mono text-xs transition-colors"
                        style={{
                          background:
                            baseBranch === br.name
                              ? "var(--collie-accent-soft)"
                              : "transparent",
                          color:
                            baseBranch === br.name
                              ? "var(--collie-accent-text)"
                              : "var(--collie-text-primary)",
                        }}
                      >
                        <span className="truncate">{br.name}</span>
                        <span
                          className="font-sans text-[10px] shrink-0"
                          style={{ color: "var(--collie-text-muted)" }}
                        >
                          {br.isCurrent
                            ? "当前"
                            : br.isRemote
                            ? "远端"
                            : "本地"}
                        </span>
                      </button>
                    ))}
                    {branchSearch.trim() &&
                      !filteredBranches.some(
                        (b) => b.name === branchSearch.trim()
                      ) && (
                        <button
                          type="button"
                          onClick={() => {
                            setBaseBranch(branchSearch.trim());
                            setBranchDropdownOpen(false);
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs"
                          style={{ color: "var(--collie-accent-text)" }}
                        >
                          使用自定义基准分支：{branchSearch.trim()}
                        </button>
                      )}
                  </div>
                </div>
              )}
            </div>

            <label className="inline-flex items-center gap-2 pt-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={fetchFirst}
                onChange={(e) => setFetchFirst(e.target.checked)}
                className="rounded accent-[var(--collie-accent)]"
              />
              <span>切分支前先 git fetch origin 拉取最新代码</span>
            </label>
          </div>

          {/* New Branch Name */}
          <div className="space-y-1">
            <label
              className="block font-medium"
              style={{ color: "var(--collie-text-secondary)" }}
            >
              新分支名
            </label>
            <input
              type="text"
              value={newBranch}
              onChange={(e) => setNewBranch(e.target.value)}
              className="glass-input w-full h-9 px-2.5 rounded-xl font-mono text-xs"
            />
          </div>

          {/* Workspace Mode */}
          <div className="space-y-1.5">
            <label
              className="block font-medium"
              style={{ color: "var(--collie-text-secondary)" }}
            >
              工作区模式
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setWorkspaceMode("worktree")}
                className="p-2.5 rounded-xl border text-left transition-colors"
                style={{
                  background:
                    workspaceMode === "worktree"
                      ? "var(--collie-accent-soft)"
                      : "var(--collie-glass-subtle)",
                  borderColor:
                    workspaceMode === "worktree"
                      ? "var(--collie-accent)"
                      : "var(--collie-border)",
                }}
              >
                <div className="font-medium">独立 Worktree（推荐）</div>
                <div
                  className="text-[11px] mt-0.5"
                  style={{ color: "var(--collie-text-muted)" }}
                >
                  多任务并行隔离，不碰主目录
                </div>
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceMode("current")}
                className="p-2.5 rounded-xl border text-left transition-colors"
                style={{
                  background:
                    workspaceMode === "current"
                      ? "var(--collie-accent-soft)"
                      : "var(--collie-glass-subtle)",
                  borderColor:
                    workspaceMode === "current"
                      ? "var(--collie-accent)"
                      : "var(--collie-border)",
                }}
              >
                <div className="font-medium">当前目录切分支</div>
                <div
                  className="text-[11px] mt-0.5"
                  style={{ color: "var(--collie-text-muted)" }}
                >
                  直接在主工作区切换分支
                </div>
              </button>
            </div>

            {showDirtyWarning && (
              <div
                className="rounded-xl p-2.5 border flex items-start gap-2"
                style={{
                  background: "var(--collie-danger-soft)",
                  borderColor: "rgba(220, 38, 38, 0.3)",
                  color: "var(--collie-danger)",
                }}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  当前主目录存在未提交改动（working tree dirty），直接切分支可能失败或污染改动，建议改用「独立 Worktree」。
                </span>
              </div>
            )}
          </div>

          {/* Optional User Note */}
          <div className="space-y-1">
            <label
              className="block font-medium"
              style={{ color: "var(--collie-text-secondary)" }}
            >
              补充指令（可选）
            </label>
            <input
              type="text"
              value={userNote}
              onChange={(e) => setUserNote(e.target.value)}
              placeholder="例如：先核查缓存 key 逻辑并补单测，再给改动方案"
              className="glass-input w-full h-9 px-2.5 rounded-xl text-xs"
            />
          </div>

          {/* Auto move to in-progress */}
          {inProgressList && currentList?.id !== inProgressList.id && (
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoMoveInProgress}
                onChange={(e) => setAutoMoveInProgress(e.target.checked)}
                className="rounded accent-[var(--collie-accent)]"
              />
              <span>启动后自动移到「{inProgressList.title}」列</span>
            </label>
          )}
        </div>

        {/* Footer */}
        <div
          className="px-4 py-3 border-t flex items-center justify-end gap-2"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <button
            type="button"
            onClick={closeLaunchModal}
            className="glass-pill h-8 px-3.5 rounded-xl text-xs font-medium"
          >
            取消
          </button>
          <button
            type="button"
            disabled={submitting || missingRepoPath || !newBranch.trim()}
            onClick={() => void handleLaunch()}
            className="glass-btn-primary h-8 px-4 rounded-xl text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" strokeWidth={2} />
            {submitting ? "正在启动..." : "立即启动"}
          </button>
        </div>
      </div>
    </div>
  );
}
