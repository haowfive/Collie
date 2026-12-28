import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  FileText,
  Maximize2,
  RefreshCw,
  Search,
  Settings,
  WifiOff,
} from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import type { IssueItem, LabelInfo } from "../types/collie";
import {
  classifyIssuesIntoLists,
  filterTodosByProject,
  formatRelativeTime,
  isIssueAssignedToUser,
  isIssueCompleted,
  isMissingActualTime,
  isMissingTimeReminderForUser,
  isMrRelevantToUser,
  shouldIncludeOverviewIssue,
  shouldIncludeOverviewMr,
} from "../utils/boardHelpers";
import { getMrReviewStageMeta } from "../utils/mrReview";
import { CollieMark, LabelChip, UserAvatar } from "./CollieMark";
import { MrReviewStageBadge } from "./mr/MrReviewControls";
import { SlidingSegmented, SlidingUnderlineTabs } from "./SlidingTabs";

type CompactTab = "board" | "mentions" | "mrs";

function buildQuietRowMeta(issue: IssueItem, visibleLabels: LabelInfo[]): ReactNode[] {
  const signals: ReactNode[] = [];

  if (issue.hasMentionForMe) {
    signals.push(
      <span
        key="mention"
        className="inline-flex items-center gap-1 px-1.5 py-[3px] rounded-md text-[10.5px] font-medium leading-none"
        style={{
          background: "var(--collie-danger-soft)",
          color: "var(--collie-danger)",
        }}
      >
        <span
          className="w-[5px] h-[5px] rounded-full"
          style={{ background: "var(--collie-danger)" }}
        />
        @我
      </span>
    );
  }

  if (signals.length < 2 && isMissingActualTime(issue)) {
    signals.push(
      <span
        key="missing-time"
        className="inline-flex items-center gap-1 px-1.5 py-[3px] rounded-md text-[10.5px] font-medium leading-none"
        style={{
          background: "var(--collie-warning-soft)",
          color: "var(--collie-warning)",
        }}
      >
        <span
          className="w-[5px] h-[5px] rounded-full"
          style={{ background: "var(--collie-warning)" }}
        />
        缺工时
      </span>
    );
  }

  for (const lb of visibleLabels) {
    if (signals.length >= 2) break;
    signals.push(<LabelChip key={`lb-${lb.name}`} label={lb} size="xs" />);
  }

  return signals;
}

export function CompactPopover() {
  const settings = useCollieStore((s) => s.settings);
  const activeView = useCollieStore((s) => s.activeView);
  const activeProjectId = useCollieStore((s) => s.activeProjectId);
  const activeBoardIds = useCollieStore((s) => s.activeBoardIds);
  const overview = useCollieStore((s) => s.overview);
  const snapshots = useCollieStore((s) => s.snapshots);
  const syncing = useCollieStore((s) => s.syncing);

  const selectOverview = useCollieStore((s) => s.selectOverview);
  const selectProject = useCollieStore((s) => s.selectProject);
  const syncActive = useCollieStore((s) => s.syncActive);
  const setWindowMode = useCollieStore((s) => s.setWindowMode);
  const hideWindow = useCollieStore((s) => s.hideWindow);
  const openDetail = useCollieStore((s) => s.openDetail);
  const openTodoDetail = useCollieStore((s) => s.openTodoDetail);
  const markTodoDone = useCollieStore((s) => s.markTodoDone);
  const setShowMissingTime = useCollieStore((s) => s.setShowMissingTime);
  const setShowWeeklyReport = useCollieStore((s) => s.setShowWeeklyReport);
  const setShowSettings = useCollieStore((s) => s.setShowSettings);
  const setShowQuickSearch = useCollieStore((s) => s.setShowQuickSearch);
  const enableDemoMode = useCollieStore((s) => s.enableDemoMode);

  const [compactTab, setCompactTab] = useState<CompactTab>("board");
  const [compactScope, setCompactScope] = useState<"mine" | "all">("mine");
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const [collapsedLanes, setCollapsedLanes] = useState<Record<string, boolean>>(
    {}
  );
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setProjectPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const enabledProjects = useMemo(
    () => (settings?.projects ?? []).filter((p) => p.enabled),
    [settings]
  );

  const accountsById = useMemo(
    () => new Map((settings?.accounts ?? []).map((a) => [a.id, a])),
    [settings]
  );

  const offlineAccountIds = useMemo(() => {
    const set = new Set<string>();
    for (const st of overview?.accountStatuses ?? []) {
      if (st.offline) set.add(st.accountId);
    }
    return set;
  }, [overview]);

  const activeProject = useMemo(
    () =>
      activeView === "project" && activeProjectId
        ? enabledProjects.find((p) => p.id === activeProjectId) ?? null
        : null,
    [activeView, activeProjectId, enabledProjects]
  );

  const todos = useMemo(
    () => filterTodosByProject(overview?.todos ?? [], activeProject),
    [overview, activeProject]
  );

  const targetProjects = useMemo(
    () => (activeProject ? [activeProject] : enabledProjects),
    [activeProject, enabledProjects]
  );

  const missingTimeCount = useMemo(() => {
    let count = 0;
    for (const proj of targetProjects) {
      const snap = snapshots[proj.id];
      if (!snap) continue;
      const acc = accountsById.get(proj.accountId);
      for (const issue of snap.issues) {
        if (!isMissingTimeReminderForUser(issue, acc?.userId, acc?.username)) {
          continue;
        }
        count += 1;
      }
    }
    return count;
  }, [targetProjects, snapshots, accountsById]);

  const compactLanes = useMemo(() => {
    if (activeProject) {
      const snap = snapshots[activeProject.id];
      if (!snap) return [];
      const acc = accountsById.get(activeProject.accountId);
      const boardId =
        activeBoardIds[activeProject.id] ??
        snap.activeBoardId ??
        snap.boards[0]?.id;
      const board =
        snap.boards.find((b) => b.id === boardId) ?? snap.boards[0] ?? null;
      const filteredIssues = snap.issues.filter((i) =>
        compactScope === "mine"
          ? isIssueAssignedToUser(i, acc?.userId, acc?.username)
          : true
      );
      if (!board) {
        return [
          {
            id: "all-open",
            title: "未关闭",
            color: "#4f46e5",
            showAssignee: activeProject.role === "manager",
            items: filteredIssues
              .filter((i) => i.state === "opened")
              .map((issue) => ({ issue, visibleLabels: issue.labels })),
          },
        ];
      }
      return classifyIssuesIntoLists(board, filteredIssues)
        .filter((col) => col.list.listType !== "closed" || col.cards.length > 0)
        .map((col) => ({
          id: col.list.id,
          title: col.list.title,
          color: col.list.color ?? "#64748b",
          showAssignee: activeProject.role === "manager",
          items: col.cards.map((x) => ({
            issue: x.issue,
            visibleLabels: x.remainingLabels,
          })),
        }));
    }

    return enabledProjects
      .map((proj) => {
        const snap = snapshots[proj.id];
        const acc = accountsById.get(proj.accountId);
        const board =
          snap?.boards.find((b) => b.id === snap.activeBoardId) ??
          snap?.boards[0] ??
          null;
        const items = (snap?.issues ?? [])
          .filter(
            (i) =>
              i.state === "opened" &&
              !isIssueCompleted(i, board, proj.doneLabels)
          )
          .filter((i) =>
            shouldIncludeOverviewIssue(
              i,
              proj,
              compactScope,
              acc?.userId,
              acc?.username
            )
          )
          .map((issue) => ({ issue, visibleLabels: issue.labels }));
        return {
          id: proj.id,
          title: proj.name,
          color: proj.role === "manager" ? "#4f46e5" : "#15803d",
          showAssignee: proj.role === "manager",
          items,
        };
      })
      .filter((lane) => lane.items.length > 0);
  }, [
    activeProject,
    enabledProjects,
    snapshots,
    accountsById,
    activeBoardIds,
    compactScope,
  ]);

  const compactMrs = useMemo(() => {
    const out = [];
    for (const proj of targetProjects) {
      const snap = snapshots[proj.id];
      if (!snap) continue;
      const acc = accountsById.get(proj.accountId);
      for (const mr of snap.mergeRequests) {
        if (mr.state !== "opened") continue;
        const included = activeProject
          ? compactScope === "mine"
            ? isMrRelevantToUser(mr, acc?.userId, acc?.username)
            : true
          : shouldIncludeOverviewMr(
              mr,
              proj,
              compactScope,
              acc?.userId,
              acc?.username
            );
        if (!included) continue;
        out.push({ proj, mr });
      }
    }
    return out;
  }, [targetProjects, activeProject, snapshots, accountsById, compactScope]);

  const needsOnboarding =
    !settings?.demoMode && (settings?.accounts.length ?? 0) === 0;

  return (
    <div
      className="h-full w-full flex flex-col overflow-hidden"
      style={{ background: "var(--collie-shell-bg)" }}
    >
      {/* Quiet Borderless Header (no macOS traffic lights in compact popover) */}
      <header
        data-tauri-drag-region
        className="h-11 px-3.5 flex items-center justify-between gap-1.5 border-b shrink-0 relative z-30"
        style={{ borderColor: "var(--collie-border)" }}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1 relative" ref={pickerRef}>
          <span
            className="flex items-center justify-center shrink-0"
            style={{ color: "var(--collie-text-primary)" }}
          >
            <CollieMark className="w-[18px] h-[18px]" />
          </span>

          <button
            type="button"
            onClick={() => setProjectPickerOpen((v) => !v)}
            className="collie-ghost h-7 px-2 rounded-lg flex items-center gap-1 text-[13px] font-semibold min-w-0 max-w-[172px]"
            style={{ color: "var(--collie-text-primary)" }}
          >
            <span className="truncate">
              {activeProject ? activeProject.name : "全项目总览"}
            </span>
            <ChevronDown
              className="w-3.5 h-3.5 shrink-0"
              strokeWidth={1.6}
              style={{ color: "var(--collie-text-muted)" }}
            />
          </button>

          {projectPickerOpen && (
            <div className="absolute left-0 top-9 w-60 glass-popover rounded-xl p-1.5 z-50">
              <button
                type="button"
                onClick={() => {
                  selectOverview();
                  setProjectPickerOpen(false);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-[12.5px] transition-colors"
                style={{
                  background:
                    activeView === "overview"
                      ? "var(--collie-accent-soft)"
                      : "transparent",
                  color:
                    activeView === "overview"
                      ? "var(--collie-accent-text)"
                      : "var(--collie-text-primary)",
                }}
              >
                <span className="font-medium">全项目总览</span>
                {activeView === "overview" && (
                  <Check className="w-3.5 h-3.5" strokeWidth={1.6} />
                )}
              </button>
              {enabledProjects.length > 0 && (
                <div
                  className="my-1 border-t"
                  style={{ borderColor: "var(--collie-border)" }}
                />
              )}
              <div className="max-h-60 overflow-y-auto collie-scroll space-y-0.5">
                {enabledProjects.map((proj) => {
                  const offline = offlineAccountIds.has(proj.accountId);
                  const selected =
                    activeView === "project" && activeProjectId === proj.id;
                  return (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => {
                        selectProject(proj.id, "board");
                        setProjectPickerOpen(false);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-[12.5px] transition-colors"
                      style={{
                        background: selected
                          ? "var(--collie-accent-soft)"
                          : "transparent",
                        color: selected
                          ? "var(--collie-accent-text)"
                          : "var(--collie-text-primary)",
                      }}
                    >
                      <span className="truncate font-medium">{proj.name}</span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {offline && (
                          <WifiOff
                            className="w-3 h-3"
                            strokeWidth={1.6}
                            style={{ color: "var(--collie-text-muted)" }}
                          />
                        )}
                        <span className="collie-mono-meta !text-[10.5px]">
                          {proj.role === "manager" ? "管理" : "参与"}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowQuickSearch(true)}
            className="collie-ghost w-7 h-7 rounded-lg flex items-center justify-center"
            title="搜索 Issue / MR (⌘K)"
            aria-label="搜索"
          >
            <Search className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={() => void syncActive(true)}
            disabled={syncing}
            className="collie-ghost w-7 h-7 rounded-lg flex items-center justify-center"
            title="同步刷新 (⌘R)"
            aria-label="同步刷新"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
              strokeWidth={1.6}
            />
          </button>
          <button
            type="button"
            onClick={() => void setWindowMode("expanded")}
            className="collie-ghost w-7 h-7 rounded-lg flex items-center justify-center"
            title="展开完整看板"
            aria-label="展开完整看板"
          >
            <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="collie-ghost w-7 h-7 rounded-lg flex items-center justify-center"
            title="设置"
            aria-label="设置"
          >
            <Settings className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={() => void hideWindow()}
            className="collie-ghost w-7 h-7 rounded-lg flex items-center justify-center"
            title="收起到菜单栏 (Esc)"
            aria-label="收起到菜单栏"
          >
            <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>
        </div>
      </header>

      {/* Clean Underline Tab Bar with sliding indicator + Scope Toggle */}
      <div
        className="px-3.5 h-9 flex items-center justify-between gap-2 border-b shrink-0"
        style={{ borderColor: "var(--collie-border)" }}
      >
        <SlidingUnderlineTabs
          value={compactTab}
          onChange={setCompactTab}
          className="items-center gap-4 h-full"
          items={(
            [
              { id: "board", label: "看板", count: null },
              { id: "mentions", label: "@我", count: todos.length },
              { id: "mrs", label: "MR", count: compactMrs.length },
            ] as const
          ).map((item) => {
            const highlightMention = item.id === "mentions" && todos.length > 0;
            return {
              value: item.id,
              className:
                "h-full text-[12px] font-medium inline-flex items-center gap-1",
              content: (
                <>
                  <span>{item.label}</span>
                  {item.count !== null && (
                    <span
                      className="collie-mono-meta !text-[10.5px]"
                      style={
                        highlightMention
                          ? { color: "var(--collie-danger)", fontWeight: 600 }
                          : undefined
                      }
                    >
                      {item.count}
                    </span>
                  )}
                </>
              ),
            };
          })}
        />

        <SlidingSegmented
          value={compactScope}
          onChange={setCompactScope}
          size="xs"
          className="shrink-0"
          options={[
            { value: "mine", label: "我的" },
            { value: "all", label: "全部" },
          ]}
        />
      </div>

      {/* Main Scrollable Card List Content */}
      <div
        className="flex-1 min-h-0 overflow-y-auto collie-scroll px-3.5 py-3"
        style={{ background: "var(--collie-glass-subtle)" }}
      >
        {needsOnboarding ? (
          <div className="py-12 px-4 text-center space-y-4">
            <div
              className="w-10 h-10 rounded-2xl mx-auto flex items-center justify-center"
              style={{
                background: "var(--collie-accent-soft)",
                color: "var(--collie-accent)",
              }}
            >
              <CollieMark className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-[14px] font-semibold tracking-[-0.01em]">
                连接 GitLab 看板
              </h2>
              <p
                className="text-[12px] leading-[1.55]"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                原样同步项目看板、MR 审核合并与周报汇总。
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void enableDemoMode()}
                className="glass-btn-primary h-8 px-3.5 rounded-lg text-[12px] font-medium"
              >
                开启演示模式
              </button>
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                className="glass-pill h-8 px-3.5 rounded-lg text-[12px] font-medium"
              >
                配置 GitLab
              </button>
            </div>
          </div>
        ) : compactTab === "board" ? (
          compactLanes.every((l) => l.items.length === 0) ? (
            <div
              className="py-14 text-center text-[12px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              当前筛选下暂无 Issue
            </div>
          ) : (
            <div className="space-y-4">
              {compactLanes.map((lane) => {
                const collapsed = !!collapsedLanes[lane.id];
                return (
                  <section key={lane.id}>
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedLanes((prev) => ({
                          ...prev,
                          [lane.id]: !prev[lane.id],
                        }))
                      }
                      className="sticky -top-3 z-10 -mx-3.5 w-[calc(100%+1.75rem)] px-3.5 py-2 mb-1.5 flex items-center gap-2 text-left transition-colors"
                      style={{ background: "var(--collie-glass-subtle)" }}
                    >
                      <span
                        className="w-[3px] h-3.5 rounded-full shrink-0"
                        style={{ background: lane.color }}
                      />
                      <span
                        className="text-[13px] font-semibold tracking-[-0.01em] truncate"
                        style={{ color: "var(--collie-text-primary)" }}
                      >
                        {lane.title}
                      </span>
                      <span
                        className="collie-mono-meta !text-[10.5px] font-semibold px-1.5 py-[1px] rounded-full shrink-0"
                        style={{
                          background: "var(--collie-glass-strong)",
                          border: "1px solid var(--collie-border-strong)",
                          color: "var(--collie-text-secondary)",
                        }}
                      >
                        {lane.items.length}
                      </span>
                      <span
                        className="flex-1 h-px min-w-3"
                        style={{ background: "var(--collie-border-strong)" }}
                      />
                      {collapsed ? (
                        <ChevronRight
                          className="w-3.5 h-3.5 shrink-0"
                          strokeWidth={1.7}
                          style={{ color: "var(--collie-text-secondary)" }}
                        />
                      ) : (
                        <ChevronDown
                          className="w-3.5 h-3.5 shrink-0"
                          strokeWidth={1.7}
                          style={{ color: "var(--collie-text-secondary)" }}
                        />
                      )}
                    </button>

                    {!collapsed && lane.items.length > 0 && (
                      <div className="space-y-2">
                        {lane.items.map(({ issue, visibleLabels }) => {
                          const rowMeta = buildQuietRowMeta(issue, visibleLabels);
                          return (
                            <div
                              key={`${issue.projectId}-${issue.iid}`}
                              onClick={() =>
                                openDetail({
                                  kind: "issue",
                                  projectId: issue.projectId,
                                  iid: issue.iid,
                                  todoId: issue.todoId,
                                })
                              }
                              className="glass-card rounded-[10px] px-3 py-2.5 cursor-pointer group"
                            >
                              <p className="text-[12.5px] font-medium leading-[1.45] line-clamp-2">
                                <span className="collie-mono-meta !text-[11px] mr-1.5">
                                  #{issue.iid}
                                </span>
                                {issue.title}
                              </p>

                              {(rowMeta.length > 0 || lane.showAssignee) && (
                                <div className="mt-2 flex items-center justify-between gap-2">
                                  <div className="flex items-center flex-wrap gap-1.5 min-w-0">
                                    {rowMeta}
                                  </div>
                                  {lane.showAssignee && (
                                    <CompactAssigneeBadge
                                      assignees={issue.assignees}
                                    />
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )
        ) : compactTab === "mentions" ? (
          todos.length === 0 ? (
            <div
              className="py-14 text-center text-[12px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              暂无待回应消息
            </div>
          ) : (
            <div className="space-y-2">
              {todos.map((todo) => (
                <div
                  key={todo.id}
                  onClick={() => openTodoDetail(todo)}
                  className="glass-card rounded-[10px] px-3 py-2.5 cursor-pointer group space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="inline-flex items-center px-1.5 py-[1.5px] rounded text-[10.5px] font-semibold shrink-0 max-w-[130px] truncate"
                        style={{
                          background: "var(--collie-glass-subtle)",
                          border: "1px solid var(--collie-border-strong)",
                          color: "var(--collie-text-primary)",
                        }}
                      >
                        {todo.projectName}
                      </span>
                      <span className="collie-mono-meta !text-[10.5px] truncate">
                        {todo.targetType === "MergeRequest" ? "!" : "#"}
                        {todo.targetIid} · {formatRelativeTime(todo.createdAt)}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void markTodoDone(todo.accountId, todo.id);
                      }}
                      className="collie-ghost h-5 px-1.5 rounded-md text-[11px] font-medium shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                    >
                      已读
                    </button>
                  </div>
                  <p className="text-[12.5px] font-medium leading-[1.45] line-clamp-1">
                    {todo.targetTitle}
                  </p>
                  <p
                    className="text-[11.5px] leading-[1.45] line-clamp-1"
                    style={{ color: "var(--collie-text-secondary)" }}
                  >
                    {todo.author ? `${todo.author.name}：` : ""}
                    {todo.body}
                  </p>
                </div>
              ))}
            </div>
          )
        ) : compactMrs.length === 0 ? (
          <div
            className="py-14 text-center text-[12px]"
            style={{ color: "var(--collie-text-muted)" }}
          >
            暂无待处理的 MR
          </div>
        ) : (
          <div className="space-y-2">
            {compactMrs.map(({ proj, mr }) => (
              <div
                key={`${proj.id}-${mr.iid}`}
                onClick={() =>
                  openDetail({
                    kind: "mr",
                    projectId: proj.id,
                    iid: mr.iid,
                    todoId: mr.todoId,
                  })
                }
                className="glass-card rounded-[10px] px-3 py-2.5 cursor-pointer space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[12.5px] font-medium leading-[1.45] line-clamp-2 flex-1 min-w-0">
                    <span className="collie-mono-meta !text-[11px] mr-1.5">
                      !{mr.iid}
                    </span>
                    {mr.title}
                  </p>
                  {mr.hasConflicts && (
                    <AlertTriangle
                      className="w-3.5 h-3.5 shrink-0 mt-0.5"
                      strokeWidth={1.6}
                      style={{ color: "var(--collie-danger)" }}
                    />
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center flex-wrap gap-1.5 min-w-0">
                    <span
                      className="inline-flex items-center px-1.5 py-[1.5px] rounded text-[10.5px] font-semibold max-w-[140px] truncate"
                      style={{
                        background: "var(--collie-glass-subtle)",
                        border: "1px solid var(--collie-border-strong)",
                        color: "var(--collie-text-primary)",
                      }}
                    >
                      {proj.name}
                    </span>
                    <MrReviewStageBadge
                      stage={getMrReviewStageMeta(mr, proj)}
                      size="xs"
                    />
                    {mr.pipelineStatus && (
                      <span
                        className="collie-mono-meta !text-[10.5px]"
                        style={{
                          color:
                            mr.pipelineStatus === "success"
                              ? "var(--collie-success)"
                              : mr.pipelineStatus === "failed"
                              ? "var(--collie-danger)"
                              : "var(--collie-text-muted)",
                        }}
                      >
                        CI {mr.pipelineStatus}
                      </span>
                    )}
                  </div>
                  {proj.role === "manager" && (
                    <CompactAssigneeBadge
                      assignees={
                        mr.assignees.length > 0
                          ? mr.assignees
                          : mr.author
                            ? [mr.author]
                            : []
                      }
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Quiet Footer: 工时 + 周报 + 展开完整看板 */}
      <footer
        className="h-10 px-3.5 border-t flex items-center justify-between gap-2 shrink-0"
        style={{
          borderColor: "var(--collie-border)",
          background: "var(--collie-shell-bg)",
        }}
      >
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowMissingTime(true)}
            className="collie-ghost h-7 px-2 rounded-lg inline-flex items-center gap-1 text-[11.5px] font-medium whitespace-nowrap"
            style={
              missingTimeCount > 0
                ? {
                    color: "var(--collie-warning)",
                    background: "var(--collie-warning-soft)",
                  }
                : undefined
            }
            title="补录我的工时"
          >
            <Clock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
            <span>工时</span>
            {missingTimeCount > 0 && (
              <span
                className="collie-mono-meta !text-[10.5px]"
                style={{ color: "var(--collie-warning)", fontWeight: 600 }}
              >
                {missingTimeCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setShowWeeklyReport(true)}
            className="collie-ghost h-7 px-2 rounded-lg inline-flex items-center gap-1 text-[11.5px] font-medium whitespace-nowrap"
            title="生成周报"
          >
            <FileText className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
            <span>周报</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void setWindowMode("expanded")}
          className="text-[11.5px] font-medium whitespace-nowrap shrink-0 hover:underline transition-colors"
          style={{ color: "var(--collie-accent-text)" }}
        >
          展开完整看板
        </button>
      </footer>
    </div>
  );
}

function CompactAssigneeBadge({
  assignees,
}: {
  assignees: IssueItem["assignees"];
}) {
  const primary = assignees[0] ?? null;
  if (!primary) {
    return (
      <span
        className="inline-flex items-center px-1.5 py-[2px] rounded-full text-[10px] font-medium shrink-0"
        style={{
          background: "var(--collie-glass-subtle)",
          border: "1px dashed var(--collie-border-strong)",
          color: "var(--collie-text-muted)",
        }}
      >
        未指派
      </span>
    );
  }
  const extra = assignees.length - 1;
  return (
    <span
      className="inline-flex items-center gap-1 pl-0.5 pr-1.5 py-[1.5px] rounded-full text-[10.5px] font-medium shrink-0 max-w-[96px]"
      style={{
        background: "var(--collie-glass-subtle)",
        border: "1px solid var(--collie-border)",
        color: "var(--collie-text-secondary)",
      }}
      title={assignees.map((a) => a.name).join("、")}
    >
      <UserAvatar user={primary} size="xs" />
      <span className="truncate">{primary.name}</span>
      {extra > 0 && (
        <span className="collie-mono-meta !text-[9.5px] shrink-0">+{extra}</span>
      )}
    </span>
  );
}
