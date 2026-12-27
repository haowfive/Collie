import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  AtSign,
  Bot,
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  GitBranch,
  Play,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../services/bridge";
import { useCollieStore } from "../stores/useCollieStore";
import type { IssueItem, MergeRequestItem, NoteItem } from "../types/collie";
import {
  findPrimaryListForIssue,
  formatDurationSeconds,
  formatRelativeTime,
  getEffectiveMrReviewLabels,
  getVisibleBoardLists,
} from "../utils/boardHelpers";
import { LabelChip, ThreadStatusBadge, UserAvatar } from "./CollieMark";

const imageCache = new Map<string, string>();
const QUICK_DURATIONS = ["30m", "1h", "1.5h", "2h"];

function shouldProxyImage(src: string): boolean {
  if (!src) return false;
  if (src.startsWith("data:") || src.startsWith("blob:")) return false;
  return src.startsWith("/uploads/") || src.includes("/uploads/");
}

function ProxiedImage({
  projectId,
  src,
  alt,
}: {
  projectId: string;
  src?: string;
  alt?: string;
}) {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (!src) return null;
    if (!shouldProxyImage(src)) return src;
    return imageCache.get(`${projectId}:${src}`) ?? null;
  });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!src || !shouldProxyImage(src)) {
      setResolvedSrc(src ?? null);
      return;
    }
    const cacheKey = `${projectId}:${src}`;
    const cached = imageCache.get(cacheKey);
    if (cached) {
      setResolvedSrc(cached);
      return;
    }

    let cancelled = false;
    api
      .proxyGitlabImage(projectId, src)
      .then((dataUrl) => {
        if (!cancelled) {
          imageCache.set(cacheKey, dataUrl);
          setResolvedSrc(dataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, src]);

  if (failed) {
    return (
      <span
        className="inline-block px-2.5 py-1.5 rounded-lg text-[12.5px] border"
        style={{
          borderColor: "var(--collie-border)",
          color: "var(--collie-text-muted)",
        }}
      >
        图片加载失败：{alt || src}
      </span>
    );
  }

  if (!resolvedSrc) {
    return (
      <span
        className="inline-block h-24 w-48 rounded-lg"
        style={{ background: "var(--collie-glass-subtle)" }}
      />
    );
  }

  return <img src={resolvedSrc} alt={alt || ""} loading="lazy" />;
}

export function DetailDrawer() {
  const selectedItem = useCollieStore((s) => s.selectedItem);
  const settings = useCollieStore((s) => s.settings);
  const overview = useCollieStore((s) => s.overview);
  const snapshots = useCollieStore((s) => s.snapshots);
  const activeBoardIds = useCollieStore((s) => s.activeBoardIds);

  const closeDetail = useCollieStore((s) => s.closeDetail);
  const openLaunchModal = useCollieStore((s) => s.openLaunchModal);
  const logSpentTime = useCollieStore((s) => s.logSpentTime);
  const moveIssue = useCollieStore((s) => s.moveIssue);
  const markTodoDone = useCollieStore((s) => s.markTodoDone);
  const updateLinkedThread = useCollieStore((s) => s.updateLinkedThread);
  const incrementNoteCount = useCollieStore((s) => s.incrementNoteCount);
  const showToast = useCollieStore((s) => s.showToast);

  const [isWide, setIsWide] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1360 : false
  );
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [submittingReply, setSubmittingReply] = useState(false);
  const [followupText, setFollowupText] = useState("");
  const [sendingFollowup, setSendingFollowup] = useState(false);
  const [refreshingThread, setRefreshingThread] = useState(false);
  const [threadMenuOpen, setThreadMenuOpen] = useState(false);
  const [cleaningWorktree, setCleaningWorktree] = useState(false);
  const [loggingDuration, setLoggingDuration] = useState<string | null>(null);
  const threadMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1360px)");
    const onChange = () => setIsWide(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (
        threadMenuRef.current &&
        !threadMenuRef.current.contains(e.target as Node)
      ) {
        setThreadMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const project = useMemo(
    () =>
      selectedItem
        ? settings?.projects.find((p) => p.id === selectedItem.projectId) ?? null
        : null,
    [selectedItem, settings]
  );

  const snapshot = selectedItem ? snapshots[selectedItem.projectId] ?? null : null;

  const issue: IssueItem | null = useMemo(() => {
    if (!selectedItem || selectedItem.kind !== "issue" || !snapshot) return null;
    return snapshot.issues.find((i) => i.iid === selectedItem.iid) ?? null;
  }, [selectedItem, snapshot]);

  const mr: MergeRequestItem | null = useMemo(() => {
    if (!selectedItem || selectedItem.kind !== "mr" || !snapshot) return null;
    return snapshot.mergeRequests.find((m) => m.iid === selectedItem.iid) ?? null;
  }, [selectedItem, snapshot]);

  const activeBoard = useMemo(() => {
    if (!snapshot || !selectedItem) return null;
    const bid = activeBoardIds[selectedItem.projectId] ?? snapshot.activeBoardId;
    return snapshot.boards.find((b) => b.id === bid) ?? snapshot.boards[0] ?? null;
  }, [snapshot, selectedItem, activeBoardIds]);

  const currentBoardList = useMemo(() => {
    if (!issue || !activeBoard) return null;
    return findPrimaryListForIssue(activeBoard, issue);
  }, [issue, activeBoard]);

  useEffect(() => {
    if (!selectedItem) return;
    let cancelled = false;
    setLoadingNotes(true);
    setNotes([]);
    setReplyText("");
    setFollowupText("");

    const loader =
      selectedItem.kind === "issue"
        ? api.getIssueNotes(selectedItem.projectId, selectedItem.iid)
        : api.getMrNotes(selectedItem.projectId, selectedItem.iid);

    loader
      .then((list) => {
        if (!cancelled) setNotes(list);
      })
      .catch(() => {
        if (!cancelled) setNotes([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingNotes(false);
      });

    if (selectedItem.kind === "issue") {
      api
        .refreshLinkedThread(selectedItem.projectId, selectedItem.iid)
        .then((thread) => {
          if (!cancelled && thread) {
            updateLinkedThread(selectedItem.projectId, selectedItem.iid, thread);
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [
    selectedItem?.kind,
    selectedItem?.projectId,
    selectedItem?.iid,
    updateLinkedThread,
  ]);

  if (!selectedItem) return null;

  const isDocked = isWide;
  const target = issue ?? mr;
  const targetTypeName = selectedItem.kind === "mr" ? "MergeRequest" : "Issue";
  const matchingTodos = (overview?.todos ?? []).filter(
    (t) =>
      t.targetType === targetTypeName &&
      t.targetIid === selectedItem.iid &&
      (t.projectId === selectedItem.projectId ||
        (project != null && t.remoteProjectId === project.remoteProjectId))
  );
  const fallbackTodoId = selectedItem.todoId ?? target?.todoId ?? null;
  const pendingTodoRefs: Array<{ accountId: string; id: number }> =
    matchingTodos.length > 0
      ? matchingTodos.map((t) => ({ accountId: t.accountId, id: t.id }))
      : fallbackTodoId && project
        ? [{ accountId: project.accountId, id: fallbackTodoId }]
        : [];
  const hasPendingMention = pendingTodoRefs.length > 0;
  const offline = Boolean(snapshot?.offline);
  const markdownComponents = {
    img: ({ src, alt }: { src?: string; alt?: string }) => (
      <ProxiedImage projectId={selectedItem.projectId} src={src} alt={alt} />
    ),
    a: ({
      href,
      children,
    }: {
      href?: string;
      children?: React.ReactNode;
    }) => (
      <a
        href={href}
        onClick={(e) => {
          if (href) {
            e.preventDefault();
            void api.openExternalUrl(href);
          }
        }}
      >
        {children}
      </a>
    ),
  };

  const dismissAllMentionsForItem = async (silent = false) => {
    for (let i = 0; i < pendingTodoRefs.length; i += 1) {
      const ref = pendingTodoRefs[i];
      await markTodoDone(ref.accountId, ref.id, {
        silent: silent || i < pendingTodoRefs.length - 1,
      });
    }
  };

  const handleSubmitReply = async () => {
    const body = replyText.trim();
    if (!body || submittingReply) return;
    setSubmittingReply(true);
    try {
      const created =
        selectedItem.kind === "issue"
          ? await api.addIssueNote(selectedItem.projectId, selectedItem.iid, body)
          : await api.addMrNote(selectedItem.projectId, selectedItem.iid, body);
      setNotes((prev) => [...prev, created]);
      setReplyText("");
      incrementNoteCount(selectedItem.kind, selectedItem.projectId, selectedItem.iid);
      if (hasPendingMention) {
        await dismissAllMentionsForItem(true);
      }
      showToast("评论已发送", "success");
    } catch (err) {
      showToast(
        `发送评论失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    } finally {
      setSubmittingReply(false);
    }
  };

  const handleSendFollowup = async () => {
    const msg = followupText.trim();
    if (!msg || !issue || sendingFollowup) return;
    setSendingFollowup(true);
    try {
      const updated = await api.sendThreadFollowup(
        issue.projectId,
        issue.iid,
        msg
      );
      updateLinkedThread(issue.projectId, issue.iid, updated);
      setFollowupText("");
      showToast("已发送续聊指令到 T3 Code 会话", "success");
    } catch (err) {
      showToast(
        `续聊失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    } finally {
      setSendingFollowup(false);
    }
  };

  const handleRefreshThread = async () => {
    if (!issue || refreshingThread) return;
    setRefreshingThread(true);
    try {
      const updated = await api.refreshLinkedThread(issue.projectId, issue.iid);
      updateLinkedThread(issue.projectId, issue.iid, updated);
    } finally {
      setRefreshingThread(false);
    }
  };

  const handleCleanupWorktree = async () => {
    if (!issue || cleaningWorktree) return;
    setCleaningWorktree(true);
    try {
      await api.cleanupCollieWorktree(issue.projectId, issue.iid);
      if (issue.linkedThread) {
        updateLinkedThread(issue.projectId, issue.iid, {
          ...issue.linkedThread,
          worktreePath: null,
          managedByCollie: false,
        });
      }
      showToast("已清理 Collie 托管 Worktree", "success");
    } catch (err) {
      showToast(
        `清理失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    } finally {
      setCleaningWorktree(false);
    }
  };

  const handleQuickLogTime = async (dur: string) => {
    if (!issue || loggingDuration) return;
    setLoggingDuration(dur);
    try {
      await logSpentTime(issue.projectId, issue.iid, dur);
    } finally {
      setLoggingDuration(null);
    }
  };

  const drawerContent = (
    <aside
      className={`h-full flex flex-col border-l select-text ${
        isDocked ? "w-[460px] shrink-0" : "w-[480px] max-w-[92vw]"
      }`}
      style={{
        background: "var(--collie-shell-bg)",
        borderColor: "var(--collie-border)",
        boxShadow: isDocked ? "none" : "var(--collie-shadow-lg)",
      }}
    >
      {/* Header */}
      <div
        className="px-6 py-5 border-b flex items-start justify-between gap-3 shrink-0"
        style={{ borderColor: "var(--collie-border)" }}
      >
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 collie-mono-meta">
            <span className="truncate font-sans text-[12px] font-medium" style={{ color: "var(--collie-text-secondary)" }}>
              {project?.name ?? target?.projectName ?? ""}
            </span>
            <span>·</span>
            <span>
              {selectedItem.kind === "mr" ? "!" : "#"}
              {selectedItem.iid}
            </span>
            {target && (
              <>
                <span>·</span>
                <span
                  style={{
                    color:
                      target.state === "closed"
                        ? "var(--collie-success)"
                        : "var(--collie-text-muted)",
                  }}
                >
                  {target.state}
                </span>
              </>
            )}
          </div>
          <h2 className="text-[16px] font-semibold leading-[1.45] tracking-[-0.01em]">
            {target?.title ?? "正在加载详情"}
          </h2>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {target?.webUrl && (
            <button
              type="button"
              onClick={() => void api.openExternalUrl(target.webUrl)}
              className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
              title="在浏览器打开原文"
              aria-label="在浏览器打开原文"
            >
              <ExternalLink className="w-4 h-4" strokeWidth={1.6} />
            </button>
          )}
          <button
            type="button"
            onClick={closeDetail}
            className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
            title="关闭 (Esc)"
            aria-label="关闭"
          >
            <X className="w-4 h-4" strokeWidth={1.6} />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto collie-scroll px-6 py-5 space-y-6">
        {!target ? (
          <div
            className="py-14 text-center text-[13.5px]"
            style={{ color: "var(--collie-text-muted)" }}
          >
            正在同步详情
          </div>
        ) : (
          <>
            {/* Open Metadata Block */}
            <div
              className="pb-5 border-b space-y-3.5 text-[13.5px]"
              style={{ borderColor: "var(--collie-border)" }}
            >
              {target.labels.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {mr &&
                    getEffectiveMrReviewLabels(mr, project).map((lbl) => (
                      <LabelChip key={`rev-${lbl.name}`} label={lbl} />
                    ))}
                  {target.labels
                    .filter(
                      (l) =>
                        !mr ||
                        !getEffectiveMrReviewLabels(mr, project).some(
                          (r) => r.name === l.name
                        )
                    )
                    .map((lbl) => (
                      <LabelChip key={lbl.name} label={lbl} compact />
                    ))}
                </div>
              )}

              <div
                className="grid grid-cols-2 gap-3 text-[13px]"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span style={{ color: "var(--collie-text-muted)" }}>指派</span>
                  {target.assignees.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <UserAvatar user={target.assignees[0]} size="xs" />
                      <span className="truncate">
                        {target.assignees.map((a) => a.name).join("、")}
                      </span>
                    </span>
                  ) : (
                    <span style={{ color: "var(--collie-text-muted)" }}>未指派</span>
                  )}
                </div>

                {issue && (
                  <div className="flex items-center gap-2 min-w-0">
                    <span style={{ color: "var(--collie-text-muted)" }}>迭代</span>
                    <span className="truncate">
                      {issue.milestone?.title ?? "无"}
                    </span>
                  </div>
                )}

                {mr && (
                  <div className="col-span-2 flex items-center gap-2 collie-mono-meta">
                    <GitBranch className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                    <span className="truncate">
                      {mr.sourceBranch} → {mr.targetBranch}
                    </span>
                    {mr.hasConflicts && (
                      <span
                        className="ml-auto inline-flex items-center gap-1 font-sans text-[12px] font-medium"
                        style={{ color: "var(--collie-danger)" }}
                      >
                        <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.6} />
                        冲突
                      </span>
                    )}
                  </div>
                )}
              </div>

              {issue && activeBoard && !offline && (
                <div className="flex items-center justify-between gap-2 text-[13px]">
                  <span style={{ color: "var(--collie-text-muted)" }}>看板列</span>
                  <select
                    value={currentBoardList?.id ?? ""}
                    onChange={(e) => {
                      if (currentBoardList && e.target.value) {
                        void moveIssue(
                          issue.projectId,
                          issue.iid,
                          activeBoard.id,
                          currentBoardList.id,
                          e.target.value
                        );
                      }
                    }}
                    className="glass-input h-8 px-2.5 rounded-lg text-[13px]"
                  >
                    {getVisibleBoardLists(activeBoard).map((list) => (
                      <option key={list.id} value={list.id}>
                        {list.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {issue && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <div className="flex items-center gap-1.5">
                    <Clock
                      className="w-4 h-4"
                      strokeWidth={1.6}
                      style={{
                        color:
                          issue.timeStats.totalTimeSpent === 0
                            ? "var(--collie-warning)"
                            : "var(--collie-text-muted)",
                      }}
                    />
                    <span style={{ color: "var(--collie-text-muted)" }}>工时</span>
                    <span className="collie-mono-meta" style={{ color: "var(--collie-text-primary)", fontWeight: 500 }}>
                      {issue.timeStats.humanTotalTimeSpent ||
                        formatDurationSeconds(issue.timeStats.totalTimeSpent)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {QUICK_DURATIONS.map((dur) => (
                      <button
                        key={dur}
                        type="button"
                        disabled={offline || loggingDuration !== null}
                        onClick={() => void handleQuickLogTime(dur)}
                        className="collie-ghost h-7 px-2 rounded-lg collie-mono-meta"
                        style={{ color: "var(--collie-text-secondary)" }}
                      >
                        +{dur}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* T3 Code Linked Thread */}
            {issue && (
              <div
                className="rounded-xl p-4 space-y-3"
                style={{ background: "var(--collie-glass-subtle)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bot
                      className="w-4 h-4"
                      strokeWidth={1.6}
                      style={{ color: "var(--collie-accent)" }}
                    />
                    <span className="text-[13.5px] font-semibold">
                      T3 Code 会话
                    </span>
                    {issue.linkedThread && (
                      <ThreadStatusBadge thread={issue.linkedThread} compact />
                    )}
                  </div>
                  {issue.linkedThread && (
                    <button
                      type="button"
                      onClick={() => void handleRefreshThread()}
                      disabled={refreshingThread}
                      className="collie-ghost w-7 h-7 rounded-lg flex items-center justify-center"
                      title="刷新会话状态"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${refreshingThread ? "animate-spin" : ""}`}
                        strokeWidth={1.6}
                      />
                    </button>
                  )}
                </div>

                {issue.linkedThread ? (
                  <>
                    <div className="collie-mono-meta flex flex-wrap items-center gap-2">
                      {issue.linkedThread.branchName && (
                        <span className="inline-flex items-center gap-1">
                          <GitBranch className="w-3.5 h-3.5" strokeWidth={1.6} />
                          {issue.linkedThread.branchName}
                        </span>
                      )}
                      {issue.linkedThread.updatedAt && (
                        <span>
                          · {formatRelativeTime(issue.linkedThread.updatedAt)}
                        </span>
                      )}
                    </div>

                    {issue.linkedThread.lastReply && (
                      <div
                        className="rounded-lg p-3 text-[13.5px] leading-[1.6]"
                        style={{
                          background: "var(--collie-glass-strong)",
                          color: "var(--collie-text-secondary)",
                        }}
                      >
                        {issue.linkedThread.lastReply}
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={followupText}
                        onChange={(e) => setFollowupText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            void handleSendFollowup();
                          }
                        }}
                        placeholder="向关联会话发续聊指令"
                        className="glass-input flex-1 h-9 px-3 rounded-lg text-[13.5px]"
                      />
                      <button
                        type="button"
                        disabled={!followupText.trim() || sendingFollowup}
                        onClick={() => void handleSendFollowup()}
                        className="glass-btn-primary h-9 px-3 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        <Send className="w-3.5 h-3.5" strokeWidth={1.6} />
                        续聊
                      </button>
                    </div>

                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          void api
                            .openInT3Code(issue.linkedThread!.repoPath)
                            .then(() => showToast("已在 T3 Code 中打开", "info"))
                        }
                        className="glass-btn-primary flex-1 h-9 px-3 rounded-lg text-[13.5px] font-medium inline-flex items-center justify-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" strokeWidth={1.6} />
                        打开 T3 Code
                      </button>

                      <div className="relative" ref={threadMenuRef}>
                        <button
                          type="button"
                          onClick={() => setThreadMenuOpen((v) => !v)}
                          className="glass-pill h-9 px-2.5 rounded-lg inline-flex items-center justify-center"
                          title="更多会话操作"
                        >
                          <ChevronDown className="w-4 h-4" strokeWidth={1.6} />
                        </button>
                        {threadMenuOpen && (
                          <div className="glass-popover absolute right-0 top-10 w-36 rounded-xl p-1.5 z-30">
                            <button
                              type="button"
                              onClick={() => {
                                setThreadMenuOpen(false);
                                openLaunchModal({
                                  projectId: issue.projectId,
                                  issueIid: issue.iid,
                                  boardId: activeBoard?.id,
                                  fromListId: currentBoardList?.id,
                                });
                              }}
                              className="collie-ghost w-full px-2.5 py-2 rounded-lg text-[13px] text-left flex items-center gap-1.5"
                              style={{ color: "var(--collie-text-primary)" }}
                            >
                              <Plus className="w-3.5 h-3.5" strokeWidth={1.6} />
                              新建会话
                            </button>
                          </div>
                        )}
                      </div>

                      {issue.linkedThread.managedByCollie &&
                        issue.linkedThread.worktreePath &&
                        issue.state === "closed" && (
                          <button
                            type="button"
                            disabled={cleaningWorktree}
                            onClick={() => void handleCleanupWorktree()}
                            className="glass-pill h-9 px-3 rounded-lg text-[13px] inline-flex items-center gap-1.5"
                            style={{ color: "var(--collie-danger)" }}
                            title={issue.linkedThread.worktreePath}
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                            清理
                          </button>
                        )}
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-between gap-3">
                    <span
                      className="text-[13px]"
                      style={{ color: "var(--collie-text-secondary)" }}
                    >
                      尚未关联会话
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        openLaunchModal({
                          projectId: issue.projectId,
                          issueIid: issue.iid,
                          boardId: activeBoard?.id,
                          fromListId: currentBoardList?.id,
                        })
                      }
                      className="glass-btn-primary h-8 px-3.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Play className="w-3.5 h-3.5" strokeWidth={1.6} />
                      去处理
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Description Markdown */}
            <div className="space-y-2">
              <h3
                className="text-[13.5px] font-semibold"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                需求说明
              </h3>
              {target.description?.trim() ? (
                <div className="collie-markdown">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={markdownComponents}
                  >
                    {target.description}
                  </ReactMarkdown>
                </div>
              ) : (
                <p
                  className="text-[13.5px]"
                  style={{ color: "var(--collie-text-muted)" }}
                >
                  暂无描述
                </p>
              )}
            </div>

            {/* Comments Timeline */}
            <div
              className="space-y-3 pt-5 border-t"
              style={{ borderColor: "var(--collie-border)" }}
            >
              <div className="flex items-baseline gap-2">
                <h3
                  className="text-[13.5px] font-semibold"
                  style={{ color: "var(--collie-text-secondary)" }}
                >
                  评论
                </h3>
                <span className="collie-mono-meta">
                  {notes.filter((n) => !n.system).length}
                </span>
              </div>

              {loadingNotes ? (
                <div
                  className="py-5 text-center text-[13.5px]"
                  style={{ color: "var(--collie-text-muted)" }}
                >
                  正在加载评论
                </div>
              ) : notes.length === 0 ? (
                <div
                  className="py-5 text-center text-[13.5px]"
                  style={{ color: "var(--collie-text-muted)" }}
                >
                  暂无评论
                </div>
              ) : (
                <div
                  className="divide-y"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  {notes.map((note) =>
                    note.system ? (
                      <div
                        key={note.id}
                        className="py-2.5 collie-mono-meta"
                        style={{ borderColor: "var(--collie-border)" }}
                      >
                        {note.author?.name ?? "系统"} {note.body} ·{" "}
                        {formatRelativeTime(note.createdAt)}
                      </div>
                    ) : (
                      <div
                        key={note.id}
                        className="py-4 space-y-2"
                        style={{ borderColor: "var(--collie-border)" }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 text-[13px] font-medium">
                            <UserAvatar user={note.author} size="xs" />
                            {note.author?.name ?? "未知用户"}
                          </span>
                          <span className="collie-mono-meta">
                            {formatRelativeTime(note.createdAt)}
                          </span>
                        </div>
                        <div className="collie-markdown">
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            components={markdownComponents}
                          >
                            {note.body}
                          </ReactMarkdown>
                        </div>
                      </div>
                    )
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Bottom Reply Footer */}
      {target && (
        <div
          className="px-6 py-4 border-t space-y-3 shrink-0"
          style={{
            borderColor: "var(--collie-border)",
            background: "var(--collie-shell-bg)",
          }}
        >
          <textarea
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSubmitReply();
              }
            }}
            rows={2}
            disabled={offline}
            placeholder={offline ? "当前源暂不可用" : "回复评论（⌘+Enter 发送）"}
            className="glass-input w-full rounded-xl px-3.5 py-2.5 text-[13.5px] leading-[1.55] resize-none"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {hasPendingMention && (
                <button
                  type="button"
                  disabled={offline}
                  onClick={() => void dismissAllMentionsForItem(false)}
                  className="collie-ghost h-8 px-2.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1"
                  style={{ color: "var(--collie-danger)" }}
                >
                  <AtSign className="w-3.5 h-3.5" strokeWidth={1.6} />
                  消除 @我
                </button>
              )}
              <button
                type="button"
                onClick={() => void api.openExternalUrl(target.webUrl)}
                className="collie-ghost h-8 px-2.5 rounded-lg text-[13px] inline-flex items-center gap-1"
              >
                <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} />
                原文
              </button>
            </div>

            <button
              type="button"
              disabled={offline || !replyText.trim() || submittingReply}
              onClick={() => void handleSubmitReply()}
              className="glass-btn-primary h-8 px-4 rounded-lg text-[13.5px] font-medium inline-flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" strokeWidth={1.6} />
              {submittingReply ? "发送中" : "回复"}
            </button>
          </div>
        </div>
      )}
    </aside>
  );

  if (isDocked) {
    return drawerContent;
  }

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end"
      style={{ background: "var(--collie-backdrop)" }}
      onClick={closeDetail}
    >
      <div className="h-full" onClick={(e) => e.stopPropagation()}>
        {drawerContent}
      </div>
    </div>
  );
}
