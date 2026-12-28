import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Flag, Search, Users, UserX, X } from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import type { BoardInfo, ProjectConfig, ProjectSnapshot } from "../types/collie";
import {
  computeMilestoneProgress,
  isIssueAssignedToUser,
  UNASSIGNED_MEMBER_ID,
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

  const [memberPickerOpen, setMemberPickerOpen] = useState(false);
  const [memberQuery, setMemberQuery] = useState("");
  const pickerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setMemberPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  useEffect(() => {
    if (!memberPickerOpen) {
      setMemberQuery("");
      return;
    }
    const t = setTimeout(() => searchInputRef.current?.focus(), 20);
    return () => clearTimeout(t);
  }, [memberPickerOpen]);

  const account = useMemo(
    () => settings?.accounts.find((a) => a.id === project.accountId) ?? null,
    [settings, project.accountId]
  );

  const progress = useMemo(() => {
    if (!board) {
      return { total: 0, completed: 0, percentage: 0, segments: [] };
    }
    const scopedIssues = snapshot.issues.filter((issue) => {
      if (memberFilter === UNASSIGNED_MEMBER_ID) {
        return issue.assignees.length === 0;
      }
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

  const scopedTotalCount = useMemo(() => {
    if (milestoneFilter === null) return snapshot.issues.length;
    return snapshot.issues.filter((i) => i.milestone?.id === milestoneFilter)
      .length;
  }, [snapshot.issues, milestoneFilter]);

  const unassignedCount = useMemo(() => {
    const scoped =
      milestoneFilter === null
        ? snapshot.issues
        : snapshot.issues.filter((i) => i.milestone?.id === milestoneFilter);
    return scoped.filter((i) => i.assignees.length === 0).length;
  }, [snapshot.issues, milestoneFilter]);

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
      .sort((a, b) => b.count - a.count || a.member.name.localeCompare(b.member.name));
  }, [snapshot.issues, snapshot.members, milestoneFilter]);

  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    if (!q) return memberCounts;
    return memberCounts.filter(
      ({ member }) =>
        member.name.toLowerCase().includes(q) ||
        member.username.toLowerCase().includes(q)
    );
  }, [memberCounts, memberQuery]);

  const selectedMemberEntry = useMemo(
    () => memberCounts.find(({ member }) => member.id === memberFilter) ?? null,
    [memberCounts, memberFilter]
  );

  const isUnassignedSelected = memberFilter === UNASSIGNED_MEMBER_ID;
  const showUnassignedOption = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    if (!q) return true;
    return "未指派".includes(q) || "unassigned".includes(q);
  }, [memberQuery]);

  return (
    <div
      className="px-6 py-4 border-b flex flex-wrap items-center gap-6 shrink-0 relative z-20"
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

      {/* Compact Searchable Member Picker */}
      {(memberCounts.length > 0 || unassignedCount > 0) && (
        <div className="relative ml-auto shrink-0" ref={pickerRef}>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setMemberPickerOpen((v) => !v)}
              className="h-8 px-2.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-2 transition-colors hover:bg-[var(--collie-glass-hover)]"
              style={{
                background:
                  selectedMemberEntry || isUnassignedSelected
                    ? "var(--collie-accent-soft)"
                    : "var(--collie-glass-subtle)",
                color:
                  selectedMemberEntry || isUnassignedSelected
                    ? "var(--collie-accent-text)"
                    : "var(--collie-text-primary)",
              }}
              aria-label="按成员筛选"
            >
              {isUnassignedSelected ? (
                <>
                  <UserX className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                  <span>未指派</span>
                  <span className="collie-mono-meta">{unassignedCount}</span>
                </>
              ) : selectedMemberEntry ? (
                <>
                  <UserAvatar user={selectedMemberEntry.member} size="xs" />
                  <span className="max-w-[120px] truncate">
                    {selectedMemberEntry.member.name}
                  </span>
                  <span className="collie-mono-meta">
                    {selectedMemberEntry.count}
                  </span>
                </>
              ) : (
                <>
                  <Users
                    className="w-3.5 h-3.5 shrink-0"
                    strokeWidth={1.6}
                    style={{ color: "var(--collie-text-muted)" }}
                  />
                  <span>
                    {scopeFilter === "mine" ? "仅看我的" : "全员"}
                  </span>
                  <span className="collie-mono-meta">{memberCounts.length}人</span>
                </>
              )}
              <ChevronDown
                className="w-3.5 h-3.5 shrink-0"
                strokeWidth={1.6}
                style={{ color: "var(--collie-text-muted)" }}
              />
            </button>

            {(selectedMemberEntry || isUnassignedSelected) && (
              <button
                type="button"
                onClick={() => {
                  setMemberFilter(null);
                  setScopeFilter("all");
                }}
                className="collie-ghost w-7 h-7 rounded-lg flex items-center justify-center"
                title="清除成员筛选"
                aria-label="清除成员筛选"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.6} />
              </button>
            )}
          </div>

          {memberPickerOpen && (
            <div className="glass-popover absolute right-0 top-10 w-64 rounded-xl overflow-hidden z-50 flex flex-col">
              {/* Member Search Input */}
              <div
                className="px-3 h-10 flex items-center gap-2 border-b shrink-0"
                style={{ borderColor: "var(--collie-border)" }}
              >
                <Search
                  className="w-3.5 h-3.5 shrink-0"
                  strokeWidth={1.6}
                  style={{ color: "var(--collie-text-muted)" }}
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={memberQuery}
                  onChange={(e) => setMemberQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setMemberPickerOpen(false);
                    } else if (e.key === "Enter" && filteredMembers.length === 1) {
                      e.preventDefault();
                      setMemberFilter(filteredMembers[0].member.id);
                      setMemberPickerOpen(false);
                    }
                  }}
                  placeholder="搜索成员姓名或用户名"
                  className="flex-1 bg-transparent text-[13px] focus:outline-none"
                  style={{ color: "var(--collie-text-primary)" }}
                />
                {memberQuery && (
                  <button
                    type="button"
                    onClick={() => setMemberQuery("")}
                    className="collie-ghost w-5 h-5 rounded flex items-center justify-center"
                    aria-label="清空搜索"
                  >
                    <X className="w-3 h-3" strokeWidth={1.6} />
                  </button>
                )}
              </div>

              {/* Member List */}
              <div className="max-h-64 overflow-y-auto collie-scroll p-1.5 space-y-0.5">
                {!memberQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setMemberFilter(null);
                      setScopeFilter("all");
                      setMemberPickerOpen(false);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-[13px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                    style={{
                      background:
                        memberFilter === null && scopeFilter === "all"
                          ? "var(--collie-accent-soft)"
                          : "transparent",
                      color:
                        memberFilter === null && scopeFilter === "all"
                          ? "var(--collie-accent-text)"
                          : "var(--collie-text-primary)",
                    }}
                  >
                    <span className="inline-flex items-center gap-2 font-medium">
                      <Users className="w-3.5 h-3.5" strokeWidth={1.6} />
                      <span>全员</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="collie-mono-meta">{scopedTotalCount}</span>
                      {memberFilter === null && scopeFilter === "all" && (
                        <Check className="w-3.5 h-3.5" strokeWidth={1.6} />
                      )}
                    </span>
                  </button>
                )}

                {showUnassignedOption && (
                  <button
                    type="button"
                    onClick={() => {
                      setMemberFilter(
                        isUnassignedSelected ? null : UNASSIGNED_MEMBER_ID
                      );
                      setMemberPickerOpen(false);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-[13px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                    style={{
                      background: isUnassignedSelected
                        ? "var(--collie-accent-soft)"
                        : "transparent",
                      color: isUnassignedSelected
                        ? "var(--collie-accent-text)"
                        : "var(--collie-text-primary)",
                    }}
                  >
                    <span className="inline-flex items-center gap-2 font-medium">
                      <UserX className="w-3.5 h-3.5" strokeWidth={1.6} />
                      <span>未指派</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="collie-mono-meta">{unassignedCount}</span>
                      {isUnassignedSelected && (
                        <Check className="w-3.5 h-3.5" strokeWidth={1.6} />
                      )}
                    </span>
                  </button>
                )}

                {filteredMembers.length === 0 && !showUnassignedOption ? (
                  <div
                    className="py-6 text-center text-[12.5px]"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    未找到匹配成员
                  </div>
                ) : (
                  filteredMembers.map(({ member, count }) => {
                    const active = memberFilter === member.id;
                    return (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => {
                          setMemberFilter(active ? null : member.id);
                          setMemberPickerOpen(false);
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
                          <UserAvatar user={member} size="xs" />
                          <span className="truncate font-medium">
                            {member.name}
                          </span>
                          <span className="collie-mono-meta truncate">
                            @{member.username}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <span className="collie-mono-meta">{count}</span>
                          {active && (
                            <Check className="w-3.5 h-3.5" strokeWidth={1.6} />
                          )}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
