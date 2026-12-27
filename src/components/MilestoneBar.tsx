import { useMemo } from "react";
import { Flag, Users } from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import type { BoardInfo, ProjectConfig, ProjectSnapshot } from "../types/collie";
import { computeMilestoneProgress } from "../utils/boardHelpers";
import { UserAvatar } from "./CollieMark";

interface MilestoneBarProps {
  project: ProjectConfig;
  snapshot: ProjectSnapshot;
  board: BoardInfo | null;
}

export function MilestoneBar({ project, snapshot, board }: MilestoneBarProps) {
  const milestoneFilter = useCollieStore((s) => s.milestoneFilter);
  const memberFilter = useCollieStore((s) => s.memberFilter);
  const setMilestoneFilter = useCollieStore((s) => s.setMilestoneFilter);
  const setMemberFilter = useCollieStore((s) => s.setMemberFilter);

  const progress = useMemo(() => {
    if (!board) {
      return { total: 0, completed: 0, percentage: 0, segments: [] };
    }
    return computeMilestoneProgress(board, snapshot.issues, milestoneFilter);
  }, [board, snapshot.issues, milestoneFilter]);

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
      className="px-4 py-2 border-b flex flex-wrap items-center gap-3 shrink-0"
      style={{
        borderColor: "var(--collie-border)",
        background: "var(--collie-glass-subtle)",
      }}
    >
      {/* Milestone Selector */}
      <div className="flex items-center gap-1.5 shrink-0">
        <Flag
          className="w-3.5 h-3.5"
          strokeWidth={1.8}
          style={{ color: "var(--collie-accent)" }}
        />
        <select
          value={milestoneFilter ?? ""}
          onChange={(e) =>
            setMilestoneFilter(e.target.value ? Number(e.target.value) : null)
          }
          className="glass-input h-7 px-2 rounded-lg text-xs font-medium max-w-[190px]"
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

      {/* Segmented Multi-Color Progress Bar */}
      <div className="flex items-center gap-2.5 flex-1 min-w-[200px] max-w-[380px]">
        <div
          className="flex-1 h-2 rounded-full overflow-hidden flex"
          style={{ background: "var(--collie-border)" }}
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
        <span
          className="tabular-nums text-xs font-medium shrink-0"
          style={{ color: "var(--collie-text-secondary)" }}
        >
          {progress.completed}/{progress.total} ({progress.percentage}%)
        </span>
      </div>

      {/* Member Quick-Filter Pills */}
      {memberCounts.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto collie-scroll ml-auto">
          <Users
            className="w-3.5 h-3.5 shrink-0"
            strokeWidth={1.75}
            style={{ color: "var(--collie-text-muted)" }}
          />
          <button
            type="button"
            onClick={() => setMemberFilter(null)}
            className="h-6 px-2 rounded-md text-[11px] font-medium transition-colors shrink-0"
            style={{
              background:
                memberFilter === null
                  ? "var(--collie-accent-soft)"
                  : "transparent",
              color:
                memberFilter === null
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
                onClick={() =>
                  setMemberFilter(active ? null : member.id)
                }
                className="h-6 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-colors shrink-0 border"
                style={{
                  background: active
                    ? "var(--collie-accent-soft)"
                    : "var(--collie-glass-bg)",
                  color: active
                    ? "var(--collie-accent-text)"
                    : "var(--collie-text-secondary)",
                  borderColor: active
                    ? "var(--collie-accent)"
                    : "var(--collie-border)",
                }}
              >
                <UserAvatar user={member} size="xs" />
                <span>{member.name}</span>
                <span className="tabular-nums opacity-75">{count}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
