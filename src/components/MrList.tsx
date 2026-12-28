import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileDiff,
  GitMerge,
  Loader2,
  MessageSquare,
  WifiOff,
  XCircle,
} from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import type {
  LabelInfo,
  ProjectConfig,
  ProjectSnapshot,
} from "../types/collie";
import {
  formatRelativeTime,
  getEffectiveMrReviewLabels,
  isMrRelevantToUser,
} from "../utils/boardHelpers";
import { LabelChip, UserAvatar } from "./CollieMark";

interface MrListProps {
  project: ProjectConfig;
  snapshot: ProjectSnapshot;
}

function isPendingReviewMr(reviewLabels: LabelInfo[]): boolean {
  if (reviewLabels.length === 0) return true;
  return reviewLabels.some((l) => {
    const lower = l.name.toLowerCase();
    return (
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
  const selectedItem = useCollieStore((s) => s.selectedItem);

  const setMrReviewFilter = useCollieStore((s) => s.setMrReviewFilter);
  const openDetail = useCollieStore((s) => s.openDetail);
  const syncProject = useCollieStore((s) => s.syncProject);
  const mergeMergeRequest = useCollieStore((s) => s.mergeMergeRequest);

  const [confirmMrIid, setConfirmMrIid] = useState<number | null>(null);
  const [removeSourceBranch, setRemoveSourceBranch] = useState(false);
  const [squashMerge, setSquashMerge] = useState(false);
  const [mergingIid, setMergingIid] = useState<number | null>(null);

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
      })),
    [scopedMrs, project]
  );

  const filterStats = useMemo(() => {
    const labelMap = new Map<
      string,
      { name: string; color: string; count: number }
    >();
    for (const configuredName of project.reviewLabels) {
      const existing = snapshot.labels.find((l) => l.name === configuredName);
      labelMap.set(configuredName, {
        name: configuredName,
        color: existing?.color ?? "#64748b",
        count: 0,
      });
    }

    let pendingReviewCount = 0;
    let conflictsCount = 0;
    let ciFailedCount = 0;

    for (const { mr, reviewLabels } of mrWithReviewLabels) {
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
      if (isPendingReviewMr(reviewLabels)) pendingReviewCount += 1;
      if (mr.hasConflicts) conflictsCount += 1;
      if (mr.pipelineStatus === "failed") ciFailedCount += 1;
    }

    return {
      total: mrWithReviewLabels.length,
      labels: Array.from(labelMap.values()),
      pendingReviewCount,
      conflictsCount,
      ciFailedCount,
    };
  }, [mrWithReviewLabels, project.reviewLabels, snapshot.labels]);

  const visibleMrs = useMemo(() => {
    return mrWithReviewLabels.filter(({ mr, reviewLabels }) => {
      if (mrReviewFilter === "all") return true;
      if (mrReviewFilter === "pending_review") {
        return isPendingReviewMr(reviewLabels);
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

  return (
    <div
      className="h-full overflow-y-auto collie-scroll"
      style={{ background: "var(--collie-shell-bg)" }}
    >
      <div className="max-w-5xl mx-auto px-8 py-6 space-y-5">
        {snapshot.offline && (
          <div
            className="rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-[13px]"
            style={{
              background: "var(--collie-warning-soft)",
              color: "var(--collie-warning)",
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <WifiOff className="w-4 h-4 shrink-0" strokeWidth={1.6} />
              <span className="truncate">
                暂不可用，当前显示上次缓存的 MR 列表
              </span>
            </div>
            <button
              type="button"
              onClick={() => void syncProject(project.id, true)}
              className="h-7 px-2.5 rounded-lg text-[12.5px] font-medium shrink-0 transition-opacity hover:opacity-80"
              style={{
                background: "var(--collie-glass-strong)",
                color: "var(--collie-text-primary)",
              }}
            >
              重试
            </button>
          </div>
        )}

        {/* Quiet Borderless Filter Tabs */}
        <div
          className="pb-4 border-b flex flex-wrap items-center gap-1.5"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <FilterTab
            active={mrReviewFilter === "all"}
            label="全部"
            count={filterStats.total}
            onClick={() => setMrReviewFilter("all")}
          />
          {filterStats.labels.map((lbl) => (
            <FilterTab
              key={lbl.name}
              active={mrReviewFilter === `label:${lbl.name}`}
              label={lbl.name}
              count={lbl.count}
              dotColor={lbl.color}
              onClick={() => setMrReviewFilter(`label:${lbl.name}`)}
            />
          ))}
          <span
            className="h-4 w-px mx-1.5"
            style={{ background: "var(--collie-border-strong)" }}
          />
          <FilterTab
            active={mrReviewFilter === "pending_review"}
            label="待审核"
            count={filterStats.pendingReviewCount}
            onClick={() => setMrReviewFilter("pending_review")}
          />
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
            {visibleMrs.map(({ mr, reviewLabels }) => {
              const isSelected =
                selectedItem?.kind === "mr" &&
                selectedItem.projectId === project.id &&
                selectedItem.iid === mr.iid;
              const otherLabels = mr.labels.filter(
                (l) => !reviewLabels.some((r) => r.name === l.name)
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
                  {/* Top row: crisp 14px title + Draft / @我 + quiet review labels */}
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
                      {reviewLabels.slice(0, 2).map((lbl) => (
                        <LabelChip key={lbl.name} label={lbl} compact />
                      ))}
                      {reviewLabels.length < 2 &&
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

                    <div className="flex items-center gap-3 shrink-0 collie-mono-meta">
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

function CiStatusBadge({ status }: { status?: string | null }) {
  if (!status) return null;
  if (status === "success") {
    return (
      <span
        className="inline-flex items-center gap-1 font-sans text-[11.5px]"
        style={{ color: "var(--collie-success)" }}
      >
        <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.6} />
        通过
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span
        className="inline-flex items-center gap-1 font-sans text-[11.5px] font-medium"
        style={{ color: "var(--collie-danger)" }}
      >
        <XCircle className="w-3.5 h-3.5" strokeWidth={1.6} />
        失败
      </span>
    );
  }
  if (status === "running") {
    return (
      <span
        className="inline-flex items-center gap-1 font-sans text-[11.5px]"
        style={{ color: "var(--collie-accent-text)" }}
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.6} />
        运行中
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 font-sans text-[11.5px]"
      style={{ color: "var(--collie-warning)" }}
    >
      <Clock className="w-3.5 h-3.5" strokeWidth={1.6} />
      {status}
    </span>
  );
}
