import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileDiff,
  GitMerge,
  Kanban,
  List,
  Loader2,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Tag,
  WifiOff,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../services/bridge";
import { useCollieStore } from "../stores/useCollieStore";
import type {
  LabelInfo,
  MergeRequestItem,
  ProjectConfig,
  ProjectSnapshot,
  ReviewBotHealthStatus,
} from "../types/collie";
import {
  classifyMrReviewStage,
  formatRelativeTime,
  getAllStageConfiguredLabels,
  getEffectiveMrReviewLabels,
  getMrReviewActionState,
  getMrReviewStageMeta,
  isMrQueuedForReview,
  isMrRelevantToUser,
  MR_REVIEW_BOARD_COLUMNS,
  type MrReviewColumnKey,
  type MrReviewStageSummary,
} from "../utils/boardHelpers";
import { LabelChip, UserAvatar } from "./CollieMark";
import { SlidingSegmented } from "./SlidingTabs";

interface MrListProps {
  project: ProjectConfig;
  snapshot: ProjectSnapshot;
}

const DEFAULT_REVIEW_LABEL_COLORS: Record<string, string> = {
  "ai-review::needed": "#1F75CB",
  "ai-review-running": "#6366F1",
  "ai-review-retrying": "#F59E0B",
  "ai-review-paused": "#E11D48",
  "ai-review::changes-requested": "#D73A4A",
  "ai-review::needs-human": "#FBCA04",
  "ai-review::ready-for-human": "#0E8A16",
};

function isPendingReviewMr(reviewLabels: LabelInfo[]): boolean {
  if (reviewLabels.length === 0) return true;
  return reviewLabels.some((l) => {
    const lower = l.name.toLowerCase();
    return (
      lower.includes("needed") ||
      lower.includes("needs-human") ||
      lower.includes("ready-for-human") ||
      lower.includes("paused") ||
      lower.includes("pending") ||
      lower.includes("todo") ||
      lower.includes("待审核") ||
      lower.includes("waiting")
    );
  });
}

export function MrList({ project, snapshot }: MrListProps) {
  const settings = useCollieStore((s) => s.settings);
  const scopeFilter = useCollieStore((s) => s.scopeFilter);
  const mrReviewFilter = useCollieStore((s) => s.mrReviewFilter);
  const mrViewMode = useCollieStore((s) => s.mrViewMode);
  const selectedItem = useCollieStore((s) => s.selectedItem);

  const setMrReviewFilter = useCollieStore((s) => s.setMrReviewFilter);
  const setMrViewMode = useCollieStore((s) => s.setMrViewMode);
  const openDetail = useCollieStore((s) => s.openDetail);
  const syncProject = useCollieStore((s) => s.syncProject);
  const mergeMergeRequest = useCollieStore((s) => s.mergeMergeRequest);
  const requestMrAiReview = useCollieStore((s) => s.requestMrAiReview);

  const [confirmMrIid, setConfirmMrIid] = useState<number | null>(null);
  const [removeSourceBranch, setRemoveSourceBranch] = useState(false);
  const [squashMerge, setSquashMerge] = useState(false);
  const [mergingIid, setMergingIid] = useState<number | null>(null);
  const [requestingReviewIid, setRequestingReviewIid] = useState<number | null>(
    null
  );
  const [labelMenuOpen, setLabelMenuOpen] = useState(false);
  const labelMenuRef = useRef<HTMLDivElement>(null);

  const healthUrl = project.reviewBotHealthUrl?.trim() || "";
  const [botHealth, setBotHealth] = useState<ReviewBotHealthStatus | null>(
    null
  );
  const [checkingHealth, setCheckingHealth] = useState(false);

  const fetchBotHealth = useCallback(async () => {
    if (!healthUrl) {
      setBotHealth(null);
      return;
    }
    setCheckingHealth(true);
    try {
      const status = await api.checkReviewBotHealth(healthUrl);
      setBotHealth(status);
    } catch {
      setBotHealth({
        reachable: false,
        ok: false,
        mode: null,
        offline: true,
        activeCount: 0,
        queuedCount: 0,
        currentJobs: [],
        error: "无法连接审核服务",
      });
    } finally {
      setCheckingHealth(false);
    }
  }, [healthUrl]);

  useEffect(() => {
    if (!healthUrl) {
      setBotHealth(null);
      return;
    }
    void fetchBotHealth();
  }, [healthUrl, fetchBotHealth]);

  useEffect(() => {
    if (!healthUrl || !botHealth?.reachable || botHealth.activeCount <= 0) {
      return;
    }
    const timer = setInterval(() => {
      void fetchBotHealth();
    }, 15_000);
    return () => clearInterval(timer);
  }, [healthUrl, botHealth?.reachable, botHealth?.activeCount, fetchBotHealth]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (
        labelMenuRef.current &&
        !labelMenuRef.current.contains(e.target as Node)
      ) {
        setLabelMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLabelMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const handleConfirmMerge = async (mrIid: number) => {
    if (mergingIid !== null) return;
    setMergingIid(mrIid);
    try {
      const merged = await mergeMergeRequest(project.id, mrIid, {
        squash: squashMerge,
        shouldRemoveSourceBranch: removeSourceBranch,
      });
      if (merged) {
        setConfirmMrIid(null);
      }
    } finally {
      setMergingIid(null);
    }
  };

  const handleRequestAiReview = async (mrIid: number) => {
    if (requestingReviewIid !== null || snapshot.offline) return;
    setRequestingReviewIid(mrIid);
    try {
      const updated = await requestMrAiReview(project.id, mrIid);
      if (updated && healthUrl) {
        void fetchBotHealth();
      }
    } finally {
      setRequestingReviewIid(null);
    }
  };

  const account = useMemo(
    () => settings?.accounts.find((a) => a.id === project.accountId) ?? null,
    [settings, project.accountId]
  );

  const scopedMrs = useMemo(() => {
    return snapshot.mergeRequests.filter((mr) => {
      if (mr.state !== "opened") return false;
      if (
        scopeFilter === "mine" &&
        !isMrRelevantToUser(mr, account?.userId, account?.username)
      ) {
        return false;
      }
      return true;
    });
  }, [snapshot.mergeRequests, scopeFilter, account]);

  const mrWithReviewLabels = useMemo(
    () =>
      scopedMrs.map((mr) => ({
        mr,
        reviewLabels: getEffectiveMrReviewLabels(mr, project),
        stage: getMrReviewStageMeta(mr, project),
      })),
    [scopedMrs, project]
  );

  const filterStats = useMemo(() => {
    const labelMap = new Map<
      string,
      { name: string; color: string; count: number }
    >();
    const configuredAll = Array.from(
      new Set([
        ...getAllStageConfiguredLabels(project.reviewStageLabels),
        ...project.reviewLabels,
      ])
    );
    for (const configuredName of configuredAll) {
      const existing = snapshot.labels.find((l) => l.name === configuredName);
      labelMap.set(configuredName, {
        name: configuredName,
        color:
          existing?.color ??
          DEFAULT_REVIEW_LABEL_COLORS[configuredName] ??
          "#64748b",
        count: 0,
      });
    }

    const stageCounts: Record<MrReviewColumnKey, number> = {
      pending: 0,
      running: 0,
      changes_requested: 0,
      needs_human: 0,
      ready_for_human: 0,
    };
    let conflictsCount = 0;
    let ciFailedCount = 0;

    for (const { mr, reviewLabels, stage } of mrWithReviewLabels) {
      stageCounts[stage.key] += 1;
      for (const lbl of reviewLabels) {
        const entry = labelMap.get(lbl.name);
        if (entry) {
          entry.count += 1;
        } else {
          labelMap.set(lbl.name, {
            name: lbl.name,
            color: lbl.color,
            count: 1,
          });
        }
      }
      if (mr.hasConflicts) conflictsCount += 1;
      if (mr.pipelineStatus === "failed") ciFailedCount += 1;
    }

    return {
      total: mrWithReviewLabels.length,
      labels: Array.from(labelMap.values()),
      stageCounts,
      conflictsCount,
      ciFailedCount,
    };
  }, [
    mrWithReviewLabels,
    project.reviewLabels,
    project.reviewStageLabels,
    snapshot.labels,
  ]);

  const visibleMrs = useMemo(() => {
    return mrWithReviewLabels.filter(({ mr, reviewLabels, stage }) => {
      if (mrReviewFilter === "all") return true;
      if (mrReviewFilter === "pending_review") {
        return stage.key === "pending" || isPendingReviewMr(reviewLabels);
      }
      if (mrReviewFilter.startsWith("stage:")) {
        const targetStage = mrReviewFilter.slice(6) as MrReviewColumnKey;
        return stage.key === targetStage;
      }
      if (mrReviewFilter === "conflicts") return mr.hasConflicts;
      if (mrReviewFilter === "ci_failed") return mr.pipelineStatus === "failed";
      if (mrReviewFilter.startsWith("label:")) {
        const target = mrReviewFilter.slice(6);
        return reviewLabels.some((l) => l.name === target);
      }
      return true;
    });
  }, [mrWithReviewLabels, mrReviewFilter]);

  const boardColumns = useMemo(() => {
    const buckets: Record<
      MrReviewColumnKey,
      Array<{ mr: MergeRequestItem; reviewLabels: LabelInfo[]; queued: boolean }>
    > = {
      pending: [],
      running: [],
      changes_requested: [],
      needs_human: [],
      ready_for_human: [],
    };

    for (const entry of mrWithReviewLabels) {
      const stage = classifyMrReviewStage(entry.mr, project);
      const queued = isMrQueuedForReview(entry.mr, project);
      buckets[stage].push({ ...entry, queued });
    }

    // Put explicitly queued MRs above untriggered MRs inside the "待审核" column
    buckets.pending.sort((a, b) => Number(b.queued) - Number(a.queued));

    return MR_REVIEW_BOARD_COLUMNS.map((meta) => ({
      meta,
      items: buckets[meta.key],
    }));
  }, [mrWithReviewLabels, project]);

  const headerControls = (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex items-center gap-2.5 flex-wrap">
        <SlidingSegmented
          value={mrViewMode}
          onChange={setMrViewMode}
          size="sm"
          options={[
            {
              value: "list",
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <List className="w-3.5 h-3.5" strokeWidth={1.7} />
                  <span>列表</span>
                </span>
              ),
            },
            {
              value: "board",
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <Kanban className="w-3.5 h-3.5" strokeWidth={1.7} />
                  <span>审核看板</span>
                </span>
              ),
            },
          ]}
        />

        {mrViewMode === "board" && (
          <span className="collie-mono-meta">
            Open MR · {mrWithReviewLabels.length}
          </span>
        )}
      </div>

      {healthUrl && (
        <ReviewBotHealthBadge
          healthUrl={healthUrl}
          status={botHealth}
          loading={checkingHealth}
          onRefresh={() => void fetchBotHealth()}
        />
      )}
    </div>
  );

  if (mrViewMode === "board") {
    return (
      <div
        className="h-full flex flex-col overflow-hidden"
        style={{ background: "var(--collie-shell-bg)" }}
      >
        <div
          className="px-6 pt-4 pb-3 border-b shrink-0 space-y-3"
          style={{ borderColor: "var(--collie-border)" }}
        >
          {snapshot.offline && (
            <OfflineBanner onRetry={() => void syncProject(project.id, true)} />
          )}
          {headerControls}
        </div>

        {/* 5-Column MR Review Kanban Board */}
        <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden collie-scroll px-6 py-4">
          <div className="h-full flex items-stretch gap-3.5 min-w-max">
            {boardColumns.map(({ meta, items }) => (
              <section
                key={meta.key}
                className="w-[292px] shrink-0 h-full flex flex-col rounded-xl border"
                style={{
                  background: "var(--collie-glass-subtle)",
                  borderColor: "var(--collie-border)",
                }}
              >
                <div
                  className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: meta.color }}
                    />
                    <span className="text-[13px] font-semibold truncate">
                      {meta.title}
                    </span>
                  </div>
                  <span className="collie-mono-meta shrink-0">
                    {items.length}
                  </span>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto collie-scroll p-2.5 space-y-2.5">
                  {items.length === 0 ? (
                    <div
                      className="py-10 text-center text-[12px]"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      暂无 MR
                    </div>
                  ) : (
                    items.map(({ mr, reviewLabels, queued }) => {
                      const isSelected =
                        selectedItem?.kind === "mr" &&
                        selectedItem.projectId === project.id &&
                        selectedItem.iid === mr.iid;
                      const action = getMrReviewActionState(mr, project);
                      const isRequesting = requestingReviewIid === mr.iid;
                      return (
                        <div
                          key={mr.id}
                          onClick={() =>
                            openDetail({
                              kind: "mr",
                              projectId: project.id,
                              iid: mr.iid,
                              todoId: mr.todoId,
                            })
                          }
                          className="rounded-xl border p-3 cursor-pointer transition-colors space-y-2.5"
                          style={{
                            background: isSelected
                              ? "var(--collie-accent-soft)"
                              : "var(--collie-glass-strong)",
                            borderColor: isSelected
                              ? "var(--collie-accent)"
                              : "var(--collie-border)",
                            boxShadow: "var(--collie-shadow-xs)",
                          }}
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-[13px] font-medium leading-[1.45] line-clamp-2">
                                {mr.title}
                              </span>
                              {mr.hasMentionForMe && (
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium leading-none shrink-0"
                                  style={{
                                    background: "var(--collie-danger-soft)",
                                    color: "var(--collie-danger)",
                                  }}
                                >
                                  @我
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap">
                              {reviewLabels.map((lbl) => (
                                <LabelChip key={lbl.name} label={lbl} compact />
                              ))}
                              {meta.key === "pending" && !queued && (
                                <span
                                  className="px-1.5 py-0.5 rounded text-[11px] font-medium"
                                  style={{
                                    background: "var(--collie-glass-subtle)",
                                    color: "var(--collie-text-muted)",
                                  }}
                                >
                                  未触发审核
                                </span>
                              )}
                              {mr.draft && (
                                <span className="collie-mono-meta px-1.5 py-0.5 rounded bg-[var(--collie-glass-subtle)]">
                                  Draft
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="collie-mono-meta truncate">
                            !{mr.iid} · {mr.sourceBranch} → {mr.targetBranch}
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1 border-t" style={{ borderColor: "var(--collie-border)" }}>
                            <div className="flex items-center gap-2 min-w-0">
                              {mr.author && (
                                <span className="inline-flex items-center gap-1.5 min-w-0 text-[12px]" style={{ color: "var(--collie-text-secondary)" }}>
                                  <UserAvatar user={mr.author} size="xs" />
                                  <span className="truncate max-w-[78px]">
                                    {mr.author.name}
                                  </span>
                                </span>
                              )}
                              <CiStatusBadge status={mr.pipelineStatus} compact />
                              {mr.hasConflicts && (
                                <span
                                  className="inline-flex items-center text-[11px]"
                                  style={{ color: "var(--collie-danger)" }}
                                  title="存在分支冲突"
                                >
                                  <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.6} />
                                </span>
                              )}
                            </div>

                            <RequestReviewButton
                              action={action}
                              loading={isRequesting}
                              offline={snapshot.offline}
                              compact
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleRequestAiReview(mr.iid);
                              }}
                            />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="h-full overflow-y-auto collie-scroll"
      style={{ background: "var(--collie-shell-bg)" }}
    >
      <div className="max-w-5xl mx-auto px-8 py-6 space-y-5">
        {snapshot.offline && (
          <OfflineBanner onRetry={() => void syncProject(project.id, true)} />
        )}

        {/* Top Bar: View Toggle + Optional Read-Only Health Badge */}
        {headerControls}

        {/* Quiet Borderless Filter Bar + Review Label Dropdown */}
        <div
          className="pb-4 border-b flex flex-wrap items-center justify-between gap-2"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <FilterTab
              active={mrReviewFilter === "all"}
              label="全部"
              count={filterStats.total}
              onClick={() => setMrReviewFilter("all")}
            />
            {MR_REVIEW_BOARD_COLUMNS.map((col) => (
              <FilterTab
                key={col.key}
                active={mrReviewFilter === `stage:${col.key}`}
                label={col.title}
                count={filterStats.stageCounts[col.key]}
                dotColor={col.color}
                onClick={() =>
                  setMrReviewFilter(
                    mrReviewFilter === `stage:${col.key}`
                      ? "all"
                      : `stage:${col.key}`
                  )
                }
              />
            ))}
            <FilterTab
              active={mrReviewFilter === "conflicts"}
              label="有冲突"
              count={filterStats.conflictsCount}
              tone={filterStats.conflictsCount > 0 ? "danger" : undefined}
              onClick={() => setMrReviewFilter("conflicts")}
            />
            <FilterTab
              active={mrReviewFilter === "ci_failed"}
              label="CI 失败"
              count={filterStats.ciFailedCount}
              tone={filterStats.ciFailedCount > 0 ? "danger" : undefined}
              onClick={() => setMrReviewFilter("ci_failed")}
            />
          </div>

          {filterStats.labels.length > 0 && (() => {
            const selectedLabelName = mrReviewFilter.startsWith("label:")
              ? mrReviewFilter.slice(6)
              : null;
            const selectedLabel = selectedLabelName
              ? filterStats.labels.find((l) => l.name === selectedLabelName) ??
                null
              : null;

            return (
              <div className="relative shrink-0" ref={labelMenuRef}>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setLabelMenuOpen((v) => !v)}
                    className="h-8 px-2.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-2 transition-colors hover:bg-[var(--collie-glass-hover)]"
                    style={{
                      background: selectedLabel
                        ? "var(--collie-accent-soft)"
                        : "var(--collie-glass-subtle)",
                      color: selectedLabel
                        ? "var(--collie-accent-text)"
                        : "var(--collie-text-primary)",
                    }}
                    aria-label="按审核标签筛选"
                  >
                    {selectedLabel ? (
                      <>
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: selectedLabel.color }}
                        />
                        <span className="max-w-[180px] truncate">
                          {selectedLabel.name}
                        </span>
                        <span
                          className="collie-mono-meta"
                          style={{ color: "var(--collie-accent-text)" }}
                        >
                          {selectedLabel.count}
                        </span>
                      </>
                    ) : (
                      <>
                        <Tag
                          className="w-3.5 h-3.5 shrink-0"
                          strokeWidth={1.6}
                          style={{ color: "var(--collie-text-muted)" }}
                        />
                        <span>审核标签</span>
                        <span className="collie-mono-meta">
                          {filterStats.labels.length}
                        </span>
                      </>
                    )}
                    <ChevronDown
                      className="w-3.5 h-3.5 shrink-0"
                      strokeWidth={1.6}
                      style={{ color: "var(--collie-text-muted)" }}
                    />
                  </button>

                  {selectedLabel && (
                    <button
                      type="button"
                      onClick={() => setMrReviewFilter("all")}
                      className="collie-ghost w-7 h-7 rounded-lg flex items-center justify-center"
                      title="清除标签筛选"
                      aria-label="清除标签筛选"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.6} />
                    </button>
                  )}
                </div>

                {labelMenuOpen && (
                  <div className="glass-popover absolute right-0 top-10 w-64 rounded-xl p-1.5 z-50">
                    <button
                      type="button"
                      onClick={() => {
                        setMrReviewFilter("all");
                        setLabelMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-[13px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                      style={{
                        background:
                          !selectedLabel
                            ? "var(--collie-accent-soft)"
                            : "transparent",
                        color:
                          !selectedLabel
                            ? "var(--collie-accent-text)"
                            : "var(--collie-text-primary)",
                      }}
                    >
                      <span className="font-medium">全部审核标签</span>
                      <span className="inline-flex items-center gap-1.5 shrink-0">
                        <span className="collie-mono-meta">
                          {filterStats.total}
                        </span>
                        {!selectedLabel && (
                          <Check className="w-3.5 h-3.5" strokeWidth={1.6} />
                        )}
                      </span>
                    </button>

                    <div
                      className="my-1 border-t"
                      style={{ borderColor: "var(--collie-border)" }}
                    />

                    <div className="max-h-72 overflow-y-auto collie-scroll space-y-0.5">
                      {filterStats.labels.map((lbl) => {
                        const active = selectedLabelName === lbl.name;
                        return (
                          <button
                            key={lbl.name}
                            type="button"
                            onClick={() => {
                              setMrReviewFilter(
                                active ? "all" : `label:${lbl.name}`
                              );
                              setLabelMenuOpen(false);
                            }}
                            className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-[13px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                            style={{
                              background: active
                                ? "var(--collie-accent-soft)"
                                : "transparent",
                              color: active
                                ? "var(--collie-accent-text)"
                                : "var(--collie-text-primary)",
                            }}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: lbl.color }}
                              />
                              <span className="truncate font-medium">
                                {lbl.name}
                              </span>
                            </span>
                            <span className="inline-flex items-center gap-1.5 shrink-0">
                              <span className="collie-mono-meta">
                                {lbl.count}
                              </span>
                              {active && (
                                <Check
                                  className="w-3.5 h-3.5"
                                  strokeWidth={1.6}
                                />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* Open Hairline-Divided MR Rows */}
        {visibleMrs.length === 0 ? (
          <div
            className="py-16 text-center text-[13.5px]"
            style={{ color: "var(--collie-text-muted)" }}
          >
            当前筛选下暂无 Open MR
          </div>
        ) : (
          <div
            className="divide-y"
            style={{ borderColor: "var(--collie-border)" }}
          >
            {visibleMrs.map(({ mr, reviewLabels, stage }) => {
              const isSelected =
                selectedItem?.kind === "mr" &&
                selectedItem.projectId === project.id &&
                selectedItem.iid === mr.iid;
              const otherLabels = mr.labels.filter(
                (l) => !reviewLabels.some((r) => r.name === l.name)
              );
              const distinctReviewLabels = reviewLabels.filter(
                (l) => l.name.trim().toLowerCase() !== stage.title.trim().toLowerCase()
              );
              const reviewAction = getMrReviewActionState(mr, project);
              return (
                <div
                  key={mr.id}
                  onClick={() =>
                    openDetail({
                      kind: "mr",
                      projectId: project.id,
                      iid: mr.iid,
                      todoId: mr.todoId,
                    })
                  }
                  className="py-4 px-3 -mx-3 rounded-xl cursor-pointer transition-colors hover:bg-[var(--collie-glass-subtle)] space-y-2"
                  style={{
                    borderColor: "var(--collie-border)",
                    background: isSelected
                      ? "var(--collie-accent-soft)"
                      : undefined,
                  }}
                >
                  {/* Top row: crisp 14px title + Draft / @我 + review stage badge & labels */}
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-[14px] font-medium leading-[1.55] truncate">
                        {mr.title}
                      </span>
                      {mr.draft && (
                        <span className="collie-mono-meta px-1.5 py-0.5 rounded bg-[var(--collie-glass-subtle)] shrink-0">
                          Draft
                        </span>
                      )}
                      {mr.hasMentionForMe && (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11.5px] font-medium leading-none shrink-0"
                          style={{
                            background: "var(--collie-danger-soft)",
                            color: "var(--collie-danger)",
                          }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ background: "var(--collie-danger)" }}
                          />
                          @我
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                      <MrReviewStageBadge stage={stage} />
                      {distinctReviewLabels.slice(0, 1).map((lbl) => (
                        <LabelChip key={lbl.name} label={lbl} compact />
                      ))}
                      {distinctReviewLabels.length === 0 &&
                        otherLabels.slice(0, 1).map((lbl) => (
                          <LabelChip key={lbl.name} label={lbl} compact />
                        ))}
                    </div>
                  </div>

                  {/* Bottom row: calm 11.5px mono !iid · source → target · author */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0 collie-mono-meta">
                      <span className="shrink-0">!{mr.iid}</span>
                      <span className="opacity-50">·</span>
                      <span className="truncate max-w-[340px]">
                        {mr.sourceBranch} → {mr.targetBranch}
                      </span>
                      {mr.author && (
                        <>
                          <span className="opacity-50">·</span>
                          <span className="inline-flex items-center gap-1.5 shrink-0 font-sans text-[12px]">
                            <UserAvatar user={mr.author} size="xs" />
                            <span>{mr.author.name}</span>
                          </span>
                        </>
                      )}
                      <span className="opacity-50">·</span>
                      <span className="shrink-0">
                        {formatRelativeTime(mr.updatedAt)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0 collie-mono-meta">
                      <CiStatusBadge status={mr.pipelineStatus} />
                      {mr.hasConflicts && (
                        <span
                          className="inline-flex items-center gap-1 font-sans text-[11.5px] font-medium"
                          style={{ color: "var(--collie-danger)" }}
                        >
                          <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.6} />
                          冲突
                        </span>
                      )}
                      {mr.changesCount && (
                        <span
                          className="inline-flex items-center gap-1"
                          title="变更文件数"
                        >
                          <FileDiff className="w-3.5 h-3.5" strokeWidth={1.6} />
                          {mr.changesCount}
                        </span>
                      )}
                      <span
                        className="inline-flex items-center gap-1"
                        title="评论数"
                      >
                        <MessageSquare className="w-3.5 h-3.5" strokeWidth={1.6} />
                        {mr.userNotesCount}
                      </span>
                      <RequestReviewButton
                        action={reviewAction}
                        loading={requestingReviewIid === mr.iid}
                        offline={snapshot.offline}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRequestAiReview(mr.iid);
                        }}
                      />
                      <button
                        type="button"
                        disabled={snapshot.offline || mr.draft || mr.hasConflicts}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (confirmMrIid === mr.iid) {
                            setConfirmMrIid(null);
                          } else {
                            setConfirmMrIid(mr.iid);
                            setRemoveSourceBranch(false);
                            setSquashMerge(false);
                          }
                        }}
                        className="h-7 px-2.5 rounded-lg font-sans text-[12.5px] font-medium inline-flex items-center gap-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        style={{
                          background: "var(--collie-accent-soft)",
                          color: "var(--collie-accent-text)",
                        }}
                        title={
                          snapshot.offline
                            ? "当前离线，无法合并"
                            : mr.draft
                            ? "Draft MR 暂不可合并"
                            : mr.hasConflicts
                            ? "请先解决分支冲突"
                            : `合并 ${mr.sourceBranch} → ${mr.targetBranch}`
                        }
                      >
                        <GitMerge className="w-3.5 h-3.5" strokeWidth={1.6} />
                        合并
                      </button>
                    </div>
                  </div>

                  {/* Inline Merge Confirmation Bar */}
                  {confirmMrIid === mr.iid && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="mt-2 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 border"
                      style={{
                        background: "var(--collie-glass-strong)",
                        borderColor: "var(--collie-border-strong)",
                      }}
                    >
                      <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
                        <span
                          className="font-medium"
                          style={{ color: "var(--collie-text-primary)" }}
                        >
                          确认合并到{" "}
                          <code className="font-mono">{mr.targetBranch}</code>
                        </span>
                        <label
                          className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                          style={{ color: "var(--collie-text-secondary)" }}
                        >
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
                        <label
                          className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                          style={{ color: "var(--collie-text-secondary)" }}
                        >
                          <input
                            type="checkbox"
                            checked={squashMerge}
                            onChange={(e) => setSquashMerge(e.target.checked)}
                            className="rounded accent-[var(--collie-accent)]"
                          />
                          Squash 提交
                        </label>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={mergingIid === mr.iid}
                          onClick={() => setConfirmMrIid(null)}
                          className="glass-pill h-7 px-2.5 rounded-lg text-[12.5px]"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={mergingIid === mr.iid || snapshot.offline}
                          onClick={() => void handleConfirmMerge(mr.iid)}
                          className="glass-btn-primary h-7 px-3 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5"
                        >
                          {mergingIid === mr.iid ? (
                            <>
                              <Loader2
                                className="w-3.5 h-3.5 animate-spin"
                                strokeWidth={1.6}
                              />
                              合并中
                            </>
                          ) : (
                            <>
                              <GitMerge
                                className="w-3.5 h-3.5"
                                strokeWidth={1.6}
                              />
                              确认合并
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function MrReviewStageBadge({ stage }: { stage: MrReviewStageSummary }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11.5px] font-medium leading-tight shrink-0"
      style={{
        background: stage.hasReviewLabel
          ? "var(--collie-glass-strong)"
          : "var(--collie-glass-subtle)",
        borderColor: stage.hasReviewLabel
          ? "var(--collie-border-strong)"
          : "var(--collie-border)",
        color: stage.hasReviewLabel
          ? "var(--collie-text-primary)"
          : "var(--collie-text-muted)",
      }}
      title={`当前审核阶段：${stage.title}`}
    >
      <span
        className="w-2 h-2 rounded-full shrink-0"
        style={{ backgroundColor: stage.color }}
      />
      <span>{stage.title}</span>
    </span>
  );
}

function OfflineBanner({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      className="rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-[13px]"
      style={{
        background: "var(--collie-warning-soft)",
        color: "var(--collie-warning)",
      }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <WifiOff className="w-4 h-4 shrink-0" strokeWidth={1.6} />
        <span className="truncate">暂不可用，当前显示上次缓存的 MR 列表</span>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="h-7 px-2.5 rounded-lg text-[12.5px] font-medium shrink-0 transition-opacity hover:opacity-80"
        style={{
          background: "var(--collie-glass-strong)",
          color: "var(--collie-text-primary)",
        }}
      >
        重试
      </button>
    </div>
  );
}

function RequestReviewButton({
  action,
  loading,
  offline,
  compact = false,
  onClick,
}: {
  action: ReturnType<typeof getMrReviewActionState>;
  loading: boolean;
  offline: boolean;
  compact?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const isDisabled = offline || loading || action.disabled;
  return (
    <button
      type="button"
      disabled={isDisabled}
      onClick={onClick}
      className={`${
        compact ? "h-6 px-2 text-[11.5px]" : "h-7 px-2.5 text-[12.5px]"
      } rounded-lg font-sans font-medium inline-flex items-center gap-1 border transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0 hover:bg-[var(--collie-glass-hover)]`}
      style={{
        background: "var(--collie-glass-strong)",
        borderColor: "var(--collie-border-strong)",
        color:
          action.kind === "running"
            ? "var(--collie-accent-text)"
            : "var(--collie-text-primary)",
      }}
      title={
        offline
          ? "当前离线，无法更新 MR 标签"
          : action.kind === "running"
            ? "AI 审核正在进行中"
            : action.kind === "queued"
              ? "已带有触发标签，等待审核服务拉取"
              : "通过标准 GitLab API 打上审核触发标签"
      }
    >
      {loading || action.kind === "running" ? (
        <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.7} />
      ) : (
        <Sparkles className="w-3 h-3" strokeWidth={1.7} />
      )}
      <span>{loading ? "标记中" : action.label}</span>
    </button>
  );
}

function ReviewBotHealthBadge({
  healthUrl,
  status,
  loading,
  onRefresh,
}: {
  healthUrl: string;
  status: ReviewBotHealthStatus | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  const isReachable = Boolean(status?.reachable && status?.ok);
  const isActive = isReachable && (status?.activeCount ?? 0) > 0;
  const isIntranetOffline = isReachable && Boolean(status?.offline);

  let dotColor = "#94a3b8";
  let textColor = "var(--collie-text-muted)";
  let bg = "var(--collie-glass-subtle)";
  let label = loading && !status ? "检查审核服务" : "审核服务离线";

  if (isActive) {
    dotColor = "#6366F1";
    textColor = "var(--collie-accent-text)";
    bg = "var(--collie-accent-soft)";
    label = `审核中 (${status!.activeCount})`;
  } else if (isIntranetOffline) {
    dotColor = "#F59E0B";
    textColor = "var(--collie-warning)";
    bg = "var(--collie-warning-soft)";
    label = "内网离线";
  } else if (isReachable) {
    dotColor = "#0E8A16";
    textColor = "var(--collie-success)";
    bg = "var(--collie-success-soft)";
    label = "审核在线";
  }

  const jobSummary =
    status?.currentJobs && status.currentJobs.length > 0
      ? ` · 当前任务: ${status.currentJobs
          .map((j) => `${j.project || ""} !${j.mrIid}`.trim())
          .join(", ")}`
      : "";
  const tooltip = status?.reachable
    ? `${healthUrl} · mode=${status.mode || "unknown"} · 队列=${status.queuedCount}${jobSummary}（点击刷新）`
    : `${healthUrl} · ${status?.error || "不可达"}（点击重试）`;

  return (
    <button
      type="button"
      onClick={onRefresh}
      disabled={loading}
      title={tooltip}
      className="h-7 px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 transition-opacity hover:opacity-85 shrink-0"
      style={{
        background: bg,
        borderColor: "var(--collie-border)",
        color: textColor,
      }}
    >
      {isActive ? (
        <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.8} />
      ) : (
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: dotColor }}
        />
      )}
      <span>{label}</span>
      {isReachable && status?.mode === "dry-run" && (
        <span className="collie-mono-meta opacity-75">dry-run</span>
      )}
      {isReachable && (status?.queuedCount ?? 0) > 0 && (
        <span className="collie-mono-meta">+{status!.queuedCount}</span>
      )}
      <RefreshCw
        className={`w-3 h-3 opacity-60 ${loading ? "animate-spin" : ""}`}
        strokeWidth={1.6}
      />
    </button>
  );
}

function FilterTab({
  active,
  label,
  count,
  dotColor,
  tone,
  onClick,
}: {
  active: boolean;
  label: string;
  count: number;
  dotColor?: string;
  tone?: "danger";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-8 px-2.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors hover:bg-[var(--collie-glass-hover)]"
      style={{
        background: active
          ? "var(--collie-accent-soft)"
          : tone === "danger"
          ? "var(--collie-danger-soft)"
          : "transparent",
        color: active
          ? "var(--collie-accent-text)"
          : tone === "danger"
          ? "var(--collie-danger)"
          : "var(--collie-text-secondary)",
      }}
    >
      {dotColor && (
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: dotColor }}
        />
      )}
      <span>{label}</span>
      <span
        className="collie-mono-meta"
        style={
          active
            ? { color: "var(--collie-accent-text)" }
            : tone === "danger"
            ? { color: "var(--collie-danger)" }
            : undefined
        }
      >
        {count}
      </span>
    </button>
  );
}

function CiStatusBadge({
  status,
  compact = false,
}: {
  status?: string | null;
  compact?: boolean;
}) {
  if (!status) return null;
  if (status === "success") {
    return (
      <span
        className="inline-flex items-center gap-1 font-sans text-[11.5px]"
        style={{ color: "var(--collie-success)" }}
        title="CI 通过"
      >
        <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.6} />
        {!compact && "通过"}
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span
        className="inline-flex items-center gap-1 font-sans text-[11.5px] font-medium"
        style={{ color: "var(--collie-danger)" }}
        title="CI 失败"
      >
        <XCircle className="w-3.5 h-3.5" strokeWidth={1.6} />
        {!compact && "失败"}
      </span>
    );
  }
  if (status === "running") {
    return (
      <span
        className="inline-flex items-center gap-1 font-sans text-[11.5px]"
        style={{ color: "var(--collie-accent-text)" }}
        title="CI 运行中"
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.6} />
        {!compact && "运行中"}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 font-sans text-[11.5px]"
      style={{ color: "var(--collie-warning)" }}
      title={`CI: ${status}`}
    >
      <Clock className="w-3.5 h-3.5" strokeWidth={1.6} />
      {!compact && status}
    </span>
  );
}
