import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  AtSign,
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  GitBranch,
  GitMerge,
  Loader2,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../services/bridge";
import { useCollieStore } from "../stores/useCollieStore";
import type {
  IssueItem,
  MergeRequestItem,
  MilestoneInfo,
  NoteItem,
  UserRef,
} from "../types/collie";
import {
  buildSpentDuration,
  findPrimaryListForIssue,
  formatDurationSeconds,
  formatRelativeTime,
  getEffectiveMrReviewLabels,
  getMrReviewActionState,
  getVisibleBoardLists,
  type TimeUnit,
} from "../utils/boardHelpers";
import { LabelChip, UserAvatar } from "./CollieMark";

const imageCache = new Map<string, string>();
const QUICK_DURATIONS = ["30m", "1h", "2h", "4h"];
const TIME_UNIT_OPTIONS: Array<{
  value: TimeUnit;
  label: string;
  hint: string;
}> = [
  { value: "m", label: "分钟", hint: "m" },
  { value: "h", label: "小时", hint: "h" },
  { value: "d", label: "天", hint: "d · 8h" },
];
type DetailMenu = "assignee" | "milestone" | "boardList" | "timeUnit";

function getBoardListDotColor(
  listType: "backlog" | "label" | "milestone" | "assignee" | "closed",
  color?: string | null
): string {
  if (color) return color;
  if (listType === "closed") return "#16a34a";
  if (listType === "backlog") return "#94a3b8";
  return "#4f46e5";
}
const DRAWER_WIDTH_STORAGE_KEY = "collie.detailDrawerWidth";
const DEFAULT_DRAWER_WIDTH = 480;
const MIN_DRAWER_WIDTH = 360;
const MAX_DRAWER_WIDTH = 960;

function readSavedDrawerWidth(): number {
  if (typeof window === "undefined") return DEFAULT_DRAWER_WIDTH;
  try {
    const raw = window.localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= MIN_DRAWER_WIDTH) {
      return Math.min(parsed, MAX_DRAWER_WIDTH);
    }
  } catch {
    // ignore storage failures
  }
  return DEFAULT_DRAWER_WIDTH;
}

function clampDrawerWidth(width: number, isDocked: boolean): number {
  const viewportLimit =
    typeof window !== "undefined"
      ? Math.max(MIN_DRAWER_WIDTH, window.innerWidth - (isDocked ? 360 : 48))
      : MAX_DRAWER_WIDTH;
  const maxAllowed = Math.min(MAX_DRAWER_WIDTH, viewportLimit);
  return Math.max(MIN_DRAWER_WIDTH, Math.min(Math.round(width), maxAllowed));
}

function shouldProxyImage(src: string): boolean {
  if (!src) return false;
  if (src.startsWith("data:") || src.startsWith("blob:")) return false;
  return src.startsWith("/uploads/") || src.includes("/uploads/");
}

function ProxiedImage({
  projectId,
  src,
  alt,
  onPreview,
}: {
  projectId: string;
  src?: string;
  alt?: string;
  onPreview?: (preview: { src: string; alt: string }) => void;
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

  return (
    <img
      src={resolvedSrc}
      alt={alt || ""}
      loading="lazy"
      title="点击放大查看"
      onClick={(e) => {
        if (!onPreview) return;
        e.preventDefault();
        e.stopPropagation();
        onPreview({ src: resolvedSrc, alt: alt || "" });
      }}
    />
  );
}

export function DetailDrawer() {
  const selectedItem = useCollieStore((s) => s.selectedItem);
  const settings = useCollieStore((s) => s.settings);
  const overview = useCollieStore((s) => s.overview);
  const snapshots = useCollieStore((s) => s.snapshots);
  const activeBoardIds = useCollieStore((s) => s.activeBoardIds);

  const closeDetail = useCollieStore((s) => s.closeDetail);
  const logSpentTime = useCollieStore((s) => s.logSpentTime);
  const mergeMergeRequest = useCollieStore((s) => s.mergeMergeRequest);
  const requestMrAiReview = useCollieStore((s) => s.requestMrAiReview);
  const moveIssue = useCollieStore((s) => s.moveIssue);
  const updateIssueMeta = useCollieStore((s) => s.updateIssueMeta);
  const markTodoDone = useCollieStore((s) => s.markTodoDone);
  const incrementNoteCount = useCollieStore((s) => s.incrementNoteCount);
  const showToast = useCollieStore((s) => s.showToast);

  const [isWide, setIsWide] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1360 : false
  );
  const [drawerWidth, setDrawerWidth] = useState<number>(readSavedDrawerWidth);
  const [resizing, setResizing] = useState(false);
  const drawerWidthRef = useRef(drawerWidth);
  drawerWidthRef.current = drawerWidth;
  const cleanupResizeRef = useRef<(() => void) | null>(null);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [submittingReply, setSubmittingReply] = useState(false);
  const [loggingDuration, setLoggingDuration] = useState<string | null>(null);
  const [customDuration, setCustomDuration] = useState("");
  const [timeUnit, setTimeUnit] = useState<TimeUnit>("h");
  const [confirmMergeOpen, setConfirmMergeOpen] = useState(false);
  const [removeSourceBranch, setRemoveSourceBranch] = useState(false);
  const [squashMerge, setSquashMerge] = useState(false);
  const [merging, setMerging] = useState(false);
  const [requestingReview, setRequestingReview] = useState(false);
  const [fetchedIssue, setFetchedIssue] = useState<IssueItem | null>(null);
  const [fetchedMr, setFetchedMr] = useState<MergeRequestItem | null>(null);
  const [loadingTarget, setLoadingTarget] = useState(false);
  const [targetError, setTargetError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [dismissingMention, setDismissingMention] = useState(false);
  const [openMenu, setOpenMenu] = useState<DetailMenu | null>(null);
  const [assigneeQuery, setAssigneeQuery] = useState("");
  const [updatingMeta, setUpdatingMeta] = useState(false);
  const [previewImage, setPreviewImage] = useState<{
    src: string;
    alt: string;
  } | null>(null);
  const assigneePickerRef = useRef<HTMLDivElement>(null);
  const assigneeSearchRef = useRef<HTMLInputElement>(null);
  const milestonePickerRef = useRef<HTMLDivElement>(null);
  const boardListPickerRef = useRef<HTMLDivElement>(null);
  const timeUnitPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1360px)");
    const onChange = () => setIsWide(mq.matches);
    const onResize = () => {
      setDrawerWidth((w) => clampDrawerWidth(w, mq.matches));
    };
    onChange();
    mq.addEventListener("change", onChange);
    window.addEventListener("resize", onResize);
    return () => {
      mq.removeEventListener("change", onChange);
      window.removeEventListener("resize", onResize);
      cleanupResizeRef.current?.();
    };
  }, []);

  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    cleanupResizeRef.current?.();
    const startX = e.clientX;
    const startWidth = clampDrawerWidth(drawerWidthRef.current, isWide);
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onPointerMove = (moveEvent: PointerEvent) => {
      const delta = startX - moveEvent.clientX;
      const next = clampDrawerWidth(startWidth + delta, isWide);
      drawerWidthRef.current = next;
      setDrawerWidth(next);
    };

    const stopResize = () => {
      cleanupResizeRef.current = null;
      setResizing(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", stopResize);
      window.removeEventListener("pointercancel", stopResize);
      try {
        window.localStorage.setItem(
          DRAWER_WIDTH_STORAGE_KEY,
          String(drawerWidthRef.current)
        );
      } catch {
        // ignore storage failures
      }
    };

    cleanupResizeRef.current = stopResize;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("pointercancel", stopResize);
  };

  const handleResetWidth = () => {
    const next = clampDrawerWidth(DEFAULT_DRAWER_WIDTH, isWide);
    drawerWidthRef.current = next;
    setDrawerWidth(next);
    try {
      window.localStorage.setItem(DRAWER_WIDTH_STORAGE_KEY, String(next));
    } catch {
      // ignore storage failures
    }
  };

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      const targetNode = e.target as Node;
      if (
        openMenu === "assignee" &&
        assigneePickerRef.current &&
        !assigneePickerRef.current.contains(targetNode)
      ) {
        setOpenMenu(null);
      } else if (
        openMenu === "milestone" &&
        milestonePickerRef.current &&
        !milestonePickerRef.current.contains(targetNode)
      ) {
        setOpenMenu(null);
      } else if (
        openMenu === "boardList" &&
        boardListPickerRef.current &&
        !boardListPickerRef.current.contains(targetNode)
      ) {
        setOpenMenu(null);
      } else if (
        openMenu === "timeUnit" &&
        timeUnitPickerRef.current &&
        !timeUnitPickerRef.current.contains(targetNode)
      ) {
        setOpenMenu(null);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [openMenu]);

  useEffect(() => {
    if (openMenu !== "assignee") {
      setAssigneeQuery("");
      return;
    }
    const t = setTimeout(() => assigneeSearchRef.current?.focus(), 20);
    return () => clearTimeout(t);
  }, [openMenu]);

  useEffect(() => {
    if (!previewImage && !openMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (previewImage) {
          setPreviewImage(null);
        } else if (openMenu) {
          setOpenMenu(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewImage, openMenu]);

  const project = useMemo(
    () =>
      selectedItem
        ? settings?.projects.find((p) => p.id === selectedItem.projectId) ?? null
        : null,
    [selectedItem, settings]
  );

  const snapshot = selectedItem ? snapshots[selectedItem.projectId] ?? null : null;

  const snapshotIssue: IssueItem | null = useMemo(() => {
    if (!selectedItem || selectedItem.kind !== "issue" || !snapshot) return null;
    return snapshot.issues.find((i) => i.iid === selectedItem.iid) ?? null;
  }, [selectedItem, snapshot]);

  const snapshotMr: MergeRequestItem | null = useMemo(() => {
    if (!selectedItem || selectedItem.kind !== "mr" || !snapshot) return null;
    return snapshot.mergeRequests.find((m) => m.iid === selectedItem.iid) ?? null;
  }, [selectedItem, snapshot]);

  const issue: IssueItem | null =
    snapshotIssue ??
    (fetchedIssue &&
    selectedItem?.kind === "issue" &&
    fetchedIssue.projectId === selectedItem.projectId &&
    fetchedIssue.iid === selectedItem.iid
      ? fetchedIssue
      : null);

  const mr: MergeRequestItem | null =
    snapshotMr ??
    (fetchedMr &&
    selectedItem?.kind === "mr" &&
    fetchedMr.projectId === selectedItem.projectId &&
    fetchedMr.iid === selectedItem.iid
      ? fetchedMr
      : null);

  const hasSnapshotTarget = Boolean(snapshotIssue || snapshotMr);

  const activeBoard = useMemo(() => {
    if (!snapshot || !selectedItem) return null;
    const bid = activeBoardIds[selectedItem.projectId] ?? snapshot.activeBoardId;
    return snapshot.boards.find((b) => b.id === bid) ?? snapshot.boards[0] ?? null;
  }, [snapshot, selectedItem, activeBoardIds]);

  const availableMembers: UserRef[] = useMemo(() => {
    const map = new Map<number, UserRef>();
    for (const m of snapshot?.members ?? []) {
      map.set(m.id, m);
    }
    for (const a of issue?.assignees ?? []) {
      if (!map.has(a.id)) map.set(a.id, a);
    }
    return Array.from(map.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }, [snapshot?.members, issue?.assignees]);

  const filteredAssigneeMembers = useMemo(() => {
    const q = assigneeQuery.trim().toLowerCase();
    if (!q) return availableMembers;
    return availableMembers.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.username.toLowerCase().includes(q)
    );
  }, [availableMembers, assigneeQuery]);

  const availableMilestones: MilestoneInfo[] = useMemo(() => {
    const list = [...(snapshot?.milestones ?? [])];
    if (
      issue?.milestone &&
      !list.some((m) => m.id === issue.milestone!.id)
    ) {
      list.unshift(issue.milestone);
    }
    return list;
  }, [snapshot?.milestones, issue?.milestone]);

  const currentBoardList = useMemo(() => {
    if (!issue || !activeBoard) return null;
    return findPrimaryListForIssue(activeBoard, issue);
  }, [issue, activeBoard]);

  // On-demand detail fetch for older issues, merged/closed MRs, or todos from unconfigured projects.
  useEffect(() => {
    if (!selectedItem) {
      setFetchedIssue(null);
      setFetchedMr(null);
      setLoadingTarget(false);
      setTargetError(null);
      return;
    }
    if (hasSnapshotTarget) {
      setLoadingTarget(false);
      setTargetError(null);
      return;
    }

    let cancelled = false;
    setFetchedIssue(null);
    setFetchedMr(null);
    setLoadingTarget(true);
    setTargetError(null);

    const req =
      selectedItem.kind === "issue"
        ? api
            .getIssueDetail(selectedItem.projectId, selectedItem.iid)
            .then((item) => {
              if (!cancelled) setFetchedIssue(item);
            })
        : api
            .getMrDetail(selectedItem.projectId, selectedItem.iid)
            .then((item) => {
              if (!cancelled) setFetchedMr(item);
            });

    req
      .catch((err) => {
        if (!cancelled) {
          setTargetError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingTarget(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    selectedItem?.kind,
    selectedItem?.projectId,
    selectedItem?.iid,
    hasSnapshotTarget,
    retryNonce,
  ]);

  useEffect(() => {
    if (!selectedItem) return;
    let cancelled = false;
    setLoadingNotes(true);
    setNotes([]);
    setReplyText("");
    setCustomDuration("");
    setConfirmMergeOpen(false);
    setRemoveSourceBranch(false);
    setSquashMerge(false);
    setOpenMenu(null);
    setPreviewImage(null);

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

    return () => {
      cancelled = true;
    };
  }, [selectedItem?.kind, selectedItem?.projectId, selectedItem?.iid, retryNonce]);

  if (!selectedItem) return null;

  const isDocked = isWide;
  const target = issue ?? mr;
  const displayProjectName =
    project?.name ?? target?.projectName ?? selectedItem.projectName ?? "";
  const displayWebUrl = target?.webUrl ?? selectedItem.webUrl ?? null;
  const targetTypeName = selectedItem.kind === "mr" ? "MergeRequest" : "Issue";
  const matchingTodos = (overview?.todos ?? []).filter(
    (t) =>
      t.targetType === targetTypeName &&
      t.targetIid === selectedItem.iid &&
      (t.projectId === selectedItem.projectId ||
        (project != null && t.remoteProjectId === project.remoteProjectId) ||
        (selectedItem.remoteProjectId != null &&
          t.remoteProjectId === selectedItem.remoteProjectId))
  );
  const fallbackTodoId = selectedItem.todoId ?? target?.todoId ?? null;
  const fallbackAccountId = project?.accountId ?? selectedItem.accountId ?? null;
  const pendingTodoRefs: Array<{ accountId: string; id: number }> =
    matchingTodos.length > 0
      ? matchingTodos.map((t) => ({ accountId: t.accountId, id: t.id }))
      : fallbackTodoId && fallbackAccountId
        ? [{ accountId: fallbackAccountId, id: fallbackTodoId }]
        : [];
  const hasPendingMention = pendingTodoRefs.length > 0;
  const offline = Boolean(snapshot?.offline);
  const markdownComponents = {
    img: ({ src, alt }: { src?: string; alt?: string }) => (
      <ProxiedImage
        projectId={selectedItem.projectId}
        src={src}
        alt={alt}
        onPreview={setPreviewImage}
      />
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

  const dismissAllMentionsForItem = async (
    silent = false,
    closeOnSuccess = false
  ) => {
    if (dismissingMention) return;
    setDismissingMention(true);
    try {
      let allSucceeded = true;
      for (let i = 0; i < pendingTodoRefs.length; i += 1) {
        const ref = pendingTodoRefs[i];
        const ok = await markTodoDone(ref.accountId, ref.id, {
          silent: silent || i < pendingTodoRefs.length - 1,
        });
        if (!ok) allSucceeded = false;
      }
      if (closeOnSuccess && allSucceeded) {
        closeDetail();
      }
    } finally {
      setDismissingMention(false);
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

  const handleToggleAssignee = async (memberId: number) => {
    if (!issue || updatingMeta || offline) return;
    const alreadyAssigned = issue.assignees.some((a) => a.id === memberId);
    const nextIds = alreadyAssigned ? [] : [memberId];
    setUpdatingMeta(true);
    try {
      const updated = await updateIssueMeta({
        projectId: issue.projectId,
        issueIid: issue.iid,
        assigneeIds: nextIds,
      });
      if (updated) {
        if (!snapshotIssue) {
          setFetchedIssue(updated);
        }
        setOpenMenu(null);
      }
    } finally {
      setUpdatingMeta(false);
    }
  };

  const handleClearAssignees = async () => {
    if (!issue || updatingMeta || offline) return;
    setUpdatingMeta(true);
    try {
      const updated = await updateIssueMeta({
        projectId: issue.projectId,
        issueIid: issue.iid,
        assigneeIds: [],
      });
      if (updated && !snapshotIssue) {
        setFetchedIssue(updated);
      }
      setOpenMenu(null);
    } finally {
      setUpdatingMeta(false);
    }
  };

  const handleChangeMilestone = async (milestoneId: number) => {
    if (!issue || updatingMeta || offline) return;
    setOpenMenu(null);
    setUpdatingMeta(true);
    try {
      const updated = await updateIssueMeta({
        projectId: issue.projectId,
        issueIid: issue.iid,
        milestoneId,
      });
      if (updated && !snapshotIssue) {
        setFetchedIssue(updated);
      }
    } finally {
      setUpdatingMeta(false);
    }
  };

  const parsedCustomDuration = buildSpentDuration(customDuration, timeUnit);
  const selectedTimeUnitOption =
    TIME_UNIT_OPTIONS.find((u) => u.value === timeUnit) ?? TIME_UNIT_OPTIONS[1];

  const handleQuickLogTime = async (dur: string, clearCustom = false) => {
    const clean = dur.trim();
    if (!issue || !clean || loggingDuration) return;
    setLoggingDuration(clean);
    try {
      const updated = await logSpentTime(issue.projectId, issue.iid, clean);
      if (updated) {
        if (!snapshotIssue) {
          setFetchedIssue(updated);
        }
        if (clearCustom) {
          setCustomDuration("");
        }
      }
    } finally {
      setLoggingDuration(null);
    }
  };

  const handleConfirmMerge = async () => {
    if (!mr || merging) return;
    setMerging(true);
    try {
      const merged = await mergeMergeRequest(mr.projectId, mr.iid, {
        squash: squashMerge,
        shouldRemoveSourceBranch: removeSourceBranch,
      });
      if (merged) {
        if (!snapshotMr) {
          setFetchedMr(merged);
        }
        setConfirmMergeOpen(false);
      }
    } finally {
      setMerging(false);
    }
  };

  const handleRequestAiReview = async () => {
    if (!mr || requestingReview || offline) return;
    setRequestingReview(true);
    try {
      const updated = await requestMrAiReview(mr.projectId, mr.iid);
      if (updated && !snapshotMr) {
        setFetchedMr(updated);
      }
    } finally {
      setRequestingReview(false);
    }
  };

  const effectiveWidth = clampDrawerWidth(drawerWidth, isDocked);

  const drawerContent = (
    <aside
      className={`relative h-full flex flex-col border-l select-text ${
        isDocked ? "shrink-0" : "max-w-[94vw]"
      }`}
      style={{
        width: `${effectiveWidth}px`,
        background: "var(--collie-shell-bg)",
        borderColor: "var(--collie-border)",
        boxShadow: isDocked ? "none" : "var(--collie-shadow-lg)",
      }}
    >
      {/* Draggable Left-Edge Resize Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整详情宽度"
        title="拖动调整宽度，双击恢复默认"
        onPointerDown={handleResizeStart}
        onDoubleClick={handleResetWidth}
        className="absolute -left-1.5 top-0 bottom-0 w-3 z-20 cursor-col-resize group flex items-center justify-center touch-none"
      >
        <span
          className={`w-[2px] h-full transition-colors ${
            resizing ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
          style={{ background: "var(--collie-accent)" }}
        />
      </div>

      {/* Header */}
      <div
        className="px-6 py-5 border-b flex items-start justify-between gap-3 shrink-0"
        style={{ borderColor: "var(--collie-border)" }}
      >
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 collie-mono-meta">
            <span className="truncate font-sans text-[12px] font-medium" style={{ color: "var(--collie-text-secondary)" }}>
              {displayProjectName}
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
                      target.state === "closed" || target.state === "merged"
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
            {target?.title ?? selectedItem.fallbackTitle ?? "正在加载详情"}
          </h2>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {displayWebUrl && (
            <button
              type="button"
              onClick={() => void api.openExternalUrl(displayWebUrl)}
              className="collie-ghost h-8 px-2.5 rounded-lg text-[13px] inline-flex items-center gap-1"
              title="在浏览器打开原文"
              aria-label="在浏览器打开原文"
            >
              <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>原文</span>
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
          loadingTarget ? (
            <div
              className="py-14 flex items-center justify-center gap-2 text-[13.5px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.6} />
              <span>正在拉取详情</span>
            </div>
          ) : (
            <div className="py-12 px-4 text-center space-y-3">
              <p
                className="text-[13.5px] leading-[1.6]"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                {targetError
                  ? `拉取详情失败：${targetError}`
                  : "未能读取到该条目详情"}
              </p>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setRetryNonce((n) => n + 1)}
                  className="glass-btn-primary h-8 px-3.5 rounded-lg text-[13px] font-medium"
                >
                  重试
                </button>
                {displayWebUrl && (
                  <button
                    type="button"
                    onClick={() => void api.openExternalUrl(displayWebUrl)}
                    className="glass-pill h-8 px-3.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} />
                    在浏览器打开
                  </button>
                )}
              </div>
            </div>
          )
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
                className="space-y-2.5 text-[13px]"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                {/* Assignees (editable searchable picker for Issue when project members exist) */}
                <div className="flex items-center justify-between gap-3">
                  <span
                    className="shrink-0"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    指派
                  </span>

                  {issue && availableMembers.length > 0 && !offline ? (
                    <div className="relative" ref={assigneePickerRef}>
                      <button
                        type="button"
                        disabled={updatingMeta}
                        onClick={() =>
                          setOpenMenu((v) =>
                            v === "assignee" ? null : "assignee"
                          )
                        }
                        className="collie-ghost h-8 px-2.5 rounded-lg text-[13.5px] font-medium inline-flex items-center gap-1.5 max-w-[260px]"
                        style={{ color: "var(--collie-text-primary)" }}
                        aria-label="选择指派人"
                      >
                        {issue.assignees.length > 0 ? (
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <UserAvatar user={issue.assignees[0]} size="xs" />
                            <span className="truncate">
                              {issue.assignees.map((a) => a.name).join("、")}
                            </span>
                          </span>
                        ) : (
                          <span style={{ color: "var(--collie-text-muted)" }}>
                            未指派
                          </span>
                        )}
                        <ChevronDown
                          className="w-4 h-4 shrink-0"
                          strokeWidth={1.6}
                          style={{ color: "var(--collie-text-muted)" }}
                        />
                      </button>

                      {openMenu === "assignee" && (
                        <div
                          data-collie-menu-open="true"
                          className="glass-popover absolute right-0 top-10 w-64 rounded-xl overflow-hidden z-40 flex flex-col"
                        >
                          <div
                            className="px-2.5 h-9 flex items-center gap-2 border-b shrink-0"
                            style={{ borderColor: "var(--collie-border)" }}
                          >
                            <Search
                              className="w-3.5 h-3.5 shrink-0"
                              strokeWidth={1.6}
                              style={{ color: "var(--collie-text-muted)" }}
                            />
                            <input
                              ref={assigneeSearchRef}
                              type="text"
                              value={assigneeQuery}
                              onChange={(e) => setAssigneeQuery(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  e.stopPropagation();
                                  setOpenMenu(null);
                                }
                              }}
                              placeholder="搜索成员姓名或用户名"
                              className="flex-1 bg-transparent text-[12.5px] focus:outline-none"
                              style={{ color: "var(--collie-text-primary)" }}
                            />
                            {assigneeQuery && (
                              <button
                                type="button"
                                onClick={() => setAssigneeQuery("")}
                                className="collie-ghost w-5 h-5 rounded flex items-center justify-center"
                                aria-label="清空"
                              >
                                <X className="w-3 h-3" strokeWidth={1.6} />
                              </button>
                            )}
                          </div>

                          <div className="max-h-56 overflow-y-auto collie-scroll p-1.5 space-y-0.5">
                            {issue.assignees.length > 0 && !assigneeQuery.trim() && (
                              <>
                                <button
                                  type="button"
                                  disabled={updatingMeta}
                                  onClick={() => void handleClearAssignees()}
                                  className="w-full px-3 py-2 rounded-lg text-left text-[13px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                                  style={{ color: "var(--collie-text-muted)" }}
                                >
                                  取消指派
                                </button>
                                <div
                                  className="my-1 border-t"
                                  style={{ borderColor: "var(--collie-border)" }}
                                />
                              </>
                            )}

                            {filteredAssigneeMembers.length === 0 ? (
                              <div
                                className="py-5 text-center text-[12.5px]"
                                style={{ color: "var(--collie-text-muted)" }}
                              >
                                未找到匹配成员
                              </div>
                            ) : (
                              filteredAssigneeMembers.map((member) => {
                                const assigned = issue.assignees.some(
                                  (a) => a.id === member.id
                                );
                                return (
                                  <button
                                    key={member.id}
                                    type="button"
                                    disabled={updatingMeta}
                                    onClick={() =>
                                      void handleToggleAssignee(member.id)
                                    }
                                    className="w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-[13.5px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                                    style={{
                                      background: assigned
                                        ? "var(--collie-accent-soft)"
                                        : "transparent",
                                      color: assigned
                                        ? "var(--collie-accent-text)"
                                        : "var(--collie-text-primary)",
                                    }}
                                  >
                                    <span className="inline-flex items-center gap-2 min-w-0">
                                      <UserAvatar user={member} size="xs" />
                                      <span className="truncate font-medium">
                                        {member.name}
                                      </span>
                                      <span className="collie-mono-meta truncate">
                                        @{member.username}
                                      </span>
                                    </span>
                                    {assigned && (
                                      <Check
                                        className="w-4 h-4 shrink-0"
                                        strokeWidth={1.6}
                                        style={{ color: "var(--collie-accent)" }}
                                      />
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : target.assignees.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <UserAvatar user={target.assignees[0]} size="xs" />
                      <span className="truncate">
                        {target.assignees.map((a) => a.name).join("、")}
                      </span>
                    </span>
                  ) : (
                    <span style={{ color: "var(--collie-text-muted)" }}>
                      未指派
                    </span>
                  )}
                </div>

                {/* Milestone (editable popover dropdown matching MilestoneBar & TopBar) */}
                {issue && (
                  <div className="flex items-center justify-between gap-3">
                    <span
                      className="shrink-0"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      迭代
                    </span>
                    {snapshot && !offline ? (
                      <div className="relative" ref={milestonePickerRef}>
                        <button
                          type="button"
                          disabled={updatingMeta}
                          onClick={() =>
                            setOpenMenu((v) =>
                              v === "milestone" ? null : "milestone"
                            )
                          }
                          className="collie-ghost h-8 px-2.5 rounded-lg text-[13.5px] font-medium inline-flex items-center gap-1.5 max-w-[260px]"
                          style={{
                            color: issue.milestone
                              ? "var(--collie-text-primary)"
                              : "var(--collie-text-muted)",
                          }}
                          aria-label="选择迭代"
                        >
                          <span className="truncate">
                            {issue.milestone ? issue.milestone.title : "无迭代"}
                          </span>
                          {issue.milestone?.dueDate && (
                            <span className="collie-mono-meta shrink-0">
                              {issue.milestone.dueDate.slice(5)}
                            </span>
                          )}
                          <ChevronDown
                            className="w-4 h-4 shrink-0"
                            strokeWidth={1.6}
                            style={{ color: "var(--collie-text-muted)" }}
                          />
                        </button>

                        {openMenu === "milestone" && (
                          <div
                            data-collie-menu-open="true"
                            className="glass-popover absolute right-0 top-10 w-68 rounded-xl p-1.5 z-40"
                          >
                            <button
                              type="button"
                              disabled={updatingMeta}
                              onClick={() => void handleChangeMilestone(0)}
                              className="w-full px-3 py-2 rounded-lg flex items-center justify-between text-left text-[13.5px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                              style={{
                                background: !issue.milestone
                                  ? "var(--collie-accent-soft)"
                                  : "transparent",
                                color: !issue.milestone
                                  ? "var(--collie-accent-text)"
                                  : "var(--collie-text-primary)",
                              }}
                            >
                              <span className="font-medium">无迭代</span>
                              {!issue.milestone && (
                                <Check
                                  className="w-4 h-4 shrink-0"
                                  strokeWidth={1.6}
                                  style={{ color: "var(--collie-accent)" }}
                                />
                              )}
                            </button>

                            {availableMilestones.length > 0 && (
                              <div
                                className="my-1.5 border-t"
                                style={{ borderColor: "var(--collie-border)" }}
                              />
                            )}

                            <div className="max-h-60 overflow-y-auto collie-scroll space-y-0.5">
                              {availableMilestones.map((ms) => {
                                const isSelected = issue.milestone?.id === ms.id;
                                return (
                                  <button
                                    key={ms.id}
                                    type="button"
                                    disabled={updatingMeta}
                                    onClick={() =>
                                      void handleChangeMilestone(ms.id)
                                    }
                                    className="w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left transition-colors hover:bg-[var(--collie-glass-subtle)]"
                                    style={{
                                      background: isSelected
                                        ? "var(--collie-accent-soft)"
                                        : "transparent",
                                    }}
                                  >
                                    <div className="min-w-0">
                                      <div
                                        className="truncate text-[13.5px] font-medium"
                                        style={{
                                          color: isSelected
                                            ? "var(--collie-accent-text)"
                                            : "var(--collie-text-primary)",
                                        }}
                                      >
                                        {ms.title}
                                      </div>
                                      {ms.dueDate && (
                                        <div className="collie-mono-meta mt-0.5">
                                          截止 {ms.dueDate}
                                        </div>
                                      )}
                                    </div>
                                    {isSelected && (
                                      <Check
                                        className="w-4 h-4 shrink-0"
                                        strokeWidth={1.6}
                                        style={{ color: "var(--collie-accent)" }}
                                      />
                                    )}
                                  </button>
                                );
                              })}
                              {availableMilestones.length === 0 && (
                                <div
                                  className="px-3 py-4 text-[13px] text-center"
                                  style={{ color: "var(--collie-text-muted)" }}
                                >
                                  暂无活跃迭代
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="truncate">
                        {issue.milestone?.title ?? "无"}
                      </span>
                    )}
                  </div>
                )}

                {mr && (
                  <div className="flex items-center gap-2 collie-mono-meta">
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
                  <div className="relative" ref={boardListPickerRef}>
                    <button
                      type="button"
                      onClick={() =>
                        setOpenMenu((v) =>
                          v === "boardList" ? null : "boardList"
                        )
                      }
                      className="collie-ghost h-8 px-2.5 rounded-lg text-[13.5px] font-medium inline-flex items-center gap-1.5 max-w-[260px]"
                      style={{ color: "var(--collie-text-primary)" }}
                      aria-label="选择看板列"
                    >
                      {currentBoardList && (
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{
                            background: getBoardListDotColor(
                              currentBoardList.listType,
                              currentBoardList.color
                            ),
                          }}
                        />
                      )}
                      <span className="truncate">
                        {currentBoardList?.title ?? "选择看板列"}
                      </span>
                      <ChevronDown
                        className="w-4 h-4 shrink-0"
                        strokeWidth={1.6}
                        style={{ color: "var(--collie-text-muted)" }}
                      />
                    </button>

                    {openMenu === "boardList" && (
                      <div
                        data-collie-menu-open="true"
                        className="glass-popover absolute right-0 top-10 w-56 rounded-xl p-1.5 z-40"
                      >
                        <div className="max-h-64 overflow-y-auto collie-scroll space-y-0.5">
                          {getVisibleBoardLists(activeBoard).map((list) => {
                            const isSelected = currentBoardList?.id === list.id;
                            return (
                              <button
                                key={list.id}
                                type="button"
                                onClick={() => {
                                  setOpenMenu(null);
                                  if (
                                    currentBoardList &&
                                    list.id !== currentBoardList.id
                                  ) {
                                    void moveIssue(
                                      issue.projectId,
                                      issue.iid,
                                      activeBoard.id,
                                      currentBoardList.id,
                                      list.id
                                    );
                                  }
                                }}
                                className="w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left text-[13.5px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                                style={{
                                  background: isSelected
                                    ? "var(--collie-accent-soft)"
                                    : "transparent",
                                  color: isSelected
                                    ? "var(--collie-accent-text)"
                                    : "var(--collie-text-primary)",
                                }}
                              >
                                <span className="inline-flex items-center gap-2 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{
                                      background: getBoardListDotColor(
                                        list.listType,
                                        list.color
                                      ),
                                    }}
                                  />
                                  <span className="truncate font-medium">
                                    {list.title}
                                  </span>
                                </span>
                                {isSelected && (
                                  <Check
                                    className="w-4 h-4 shrink-0"
                                    strokeWidth={1.6}
                                    style={{ color: "var(--collie-accent)" }}
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {issue && (
                <div className="space-y-2 text-[13px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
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
                      <span
                        className="collie-mono-meta"
                        style={{
                          color: "var(--collie-text-primary)",
                          fontWeight: 500,
                        }}
                      >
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
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={customDuration}
                      disabled={offline || loggingDuration !== null}
                      onChange={(e) => setCustomDuration(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && parsedCustomDuration) {
                          e.preventDefault();
                          void handleQuickLogTime(parsedCustomDuration, true);
                        }
                      }}
                      placeholder="输入时长（如 1.5、30）"
                      className="glass-input flex-1 h-8 px-2.5 rounded-lg text-[13px] font-mono tabular-nums"
                    />
                    <div className="relative shrink-0" ref={timeUnitPickerRef}>
                      <button
                        type="button"
                        disabled={offline || loggingDuration !== null}
                        onClick={() =>
                          setOpenMenu((v) =>
                            v === "timeUnit" ? null : "timeUnit"
                          )
                        }
                        className="collie-ghost h-8 px-2.5 rounded-lg text-[13.5px] font-medium inline-flex items-center gap-1.5"
                        style={{ color: "var(--collie-text-primary)" }}
                        aria-label="选择工时单位"
                      >
                        <span>{selectedTimeUnitOption.label}</span>
                        <ChevronDown
                          className="w-4 h-4 shrink-0"
                          strokeWidth={1.6}
                          style={{ color: "var(--collie-text-muted)" }}
                        />
                      </button>

                      {openMenu === "timeUnit" && (
                        <div
                          data-collie-menu-open="true"
                          className="glass-popover absolute right-0 top-10 w-36 rounded-xl p-1.5 z-40 space-y-0.5"
                        >
                          {TIME_UNIT_OPTIONS.map((opt) => {
                            const isSelected = timeUnit === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => {
                                  setTimeUnit(opt.value);
                                  setOpenMenu(null);
                                }}
                                className="w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left text-[13.5px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                                style={{
                                  background: isSelected
                                    ? "var(--collie-accent-soft)"
                                    : "transparent",
                                  color: isSelected
                                    ? "var(--collie-accent-text)"
                                    : "var(--collie-text-primary)",
                                }}
                              >
                                <span className="inline-flex items-baseline gap-1.5">
                                  <span className="font-medium">
                                    {opt.label}
                                  </span>
                                  <span className="collie-mono-meta">
                                    {opt.hint}
                                  </span>
                                </span>
                                {isSelected && (
                                  <Check
                                    className="w-4 h-4 shrink-0"
                                    strokeWidth={1.6}
                                    style={{ color: "var(--collie-accent)" }}
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={
                        offline ||
                        !parsedCustomDuration ||
                        loggingDuration !== null
                      }
                      onClick={() => {
                        if (parsedCustomDuration) {
                          void handleQuickLogTime(parsedCustomDuration, true);
                        }
                      }}
                      className="glass-pill h-8 px-3 rounded-lg text-[12.5px] font-medium shrink-0 disabled:opacity-45"
                    >
                      {loggingDuration !== null &&
                      loggingDuration === parsedCustomDuration
                        ? "记录中"
                        : "记录"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* MR Merge Action Block */}
            {mr && (
              <div
                className="rounded-xl p-4 space-y-3"
                style={{ background: "var(--collie-glass-subtle)" }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <GitMerge
                      className="w-4 h-4 shrink-0"
                      strokeWidth={1.6}
                      style={{
                        color:
                          mr.state === "merged"
                            ? "var(--collie-success)"
                            : mr.hasConflicts || mr.draft
                            ? "var(--collie-warning)"
                            : "var(--collie-accent)",
                      }}
                    />
                    <span className="text-[13.5px] font-semibold">
                      {mr.state === "merged"
                        ? "已合并"
                        : mr.state === "closed"
                        ? "已关闭"
                        : mr.draft
                        ? "Draft（暂不可合并）"
                        : mr.hasConflicts
                        ? "存在代码冲突"
                        : "准备合入目标分支"}
                    </span>
                  </div>

                  {mr.state === "merged" ? (
                    <span
                      className="collie-mono-meta shrink-0"
                      style={{ color: "var(--collie-success)" }}
                    >
                      {mr.mergedAt ? formatRelativeTime(mr.mergedAt) : "Merged"}
                    </span>
                  ) : mr.state === "opened" && !confirmMergeOpen ? (
                    <div className="flex items-center gap-2 shrink-0">
                      {(() => {
                        const reviewAction = getMrReviewActionState(mr, project);
                        return (
                          <button
                            type="button"
                            disabled={
                              offline ||
                              requestingReview ||
                              reviewAction.disabled
                            }
                            onClick={() => void handleRequestAiReview()}
                            className="glass-pill h-8 px-3 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5 shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                            title={
                              offline
                                ? "当前离线，无法更新 MR 标签"
                                : reviewAction.kind === "running"
                                  ? "AI 审核正在进行中"
                                  : reviewAction.kind === "queued"
                                    ? "已打上触发标签，等待审核服务处理"
                                    : "通过标准 GitLab API 给 MR 打上审核触发标签"
                            }
                          >
                            {requestingReview ||
                            reviewAction.kind === "running" ? (
                              <Loader2
                                className="w-3.5 h-3.5 animate-spin"
                                strokeWidth={1.6}
                              />
                            ) : (
                              <Sparkles
                                className="w-3.5 h-3.5"
                                strokeWidth={1.6}
                              />
                            )}
                            <span>
                              {requestingReview
                                ? "标记中"
                                : reviewAction.label}
                            </span>
                          </button>
                        );
                      })()}
                      <button
                        type="button"
                        disabled={offline || mr.draft || mr.hasConflicts}
                        onClick={() => setConfirmMergeOpen(true)}
                        className="glass-btn-primary h-8 px-3.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                        title={
                          offline
                            ? "当前离线，无法合并"
                            : mr.draft
                            ? "Draft MR 需先取消 Draft 状态"
                            : mr.hasConflicts
                            ? "请先解决分支冲突"
                            : `将 ${mr.sourceBranch} 合并到 ${mr.targetBranch}`
                        }
                      >
                        <GitMerge className="w-3.5 h-3.5" strokeWidth={1.6} />
                        合并 MR
                      </button>
                    </div>
                  ) : null}
                </div>

                {mr.state === "opened" && confirmMergeOpen && (
                  <div
                    className="pt-2.5 border-t space-y-3"
                    style={{ borderColor: "var(--collie-border)" }}
                  >
                    <div className="collie-mono-meta truncate">
                      {mr.sourceBranch} → {mr.targetBranch}
                    </div>
                    <div
                      className="flex flex-wrap items-center gap-4 text-[12.5px]"
                      style={{ color: "var(--collie-text-secondary)" }}
                    >
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={removeSourceBranch}
                          onChange={(e) =>
                            setRemoveSourceBranch(e.target.checked)
                          }
                          className="rounded accent-[var(--collie-accent)]"
                        />
                        删除源分支
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={squashMerge}
                          onChange={(e) => setSquashMerge(e.target.checked)}
                          className="rounded accent-[var(--collie-accent)]"
                        />
                        Squash 提交
                      </label>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={merging}
                        onClick={() => setConfirmMergeOpen(false)}
                        className="glass-pill h-8 px-3 rounded-lg text-[13px]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={merging || offline}
                        onClick={() => void handleConfirmMerge()}
                        className="glass-btn-primary h-8 px-3.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        {merging ? (
                          <>
                            <Loader2
                              className="w-3.5 h-3.5 animate-spin"
                              strokeWidth={1.6}
                            />
                            合并中
                          </>
                        ) : (
                          <>
                            <GitMerge className="w-3.5 h-3.5" strokeWidth={1.6} />
                            确认合并
                          </>
                        )}
                      </button>
                    </div>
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
      {(target || hasPendingMention) && (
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
                  disabled={offline || dismissingMention}
                  onClick={() => void dismissAllMentionsForItem(false, true)}
                  className="collie-ghost h-8 px-2.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1"
                  style={{ color: "var(--collie-danger)" }}
                >
                  <AtSign className="w-3.5 h-3.5" strokeWidth={1.6} />
                  {dismissingMention ? "处理中" : "消除 @我"}
                </button>
              )}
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

  const imageLightbox =
    previewImage && typeof document !== "undefined"
      ? createPortal(
          <div
            data-collie-lightbox="true"
            role="dialog"
            aria-modal="true"
            aria-label={previewImage.alt || "图片预览"}
            onClick={() => setPreviewImage(null)}
            className="fixed inset-0 z-[90] flex flex-col items-center justify-center gap-3 p-8 cursor-zoom-out"
            style={{ background: "rgba(10, 12, 16, 0.84)" }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setPreviewImage(null);
              }}
              className="fixed top-5 right-5 w-9 h-9 rounded-full flex items-center justify-center text-white transition-colors cursor-pointer"
              style={{ background: "rgba(255, 255, 255, 0.14)" }}
              title="关闭 (Esc)"
              aria-label="关闭图片预览"
            >
              <X className="w-4 h-4" strokeWidth={1.8} />
            </button>
            <img
              src={previewImage.src}
              alt={previewImage.alt}
              onClick={(e) => e.stopPropagation()}
              className="collie-lightbox-enter max-w-[92vw] max-h-[86vh] w-auto h-auto object-contain rounded-xl shadow-2xl cursor-default select-none"
            />
            {previewImage.alt && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="max-w-[80vw] truncate px-3 py-1 rounded-full text-[12.5px] text-white/85 cursor-default"
                style={{ background: "rgba(0, 0, 0, 0.45)" }}
              >
                {previewImage.alt}
              </div>
            )}
          </div>,
          document.body
        )
      : null;

  if (isDocked) {
    return (
      <>
        {drawerContent}
        {imageLightbox}
      </>
    );
  }

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex justify-end"
        style={{ background: "var(--collie-backdrop)" }}
        onClick={closeDetail}
      >
        <div className="h-full" onClick={(e) => e.stopPropagation()}>
          {drawerContent}
        </div>
      </div>
      {imageLightbox}
    </>
  );
}
