import { useMemo } from "react";
import {
  AlertTriangle,
  AtSign,
  CheckCircle2,
  Clock,
  FileDiff,
  GitBranch,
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

  // Statistical filter counts for configured + detected review labels
  const filterStats = useMemo(() => {
    const labelMap = new Map<string, { name: string; color: string; count: number }>();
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
    <div className="h-full flex flex-col min-h-0">
      {snapshot.offline && (
        <div
          className="mx-4 mt-3 rounded-xl px-3 py-2 border flex items-center gap-2 text-xs shrink-0"
          style={{
            background: "var(--collie-warning-soft)",
            borderColor: "rgba(217, 119, 6, 0.25)",
            color: "var(--collie-warning)",
          }}
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>暂不可用 · 显示上次缓存的 MR 列表</span>
        </div>
      )}

      {/* Top Statistical Review-Label Filter Bar */}
      <div
        className="px-4 py-2.5 border-b flex flex-wrap items-center gap-1.5 shrink-0"
        style={{
          borderColor: "var(--collie-border)",
          background: "var(--collie-glass-subtle)",
        }}
      >
        <FilterPill
          active={mrReviewFilter === "all"}
          label="全部"
          count={filterStats.total}
          onClick={() => setMrReviewFilter("all")}
        />
        {filterStats.labels.map((lbl) => (
          <FilterPill
            key={lbl.name}
            active={mrReviewFilter === `label:${lbl.name}`}
            label={lbl.name}
            count={lbl.count}
            dotColor={lbl.color}
            onClick={() => setMrReviewFilter(`label:${lbl.name}`)}
          />
        ))}
        <span
          className="h-4 w-px mx-1"
          style={{ background: "var(--collie-border)" }}
        />
        <FilterPill
          active={mrReviewFilter === "pending_review"}
          label="待审核"
          count={filterStats.pendingReviewCount}
          onClick={() => setMrReviewFilter("pending_review")}
        />
        <FilterPill
          active={mrReviewFilter === "conflicts"}
          label="有冲突"
          count={filterStats.conflictsCount}
          tone={filterStats.conflictsCount > 0 ? "danger" : undefined}
          onClick={() => setMrReviewFilter("conflicts")}
        />
        <FilterPill
          active={mrReviewFilter === "ci_failed"}
          label="CI 失败"
          count={filterStats.ciFailedCount}
          tone={filterStats.ciFailedCount > 0 ? "danger" : undefined}
          onClick={() => setMrReviewFilter("ci_failed")}
        />
      </div>

      {/* High-density MR Rows */}
      <div className="flex-1 min-h-0 overflow-y-auto collie-scroll p-3.5 space-y-2">
        {visibleMrs.length === 0 ? (
          <div
            className="py-12 text-center text-xs rounded-2xl border border-dashed"
            style={{
              borderColor: "var(--collie-border)",
              color: "var(--collie-text-muted)",
            }}
          >
            当前筛选条件下没有 Open MR / PR
          </div>
        ) : (
          visibleMrs.map(({ mr, reviewLabels }) => {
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
                className="glass-card rounded-xl px-3.5 py-2.5 cursor-pointer space-y-1.5"
                style={{
                  borderColor: isSelected ? "var(--collie-accent)" : undefined,
                  boxShadow: isSelected
                    ? "0 0 0 2px var(--collie-accent-soft)"
                    : undefined,
                }}
              >
                {/* Top row: !iid + title + Draft + review labels */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span
                      className="font-mono tabular-nums text-xs font-medium shrink-0"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      !{mr.iid}
                    </span>
                    {mr.draft && (
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0"
                        style={{
                          background: "var(--collie-glass-subtle)",
                          color: "var(--collie-text-secondary)",
                          border: "1px solid var(--collie-border)",
                        }}
                      >
                        Draft
                      </span>
                    )}
                    <span className="text-[13px] font-medium truncate">
                      {mr.title}
                    </span>
                    {mr.hasMentionForMe && (
                      <span
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0"
                        style={{
                          background: "var(--collie-danger-soft)",
                          color: "var(--collie-danger)",
                        }}
                      >
                        <AtSign className="w-2.5 h-2.5" strokeWidth={2} />我
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {reviewLabels.map((lbl) => (
                      <LabelChip key={lbl.name} label={lbl} />
                    ))}
                    {otherLabels.slice(0, 2).map((lbl) => (
                      <LabelChip key={lbl.name} label={lbl} compact />
                    ))}
                  </div>
                </div>

                {/* Bottom row: branch -> target, author, CI, conflict, notes, changes */}
                <div
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  style={{ color: "var(--collie-text-muted)" }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="inline-flex items-center gap-1 font-mono truncate max-w-[320px]">
                      <GitBranch className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                      <span className="truncate">{mr.sourceBranch}</span>
                      <span className="opacity-60">→</span>
                      <span className="shrink-0">{mr.targetBranch}</span>
                    </span>
                    {mr.author && (
                      <span className="inline-flex items-center gap-1 shrink-0">
                        <UserAvatar user={mr.author} size="xs" />
                        <span>{mr.author.name}</span>
                      </span>
                    )}
                    <span className="shrink-0">
                      更新于 {formatRelativeTime(mr.updatedAt)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <CiStatusBadge status={mr.pipelineStatus} />
                    {mr.hasConflicts && (
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-medium"
                        style={{
                          background: "var(--collie-danger-soft)",
                          color: "var(--collie-danger)",
                        }}
                      >
                        <AlertTriangle className="w-3 h-3" strokeWidth={1.8} />
                        有冲突
                      </span>
                    )}
                    {mr.changesCount && (
                      <span
                        className="inline-flex items-center gap-0.5 tabular-nums"
                        title="变更文件数"
                      >
                        <FileDiff className="w-3 h-3" strokeWidth={1.75} />
                        {mr.changesCount} 文件
                      </span>
                    )}
                    <span
                      className="inline-flex items-center gap-0.5 tabular-nums"
                      title="评论数"
                    >
                      <MessageSquare className="w-3 h-3" strokeWidth={1.75} />
                      {mr.userNotesCount}
                    </span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function FilterPill({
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
      className="h-7 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors"
      style={{
        background: active
          ? "var(--collie-accent-soft)"
          : tone === "danger"
          ? "var(--collie-danger-soft)"
          : "var(--collie-glass-bg)",
        color: active
          ? "var(--collie-accent-text)"
          : tone === "danger"
          ? "var(--collie-danger)"
          : "var(--collie-text-secondary)",
        borderColor: active
          ? "var(--collie-accent)"
          : "var(--collie-border)",
      }}
    >
      {dotColor && (
        <span
          className="w-2 h-2 rounded-full shrink-0"
          style={{ backgroundColor: dotColor }}
        />
      )}
      <span>{label}</span>
      <span className="tabular-nums opacity-75">{count}</span>
    </button>
  );
}

function CiStatusBadge({ status }: { status?: string | null }) {
  if (!status) return null;
  if (status === "success") {
    return (
      <span
        className="inline-flex items-center gap-1"
        style={{ color: "var(--collie-success)" }}
      >
        <CheckCircle2 className="w-3 h-3" strokeWidth={1.8} />
        CI 通过
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span
        className="inline-flex items-center gap-1 font-medium"
        style={{ color: "var(--collie-danger)" }}
      >
        <XCircle className="w-3 h-3" strokeWidth={1.8} />
        CI 失败
      </span>
    );
  }
  if (status === "running") {
    return (
      <span
        className="inline-flex items-center gap-1"
        style={{ color: "var(--collie-accent-text)" }}
      >
        <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.8} />
        CI 运行中
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1"
      style={{ color: "var(--collie-warning)" }}
    >
      <Clock className="w-3 h-3" strokeWidth={1.8} />
      CI {status}
    </span>
  );
}
