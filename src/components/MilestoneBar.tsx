import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  Flag,
  Search,
  User,
  Users,
  UserX,
  X,
} from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import type { BoardInfo, ProjectConfig, ProjectSnapshot } from "../types/collie";
import {
  computeMilestoneProgress,
  isIssueAssignedToUser,
  UNASSIGNED_MEMBER_ID,
  type BoardSortMode,
} from "../utils/boardHelpers";
import { UserAvatar } from "./CollieMark";

const SORT_OPTIONS: ReadonlyArray<{
  value: BoardSortMode;
  label: string;
  hint: string;
}> = [
  { value: "board", label: "看板顺序", hint: "可拖拽排序" },
  { value: "iid_desc", label: "Issue 号倒序", hint: "#↓" },
  { value: "iid_asc", label: "Issue 号正序", hint: "#↑" },
  { value: "updated_desc", label: "最近更新", hint: "更新时间" },
];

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
  const boardSortMode = useCollieStore((s) => s.boardSortMode);
  const setScopeFilter = useCollieStore((s) => s.setScopeFilter);
  const setMilestoneFilter = useCollieStore((s) => s.setMilestoneFilter);
  const setMemberFilter = useCollieStore((s) => s.setMemberFilter);
  const setBoardSortMode = useCollieStore((s) => s.setBoardSortMode);

  const [milestoneMenuOpen, setMilestoneMenuOpen] = useState(false);
  const [memberPickerOpen, setMemberPickerOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [memberQuery, setMemberQuery] = useState("");
  const milestoneMenuRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (milestoneMenuRef.current && !milestoneMenuRef.current.contains(target)) {
        setMilestoneMenuOpen(false);
      }
      if (pickerRef.current && !pickerRef.current.contains(target)) {
        setMemberPickerOpen(false);
      }
      if (sortMenuRef.current && !sortMenuRef.current.contains(target)) {
        setSortMenuOpen(false);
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
    return computeMilestoneProgress(
      board,
      scopedIssues,
      milestoneFilter,
      project.doneLabels
    );
  }, [
    board,
    snapshot.issues,
    milestoneFilter,
    memberFilter,
    scopeFilter,
    account,
    project.doneLabels,
  ]);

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

  const hasCurrentUser = Boolean(account?.userId != null || account?.username);

  const myIssueCount = useMemo(() => {
    if (!hasCurrentUser) return 0;
    const scoped =
      milestoneFilter === null
        ? snapshot.issues
        : snapshot.issues.filter((i) => i.milestone?.id === milestoneFilter);
    return scoped.filter((i) =>
      isIssueAssignedToUser(i, account?.userId, account?.username)
    ).length;
  }, [snapshot.issues, milestoneFilter, hasCurrentUser, account]);

  const isMyIssuesActive =
    (scopeFilter === "mine" && memberFilter === null) ||
    (memberFilter !== null &&
      ((account?.userId != null && memberFilter === account.userId) ||
        Boolean(
          account?.username &&
            snapshot.members.some(
              (m) =>
                m.id === memberFilter &&
                m.username.toLowerCase() === account.username!.toLowerCase()
            )
        )));

  const toggleMyIssues = () => {
    if (!hasCurrentUser) return;
    if (isMyIssuesActive) {
      setMemberFilter(null);
      setScopeFilter("all");
    } else {
      setScopeFilter("mine");
    }
  };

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

  const selectedMilestone = useMemo(
    () => snapshot.milestones.find((ms) => ms.id === milestoneFilter) ?? null,
    [snapshot.milestones, milestoneFilter]
  );

  return (
    <div
      className="px-6 py-4 border-b flex flex-wrap items-center gap-6 shrink-0 relative z-20"
      style={{
        borderColor: "var(--collie-border)",
        background: "var(--collie-shell-bg)",
      }}
    >
      {/* Milestone Selector (matches TopBar project dropdown style) */}
      <div className="relative shrink-0" ref={milestoneMenuRef}>
        <button
          type="button"
          onClick={() => setMilestoneMenuOpen((v) => !v)}
          className="collie-ghost h-9 px-2.5 rounded-lg flex items-center gap-2 text-[14px] font-semibold max-w-[260px]"
          style={{ color: "var(--collie-text-primary)" }}
          aria-label="选择 Milestone"
        >
          <Flag
            className="w-4 h-4 shrink-0"
            strokeWidth={1.6}
            style={{ color: "var(--collie-text-muted)" }}
          />
          <span className="truncate">
            {selectedMilestone ? selectedMilestone.title : "全部 Milestone"}
          </span>
          {selectedMilestone?.dueDate && (
            <span className="collie-mono-meta shrink-0">
              {selectedMilestone.dueDate.slice(5)}
            </span>
          )}
          <ChevronDown
            className="w-4 h-4 shrink-0"
            strokeWidth={1.6}
            style={{ color: "var(--collie-text-muted)" }}
          />
        </button>

        {milestoneMenuOpen && (
          <div className="glass-popover absolute left-0 top-11 w-72 rounded-xl p-1.5 z-50">
            <button
              type="button"
              onClick={() => {
                setMilestoneFilter(null);
                setMilestoneMenuOpen(false);
              }}
              className="w-full px-3 py-2 rounded-lg flex items-center justify-between text-left text-[13.5px] transition-colors"
              style={{
                background:
                  milestoneFilter === null
                    ? "var(--collie-accent-soft)"
                    : "transparent",
                color:
                  milestoneFilter === null
                    ? "var(--collie-accent-text)"
                    : "var(--collie-text-primary)",
              }}
            >
              <span className="font-medium">全部 Milestone</span>
              {milestoneFilter === null && (
                <Check className="w-4 h-4" strokeWidth={1.6} />
              )}
            </button>

            {snapshot.milestones.length > 0 && (
              <div
                className="my-1.5 border-t"
                style={{ borderColor: "var(--collie-border)" }}
              />
            )}

            <div className="max-h-64 overflow-y-auto collie-scroll space-y-0.5">
              {snapshot.milestones.map((ms) => {
                const isSelected = milestoneFilter === ms.id;
                return (
                  <button
                    key={ms.id}
                    type="button"
                    onClick={() => {
                      setMilestoneFilter(ms.id);
                      setMilestoneMenuOpen(false);
                    }}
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
              {snapshot.milestones.length === 0 && (
                <div
                  className="px-3 py-4 text-[13px] text-center"
                  style={{ color: "var(--collie-text-muted)" }}
                >
                  暂无活跃 Milestone
                </div>
              )}
            </div>
          </div>
        )}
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

      {/* Right Controls: Quick "我的" Toggle + Sort Mode Picker + Compact Searchable Member Picker */}
      <div className="ml-auto flex items-center gap-2 shrink-0">
        {hasCurrentUser && (
          <button
            type="button"
            onClick={toggleMyIssues}
            className="h-8 px-2.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors hover:bg-[var(--collie-glass-hover)]"
            style={{
              background: isMyIssuesActive
                ? "var(--collie-accent-soft)"
                : "var(--collie-glass-subtle)",
              color: isMyIssuesActive
                ? "var(--collie-accent-text)"
                : "var(--collie-text-primary)",
            }}
            title={
              isMyIssuesActive
                ? "当前仅看指派给我的 Issue（再次点击恢复全员）"
                : "快捷切换：仅看指派给我的 Issue"
            }
            aria-pressed={isMyIssuesActive}
          >
            <User
              className="w-3.5 h-3.5 shrink-0"
              strokeWidth={1.7}
              style={{
                color: isMyIssuesActive
                  ? "var(--collie-accent-text)"
                  : "var(--collie-text-muted)",
              }}
            />
            <span>我的</span>
            <span
              className="collie-mono-meta"
              style={
                isMyIssuesActive
                  ? { color: "var(--collie-accent-text)" }
                  : undefined
              }
            >
              {myIssueCount}
            </span>
          </button>
        )}

        <div className="relative shrink-0" ref={sortMenuRef}>
          <button
            type="button"
            onClick={() => setSortMenuOpen((v) => !v)}
            className="h-8 px-2.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors hover:bg-[var(--collie-glass-hover)]"
            style={{
              background:
                boardSortMode !== "board"
                  ? "var(--collie-accent-soft)"
                  : "var(--collie-glass-subtle)",
              color:
                boardSortMode !== "board"
                  ? "var(--collie-accent-text)"
                  : "var(--collie-text-primary)",
            }}
            title="切换 Issue 排序方式"
            aria-label="排序方式"
          >
            <ArrowUpDown
              className="w-3.5 h-3.5 shrink-0"
              strokeWidth={1.6}
              style={{
                color:
                  boardSortMode !== "board"
                    ? "var(--collie-accent-text)"
                    : "var(--collie-text-muted)",
              }}
            />
            <span>
              {SORT_OPTIONS.find((o) => o.value === boardSortMode)?.label ??
                "看板顺序"}
            </span>
            <ChevronDown
              className="w-3.5 h-3.5 shrink-0"
              strokeWidth={1.6}
              style={{ color: "var(--collie-text-muted)" }}
            />
          </button>

          {sortMenuOpen && (
            <div className="glass-popover absolute right-0 top-10 w-52 rounded-xl p-1.5 z-50 space-y-0.5">
              {SORT_OPTIONS.map((opt) => {
                const active = boardSortMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setBoardSortMode(opt.value);
                      setSortMenuOpen(false);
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
                    <span className="font-medium">{opt.label}</span>
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                      <span className="collie-mono-meta">{opt.hint}</span>
                      {active && (
                        <Check className="w-3.5 h-3.5" strokeWidth={1.6} />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {(memberCounts.length > 0 || unassignedCount > 0) && (
        <div className="relative shrink-0" ref={pickerRef}>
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
                  <span>{scopeFilter === "mine" ? "按成员" : "全员"}</span>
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
    </div>
  );
}
