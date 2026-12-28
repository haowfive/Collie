import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  FileDiff,
  GitMerge,
  Kanban,
  List,
  Loader2,
  MessageSquare,
  Tag,
  User,
  X,
} from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import type { ProjectConfig, ProjectSnapshot } from "../types/collie";
import {
  formatRelativeTime,
  isMrRelevantToUser,
} from "../utils/boardHelpers";
import {
  DEFAULT_MR_REVIEW_LABEL_COLORS,
  getAllStageConfiguredLabels,
  getEffectiveMrReviewLabels,
  getMrReviewActionState,
  getMrReviewStageMeta,
  MR_REVIEW_BOARD_COLUMNS,
  type MrReviewColumnKey,
} from "../utils/mrReview";
import { UserAvatar } from "./CollieMark";
import {
  MrReviewBoard,
  type MrReviewBoardColumnData,
} from "./mr/MrReviewBoard";
import {
  MrCiStatusBadge,
  MrOfflineBanner,
  MrReviewStageBadge,
  RequestReviewButton,
  ReviewBotHealthBadge,
  useReviewBotHealth,
} from "./mr/MrReviewControls";
import { SlidingSegmented } from "./SlidingTabs";

interface MrListProps {
  project: ProjectConfig;
  snapshot: ProjectSnapshot;
}

export function MrList({ project, snapshot }: MrListProps) {
  const settings = useCollieStore((s) => s.settings);
  const mrScopeFilter = useCollieStore((s) => s.mrScopeFilter);
  const mrReviewFilter = useCollieStore((s) => s.mrReviewFilter);
  const mrViewMode = useCollieStore((s) => s.mrViewMode);
  const selectedItem = useCollieStore((s) => s.selectedItem);
  const requestingReviewKeys = useCollieStore((s) => s.requestingReviewKeys);

  const setMrScopeFilter = useCollieStore((s) => s.setMrScopeFilter);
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
  const [labelMenuOpen, setLabelMenuOpen] = useState(false);
  const labelMenuRef = useRef<HTMLDivElement>(null);

  const healthUrl = project.reviewBotHealthUrl?.trim() || "";
  const {
    status: botHealth,
    loading: checkingHealth,
    refresh: refreshBotHealth,
  } = useReviewBotHealth(healthUrl);

  useEffect(() => {
    if (!labelMenuOpen) return;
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
        e.stopPropagation();
        setLabelMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [labelMenuOpen]);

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
    if (snapshot.offline) return;
    const updated = await requestMrAiReview(project.id, mrIid);
    if (updated && healthUrl) {
      void refreshBotHealth();
    }
  };

  const account = useMemo(
    () => settings?.accounts.find((a) => a.id === project.accountId) ?? null,
    [settings, project.accountId]
  );

  const hasCurrentUser = Boolean(account?.userId != null || account?.username);

  const openMrs = useMemo(
    () => snapshot.mergeRequests.filter((mr) => mr.state === "opened"),
    [snapshot.mergeRequests]
  );

  const myMrCount = useMemo(() => {
    if (!hasCurrentUser) return 0;
    return openMrs.filter((mr) =>
      isMrRelevantToUser(mr, account?.userId, account?.username)
    ).length;
  }, [openMrs, hasCurrentUser, account]);

  const scopedMrs = useMemo(() => {
    if (mrScopeFilter !== "mine" || !hasCurrentUser) return openMrs;
    return openMrs.filter((mr) =>
      isMrRelevantToUser(mr, account?.userId, account?.username)
    );
  }, [openMrs, mrScopeFilter, hasCurrentUser, account]);

  const mrEntries = useMemo(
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
      const key = configuredName.trim().toLowerCase();
      if (!key || labelMap.has(key)) continue;
      const existing = snapshot.labels.find(
        (l) => l.name.trim().toLowerCase() === key
      );
      labelMap.set(key, {
        name: existing?.name ?? configuredName,
        color:
          existing?.color ??
          DEFAULT_MR_REVIEW_LABEL_COLORS[configuredName] ??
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

    for (const { mr, reviewLabels, stage } of mrEntries) {
      stageCounts[stage.key] += 1;
      for (const lbl of reviewLabels) {
        const key = lbl.name.trim().toLowerCase();
        const entry = labelMap.get(key);
        if (entry) {
          entry.count += 1;
        } else {
          labelMap.set(key, {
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
      total: mrEntries.length,
      labels: Array.from(labelMap.values()),
      stageCounts,
      conflictsCount,
      ciFailedCount,
    };
  }, [
    mrEntries,
    project.reviewLabels,
    project.reviewStageLabels,
    snapshot.labels,
  ]);

  // Reset stale label filter if the filtered label disappeared after sync or settings change.
  useEffect(() => {
    if (!mrReviewFilter.startsWith("label:")) return;
    const targetLower = mrReviewFilter.slice(6).trim().toLowerCase();
    const stillExists = filterStats.labels.some(
      (l) => l.name.trim().toLowerCase() === targetLower
    );
    if (!stillExists) {
      setMrReviewFilter("all");
    }
  }, [mrReviewFilter, filterStats.labels, setMrReviewFilter]);

  const visibleMrs = useMemo(() => {
    return mrEntries.filter(({ mr, reviewLabels, stage }) => {
      if (mrReviewFilter === "all") return true;
      if (mrReviewFilter.startsWith("stage:")) {
        return stage.key === mrReviewFilter.slice(6);
      }
      if (mrReviewFilter === "conflicts") return mr.hasConflicts;
      if (mrReviewFilter === "ci_failed") return mr.pipelineStatus === "failed";
      if (mrReviewFilter.startsWith("label:")) {
        const targetLower = mrReviewFilter.slice(6).trim().toLowerCase();
        return reviewLabels.some(
          (l) => l.name.trim().toLowerCase() === targetLower
        );
      }
      return true;
    });
  }, [mrEntries, mrReviewFilter]);

  const boardColumns: MrReviewBoardColumnData[] = useMemo(() => {
    const buckets: Record<
      MrReviewColumnKey,
      MrReviewBoardColumnData["items"]
    > = {
      pending: [],
      running: [],
      changes_requested: [],
      needs_human: [],
      ready_for_human: [],
    };

    for (const entry of mrEntries) {
      buckets[entry.stage.key].push({ mr: entry.mr, stage: entry.stage });
    }

    buckets.pending.sort(
      (a, b) => Number(b.stage.queued) - Number(a.stage.queued)
    );

    return MR_REVIEW_BOARD_COLUMNS.map((meta) => ({
      meta,
      items: buckets[meta.key],
    }));
  }, [mrEntries]);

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

        {hasCurrentUser && (
          <button
            type="button"
            onClick={() =>
              setMrScopeFilter(mrScopeFilter === "mine" ? "all" : "mine")
            }
            className="h-8 px-2.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors hover:bg-[var(--collie-glass-hover)]"
            style={{
              background:
                mrScopeFilter === "mine"
                  ? "var(--collie-accent-soft)"
                  : "var(--collie-glass-subtle)",
              color:
                mrScopeFilter === "mine"
                  ? "var(--collie-accent-text)"
                  : "var(--collie-text-primary)",
            }}
            title={
              mrScopeFilter === "mine"
                ? "当前仅看与我相关的 MR（再次点击恢复全部）"
                : "快捷切换：仅看与我相关的 MR"
            }
            aria-pressed={mrScopeFilter === "mine"}
          >
            <User
              className="w-3.5 h-3.5 shrink-0"
              strokeWidth={1.7}
              style={{
                color:
                  mrScopeFilter === "mine"
                    ? "var(--collie-accent-text)"
                    : "var(--collie-text-muted)",
              }}
            />
            <span>我的</span>
            <span
              className="collie-mono-meta"
              style={
                mrScopeFilter === "mine"
                  ? { color: "var(--collie-accent-text)" }
                  : undefined
              }
            >
              {myMrCount}
            </span>
          </button>
        )}

        {mrViewMode === "board" && (
          <span className="collie-mono-meta">Open MR · {mrEntries.length}</span>
        )}
      </div>

      {healthUrl && (
        <ReviewBotHealthBadge
          healthUrl={healthUrl}
          status={botHealth}
          loading={checkingHealth}
          onRefresh={() => void refreshBotHealth()}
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
            <MrOfflineBanner onRetry={() => void syncProject(project.id, true)} />
          )}
          {headerControls}
        </div>

        <MrReviewBoard
          project={project}
          columns={boardColumns}
          selectedItem={selectedItem}
          offline={snapshot.offline}
          requestingReviewKeys={requestingReviewKeys}
          onOpenDetail={openDetail}
          onRequestReview={(mrIid) => void handleRequestAiReview(mrIid)}
        />
      </div>
    );
  }

  const selectedLabelName = mrReviewFilter.startsWith("label:")
    ? mrReviewFilter.slice(6)
    : null;
  const selectedLabel = selectedLabelName
    ? filterStats.labels.find(
        (l) =>
          l.name.trim().toLowerCase() === selectedLabelName.trim().toLowerCase()
      ) ?? null
    : null;

  return (
    <div
      className="h-full overflow-y-auto collie-scroll"
      style={{ background: "var(--collie-shell-bg)" }}
    >
      <div className="max-w-5xl mx-auto px-8 py-6 space-y-5">
        {snapshot.offline && (
          <MrOfflineBanner onRetry={() => void syncProject(project.id, true)} />
        )}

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
            {MR_REVIEW_BOARD_COLUMNS.map((col) => {
              const filterKey = `stage:${col.key}` as const;
              return (
                <FilterTab
                  key={col.key}
                  active={mrReviewFilter === filterKey}
                  label={col.title}
                  count={filterStats.stageCounts[col.key]}
                  dotColor={col.color}
                  onClick={() =>
                    setMrReviewFilter(
                      mrReviewFilter === filterKey ? "all" : filterKey
                    )
                  }
                />
              );
            })}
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

          {filterStats.labels.length > 0 && (
            <div className="relative ml-auto shrink-0" ref={labelMenuRef}>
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
                <div
                  data-collie-menu-open="true"
                  className="glass-popover absolute right-0 top-10 w-64 rounded-xl p-1.5 z-50"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMrReviewFilter("all");
                      setLabelMenuOpen(false);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-[13px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                    style={{
                      background: !selectedLabel
                        ? "var(--collie-accent-soft)"
                        : "transparent",
                      color: !selectedLabel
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
                      const active =
                        selectedLabelName?.trim().toLowerCase() ===
                        lbl.name.trim().toLowerCase();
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
          )}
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
            {visibleMrs.map(({ mr, stage }) => {
              const isSelected =
                selectedItem?.kind === "mr" &&
                selectedItem.projectId === project.id &&
                selectedItem.iid === mr.iid;
              const reviewAction = getMrReviewActionState(mr, project);
              const isRequesting = Boolean(
                requestingReviewKeys[`${project.id}:${mr.iid}`]
              );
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
                  {/* Top row: crisp 14px title + Draft / @我 + review stage badge only */}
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

                    <div className="flex items-center gap-1.5 shrink-0">
                      <MrReviewStageBadge stage={stage} />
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
                      <MrCiStatusBadge status={mr.pipelineStatus} />
                      {mr.hasConflicts && (
                        <span
                          className="inline-flex items-center gap-1 font-sans text-[11.5px] font-medium"
                          style={{ color: "var(--collie-danger)" }}
                        >
                          <AlertTriangle
                            className="w-3.5 h-3.5"
                            strokeWidth={1.6}
                          />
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
                        <MessageSquare
                          className="w-3.5 h-3.5"
                          strokeWidth={1.6}
                        />
                        {mr.userNotesCount}
                      </span>
                      <RequestReviewButton
                        action={reviewAction}
                        loading={isRequesting}
                        offline={snapshot.offline}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRequestAiReview(mr.iid);
                        }}
                      />
                      <button
                        type="button"
                        disabled={
                          snapshot.offline || mr.draft || mr.hasConflicts
                        }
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
