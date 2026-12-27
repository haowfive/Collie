import { useMemo } from "react";
import { Flag } from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import type { BoardInfo, ProjectConfig, ProjectSnapshot } from "../types/collie";
import {
  computeMilestoneProgress,
  isIssueAssignedToUser,
} from "../utils/boardHelpers";
import { UserAvatar } from "./CollieMark";

interface MilestoneBarProps {
  project: ProjectConfig;
  snapshot: ProjectSnapshot;
  board: BoardInfo | null;
}

export function MilestoneBar({ project, snapshot, board }: MilestoneBarProps) {
  const settings = useCollieStore((s) => s.settings);
  const scopeFilter = useCollieStore((s) => s.scopeFilter);
  const milestoneFilter = useCollieStore((s) => s.milestoneFilter);
  const memberFilter = useCollieStore((s) => s.memberFilter);
  const setScopeFilter = useCollieStore((s) => s.setScopeFilter);
  const setMilestoneFilter = useCollieStore((s) => s.setMilestoneFilter);
  const setMemberFilter = useCollieStore((s) => s.setMemberFilter);

  const account = useMemo(
    () => settings?.accounts.find((a) => a.id === project.accountId) ?? null,
    [settings, project.accountId]
  );

  const progress = useMemo(() => {
    if (!board) {
      return { total: 0, completed: 0, percentage: 0, segments: [] };
    }
    const scopedIssues = snapshot.issues.filter((issue) => {
      if (memberFilter !== null) {
        return issue.assignees.some((a) => a.id === memberFilter);
      }
      if (scopeFilter === "mine") {
        return isIssueAssignedToUser(issue, account?.userId, account?.username);
      }
      return true;
    });
    return computeMilestoneProgress(board, scopedIssues, milestoneFilter);
  }, [board, snapshot.issues, milestoneFilter, memberFilter, scopeFilter, account]);

  const memberCounts = useMemo(() => {
    const scoped =
      milestoneFilter === null
        ? snapshot.issues
        : snapshot.issues.filter((i) => i.milestone?.id === milestoneFilter);

    const counts = new Map<number, number>();
    for (const issue of scoped) {
      for (const assignee of issue.assignees) {
        counts.set(assignee.id, (counts.get(assignee.id) ?? 0) + 1);
      }
    }
    return snapshot.members
      .map((member) => ({
        member,
        count: counts.get(member.id) ?? 0,
      }))
      .sort((a, b) => b.count - a.count);
  }, [snapshot.issues, snapshot.members, milestoneFilter]);

  if (project.role !== "manager") {
    return null;
  }

  return (
    <div
      className="px-6 py-4 border-b flex flex-wrap items-center gap-6 shrink-0"
      style={{
        borderColor: "var(--collie-border)",
        background: "var(--collie-shell-bg)",
      }}
    >
      {/* Milestone Selector */}
      <div className="flex items-center gap-2 shrink-0">
        <Flag
          className="w-4 h-4 shrink-0"
          strokeWidth={1.6}
          style={{ color: "var(--collie-text-muted)" }}
        />
        <select
          value={milestoneFilter ?? ""}
          onChange={(e) =>
            setMilestoneFilter(e.target.value ? Number(e.target.value) : null)
          }
          className="collie-ghost h-8 px-2 rounded-lg text-[13.5px] font-medium max-w-[200px] cursor-pointer"
          style={{ color: "var(--collie-text-primary)" }}
          aria-label="选择 Milestone"
        >
          <option value="">全部 Milestone</option>
          {snapshot.milestones.map((ms) => (
            <option key={ms.id} value={ms.id}>
              {ms.title}
              {ms.dueDate ? ` · ${ms.dueDate}` : ""}
            </option>
          ))}
        </select>
      </div>

      {/* 20px Tabular Completion + Clean 6px Segmented Bar */}
      <div className="flex items-center gap-3.5 flex-1 min-w-[220px] max-w-[400px]">
        <div className="flex items-baseline gap-1.5 shrink-0">
          <span className="text-[20px] font-semibold leading-none tabular-nums tracking-[-0.02em]">
            {progress.percentage}%
          </span>
          <span className="collie-mono-meta">
            {progress.completed}/{progress.total}
          </span>
        </div>
        <div
          className="flex-1 h-1.5 rounded-full overflow-hidden flex"
          style={{ background: "var(--collie-glass-hover)" }}
        >
          {progress.segments.map((seg) => (
            <div
              key={seg.listId}
              style={{
                width: `${seg.percentage}%`,
                backgroundColor: seg.color,
              }}
              title={`${seg.title}：${seg.count} 项 (${Math.round(seg.percentage)}%)`}
            />
          ))}
        </div>
      </div>

      {/* Quiet Borderless Member Filter Chips */}
      {memberCounts.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto collie-scroll ml-auto">
          <button
            type="button"
            onClick={() => {
              setMemberFilter(null);
              setScopeFilter("all");
            }}
            className="h-7 px-2.5 rounded-lg text-[12.5px] font-medium transition-colors shrink-0"
            style={{
              background:
                memberFilter === null && scopeFilter === "all"
                  ? "var(--collie-accent-soft)"
                  : "transparent",
              color:
                memberFilter === null && scopeFilter === "all"
                  ? "var(--collie-accent-text)"
                  : "var(--collie-text-secondary)",
            }}
          >
            全员
          </button>
          {memberCounts.map(({ member, count }) => {
            const active = memberFilter === member.id;
            return (
              <button
                key={member.id}
                type="button"
                onClick={() => setMemberFilter(active ? null : member.id)}
                className="h-7 px-2.5 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors shrink-0 hover:bg-[var(--collie-glass-hover)]"
                style={{
                  background: active
                    ? "var(--collie-accent-soft)"
                    : "transparent",
                  color: active
                    ? "var(--collie-accent-text)"
                    : "var(--collie-text-secondary)",
                }}
              >
                <UserAvatar user={member} size="xs" />
                <span>{member.name}</span>
                <span className="collie-mono-meta">{count}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
