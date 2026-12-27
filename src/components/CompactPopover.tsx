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
  isMissingActualTime,
  isMrRelevantToUser,
} from "../utils/boardHelpers";
import { CollieMark, LabelChip, ThreadStatusBadge } from "./CollieMark";

type CompactTab = "board" | "mentions" | "mrs";

function buildQuietRowMeta(issue: IssueItem, visibleLabels: LabelInfo[]): ReactNode[] {
  const signals: ReactNode[] = [];

  if (issue.hasMentionForMe) {
    signals.push(
      <span
        key="mention"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11.5px] font-medium leading-none"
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
    );
  }

  if (signals.length < 2 && isMissingActualTime(issue)) {
    signals.push(
      <span
        key="missing-time"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11.5px] font-medium leading-none"
        style={{
          background: "var(--collie-warning-soft)",
          color: "var(--collie-warning)",
        }}
      >
        <span
          className="w-1.5 h-1.5 rounded-full"
          style={{ background: "var(--collie-warning)" }}
        />
        缺工时
      </span>
    );
  }

  if (signals.length < 2 && issue.linkedThread) {
    const badge = <ThreadStatusBadge key="thread" thread={issue.linkedThread} compact />;
    if (
      issue.linkedThread.waitingForInput ||
      issue.linkedThread.status === "waiting" ||
      issue.linkedThread.status === "running" ||
      issue.linkedThread.status === "completed"
    ) {
      signals.push(badge);
    }
  }

  for (const lb of visibleLabels) {
    if (signals.length >= 2) break;
    signals.push(<LabelChip key={`lb-${lb.name}`} label={lb} compact />);
  }

  return signals;
}

export function CompactPopover() {
  const settings = useCollieStore((s) => s.settings);
  const activeView = useCollieStore((s) => s.activeView);
  const activeProjectId = useCollieStore((s) => s.activeProjectId);
  const activeBoardIds = useCollieStore((s) => s.activeBoardIds);
  const scopeFilter = useCollieStore((s) => s.scopeFilter);
  const overview = useCollieStore((s) => s.overview);
  const snapshots = useCollieStore((s) => s.snapshots);
  const syncing = useCollieStore((s) => s.syncing);

  const selectOverview = useCollieStore((s) => s.selectOverview);
  const selectProject = useCollieStore((s) => s.selectProject);
  const setScopeFilter = useCollieStore((s) => s.setScopeFilter);
  const syncActive = useCollieStore((s) => s.syncActive);
  const setWindowMode = useCollieStore((s) => s.setWindowMode);
  const hideWindow = useCollieStore((s) => s.hideWindow);
  const openDetail = useCollieStore((s) => s.openDetail);
  const openLaunchModal = useCollieStore((s) => s.openLaunchModal);
  const markTodoDone = useCollieStore((s) => s.markTodoDone);
  const setShowMissingTime = useCollieStore((s) => s.setShowMissingTime);
  const setShowWeeklyReport = useCollieStore((s) => s.setShowWeeklyReport);
  const setShowSettings = useCollieStore((s) => s.setShowSettings);
  const setShowQuickSearch = useCollieStore((s) => s.setShowQuickSearch);
  const enableDemoMode = useCollieStore((s) => s.enableDemoMode);

  const [compactTab, setCompactTab] = useState<CompactTab>("board");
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
        if (!isMissingActualTime(issue)) continue;
        if (
          scopeFilter === "mine" &&
          !isIssueAssignedToUser(issue, acc?.userId, acc?.username)
        ) {
          continue;
        }
        count += 1;
      }
    }
    return count;
  }, [targetProjects, snapshots, accountsById, scopeFilter]);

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
        scopeFilter === "mine"
          ? isIssueAssignedToUser(i, acc?.userId, acc?.username)
          : true
      );
      if (!board) {
        return [
          {
            id: "all-open",
            title: "未关闭",
            color: "#4f46e5",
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
          items: col.cards.map((x) => ({
            issue: x.issue,
            visibleLabels: x.remainingLabels,
          })),
        }));
    }

    return enabledProjects.map((proj) => {
      const snap = snapshots[proj.id];
      const acc = accountsById.get(proj.accountId);
      const items = (snap?.issues ?? [])
        .filter((i) => i.state === "opened")
        .filter((i) =>
          scopeFilter === "mine"
            ? isIssueAssignedToUser(i, acc?.userId, acc?.username)
            : true
        )
        .map((issue) => ({ issue, visibleLabels: issue.labels }));
      return {
        id: proj.id,
        title: proj.name,
        color: proj.role === "manager" ? "#4f46e5" : "#15803d",
        items,
      };
    });
  }, [
    activeProject,
    enabledProjects,
    snapshots,
    accountsById,
    activeBoardIds,
    scopeFilter,
  ]);

  const compactMrs = useMemo(() => {
    const out = [];
    for (const proj of targetProjects) {
      const snap = snapshots[proj.id];
      if (!snap) continue;
      const acc = accountsById.get(proj.accountId);
      for (const mr of snap.mergeRequests) {
        if (mr.state !== "opened") continue;
        if (
          scopeFilter === "mine" &&
          !isMrRelevantToUser(mr, acc?.userId, acc?.username)
        ) {
          continue;
        }
        out.push({ proj, mr });
      }
    }
    return out;
  }, [targetProjects, snapshots, accountsById, scopeFilter]);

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
        className="h-12 px-3.5 flex items-center justify-between gap-1.5 border-b shrink-0 relative z-30"
        style={{ borderColor: "var(--collie-border)" }}
      >
        <div className="flex items-center gap-2 min-w-0 relative" ref={pickerRef}>
          <span
            className="flex items-center justify-center shrink-0"
            style={{ color: "var(--collie-text-primary)" }}
            data-tauri-drag-region
          >
            <CollieMark className="w-5 h-5" />
          </span>

          <button
            type="button"
            onClick={() => setProjectPickerOpen((v) => !v)}
            className="collie-ghost h-8 px-2 rounded-lg flex items-center gap-1.5 text-[14px] font-semibold min-w-0 max-w-[220px]"
            style={{ color: "var(--collie-text-primary)" }}
          >
            <span className="truncate">
              {activeProject ? activeProject.name : "全项目总览"}
            </span>
            <ChevronDown
              className="w-4 h-4 shrink-0"
              strokeWidth={1.6}
              style={{ color: "var(--collie-text-muted)" }}
            />
          </button>

          {projectPickerOpen && (
            <div className="absolute left-0 top-10 w-64 glass-popover rounded-xl p-1.5 z-50">
              <button
                type="button"
                onClick={() => {
                  selectOverview();
                  setProjectPickerOpen(false);
                }}
                className="w-full px-3 py-2 rounded-lg flex items-center justify-between text-[13.5px] transition-colors"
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
                  <Check className="w-4 h-4" strokeWidth={1.6} />
                )}
              </button>
              {enabledProjects.length > 0 && (
                <div
                  className="my-1.5 border-t"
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
                      className="w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-[13.5px] transition-colors"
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
                            className="w-3.5 h-3.5"
                            strokeWidth={1.6}
                            style={{ color: "var(--collie-text-muted)" }}
                          />
                        )}
                        <span className="collie-mono-meta">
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
            className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
            title="搜索 Issue / MR (⌘K)"
            aria-label="搜索"
          >
            <Search className="w-4 h-4" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={() => void syncActive(true)}
            disabled={syncing}
            className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
            title="同步刷新 (⌘R)"
            aria-label="同步刷新"
          >
            <RefreshCw
              className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`}
              strokeWidth={1.6}
            />
          </button>
          <button
            type="button"
            onClick={() => void setWindowMode("expanded")}
            className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
            title="展开完整看板"
            aria-label="展开完整看板"
          >
            <Maximize2 className="w-4 h-4" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
            title="设置"
            aria-label="设置"
          >
            <Settings className="w-4 h-4" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={() => void hideWindow()}
            className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
            title="收起到菜单栏 (Esc)"
            aria-label="收起到菜单栏"
          >
            <ChevronUp className="w-4 h-4" strokeWidth={1.6} />
          </button>
        </div>
      </header>

      {/* Clean Underline Tab Bar */}
      <div
        className="px-5 flex items-center justify-between gap-2 border-b shrink-0"
        style={{ borderColor: "var(--collie-border)" }}
      >
        <div className="flex items-center gap-5">
          {(
            [
              { id: "board", label: "看板", count: null },
              { id: "mentions", label: "@我", count: todos.length },
              { id: "mrs", label: "MR", count: compactMrs.length },
            ] as const
          ).map((item) => {
            const active = compactTab === item.id;
            const highlightMention = item.id === "mentions" && todos.length > 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setCompactTab(item.id)}
                className="relative py-2.5 text-[13.5px] font-medium inline-flex items-center gap-1.5 transition-colors"
                style={{
                  color: active
                    ? "var(--collie-text-primary)"
                    : "var(--collie-text-secondary)",
                }}
              >
                <span>{item.label}</span>
                {item.count !== null && (
                  <span
                    className="collie-mono-meta"
                    style={
                      highlightMention
                        ? { color: "var(--collie-danger)", fontWeight: 600 }
                        : undefined
                    }
                  >
                    {item.count}
                  </span>
                )}
                {active && (
                  <span
                    className="absolute left-0 right-0 bottom-0 h-[2px] rounded-full"
                    style={{ background: "var(--collie-accent)" }}
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              setScopeFilter(scopeFilter === "mine" ? "all" : "mine")
            }
            className="collie-ghost h-7 px-2 rounded-lg text-[12.5px] font-medium"
            title="切换 我的 / 全部"
          >
            {scopeFilter === "mine" ? "我的" : "全部"}
          </button>
          <button
            type="button"
            onClick={() => setShowMissingTime(true)}
            className="collie-ghost h-7 px-2 rounded-lg inline-flex items-center gap-1 text-[12.5px] font-medium"
            style={
              missingTimeCount > 0
                ? {
                    color: "var(--collie-warning)",
                    background: "var(--collie-warning-soft)",
                  }
                : undefined
            }
            title="补录工时"
          >
            <Clock className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>工时</span>
            {missingTimeCount > 0 && (
              <span
                className="collie-mono-meta"
                style={{ color: "var(--collie-warning)", fontWeight: 600 }}
              >
                {missingTimeCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setShowWeeklyReport(true)}
            className="collie-ghost h-7 px-2 rounded-lg inline-flex items-center gap-1 text-[12.5px] font-medium"
            title="周报"
          >
            <FileText className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>周报</span>
          </button>
        </div>
      </div>

      {/* Main Scrollable Open List Content */}
      <div className="flex-1 min-h-0 overflow-y-auto collie-scroll px-5 py-4">
        {needsOnboarding ? (
          <div className="py-14 px-4 text-center space-y-5">
            <div
              className="w-11 h-11 rounded-2xl mx-auto flex items-center justify-center"
              style={{
                background: "var(--collie-accent-soft)",
                color: "var(--collie-accent)",
              }}
            >
              <CollieMark className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-[16px] font-semibold tracking-[-0.01em]">
                连接 GitLab 看板
              </h2>
              <p
                className="text-[13.5px] leading-[1.6]"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                同步项目看板与 MR 状态，一键准备分支并启动会话。
              </p>
            </div>
            <div className="flex items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void enableDemoMode()}
                className="glass-btn-primary h-9 px-4 rounded-xl text-[13.5px] font-medium"
              >
                开启演示模式
              </button>
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                className="glass-pill h-9 px-4 rounded-xl text-[13.5px] font-medium"
              >
                配置 GitLab
              </button>
            </div>
          </div>
        ) : compactTab === "board" ? (
          compactLanes.every((l) => l.items.length === 0) ? (
            <div
              className="py-16 text-center text-[13.5px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              当前筛选下暂无 Issue
            </div>
          ) : (
            <div>
              {compactLanes.map((lane) => {
                const collapsed = !!collapsedLanes[lane.id];
                return (
                  <section key={lane.id} className="mt-5 first:mt-0">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedLanes((prev) => ({
                          ...prev,
                          [lane.id]: !prev[lane.id],
                        }))
                      }
                      className="w-full mb-2 py-1 flex items-center justify-between text-left"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-[7px] h-[7px] rounded-full shrink-0"
                          style={{ background: lane.color }}
                        />
                        <span
                          className="text-[13.5px] font-semibold truncate"
                          style={{ color: "var(--collie-text-primary)" }}
                        >
                          {lane.title}
                        </span>
                        <span className="collie-mono-meta">
                          {lane.items.length}
                        </span>
                      </span>
                      {collapsed ? (
                        <ChevronRight
                          className="w-4 h-4 shrink-0"
                          strokeWidth={1.6}
                          style={{ color: "var(--collie-text-muted)" }}
                        />
                      ) : (
                        <ChevronDown
                          className="w-4 h-4 shrink-0"
                          strokeWidth={1.6}
                          style={{ color: "var(--collie-text-muted)" }}
                        />
                      )}
                    </button>

                    {!collapsed && lane.items.length > 0 && (
                      <div
                        className="divide-y"
                        style={{ borderColor: "var(--collie-border)" }}
                      >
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
                              className="py-3 px-2.5 -mx-2.5 rounded-lg cursor-pointer group transition-colors hover:bg-[var(--collie-glass-subtle)] space-y-1.5"
                              style={{ borderColor: "var(--collie-border)" }}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <p className="text-[14px] font-medium leading-[1.55] line-clamp-2 flex-1 min-w-0">
                                  <span className="collie-mono-meta mr-2">
                                    #{issue.iid}
                                  </span>
                                  {issue.title}
                                </p>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openLaunchModal({
                                      projectId: issue.projectId,
                                      issueIid: issue.iid,
                                    });
                                  }}
                                  className="h-7 px-2.5 rounded-lg text-[12.5px] font-medium shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                                  style={{
                                    background: "var(--collie-accent-soft)",
                                    color: "var(--collie-accent-text)",
                                  }}
                                >
                                  {issue.linkedThread ? "继续" : "处理"}
                                </button>
                              </div>

                              {rowMeta.length > 0 && (
                                <div className="flex items-center flex-wrap gap-1.5">
                                  {rowMeta}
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
              className="py-16 text-center text-[13.5px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              暂无待回应消息
            </div>
          ) : (
            <div
              className="divide-y"
              style={{ borderColor: "var(--collie-border)" }}
            >
              {todos.map((todo) => (
                <div
                  key={todo.id}
                  onClick={() => {
                    if (todo.projectId) {
                      openDetail({
                        kind:
                          todo.targetType === "MergeRequest" ? "mr" : "issue",
                        projectId: todo.projectId,
                        iid: todo.targetIid,
                        todoId: todo.id,
                      });
                    }
                  }}
                  className="py-3.5 px-2.5 -mx-2.5 rounded-lg cursor-pointer group transition-colors hover:bg-[var(--collie-glass-subtle)] space-y-1.5"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="collie-mono-meta truncate">
                      {todo.projectName} ·{" "}
                      {todo.targetType === "MergeRequest" ? "!" : "#"}
                      {todo.targetIid} · {formatRelativeTime(todo.createdAt)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void markTodoDone(todo.accountId, todo.id);
                      }}
                      className="collie-ghost h-6 px-2 rounded-md text-[12px] font-medium shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                    >
                      已读
                    </button>
                  </div>
                  <p className="text-[14px] font-medium leading-[1.5] line-clamp-1">
                    {todo.targetTitle}
                  </p>
                  <p
                    className="text-[13px] leading-[1.55] line-clamp-1"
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
            className="py-16 text-center text-[13.5px]"
            style={{ color: "var(--collie-text-muted)" }}
          >
            暂无待处理的 MR
          </div>
        ) : (
          <div
            className="divide-y"
            style={{ borderColor: "var(--collie-border)" }}
          >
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
                className="py-3.5 px-2.5 -mx-2.5 rounded-lg cursor-pointer transition-colors hover:bg-[var(--collie-glass-subtle)] space-y-1.5"
                style={{ borderColor: "var(--collie-border)" }}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[14px] font-medium leading-[1.55] line-clamp-2 flex-1 min-w-0">
                    <span className="collie-mono-meta mr-2">!{mr.iid}</span>
                    {mr.title}
                  </p>
                  {mr.hasConflicts && (
                    <AlertTriangle
                      className="w-4 h-4 shrink-0 mt-0.5"
                      strokeWidth={1.6}
                      style={{ color: "var(--collie-danger)" }}
                    />
                  )}
                </div>
                <div className="flex items-center flex-wrap gap-2">
                  <span className="collie-mono-meta">{proj.name}</span>
                  {mr.reviewLabels.slice(0, 1).map((lb) => (
                    <LabelChip key={lb.name} label={lb} compact />
                  ))}
                  {mr.pipelineStatus && (
                    <span
                      className="collie-mono-meta"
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
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Quiet Footer */}
      <footer
        className="h-11 px-5 border-t flex items-center justify-between shrink-0"
        style={{ borderColor: "var(--collie-border)" }}
      >
        <span className="collie-mono-meta">
          {overview?.syncedAt
            ? `已同步 · ${formatRelativeTime(overview.syncedAt)}`
            : "就绪"}
        </span>
        <button
          type="button"
          onClick={() => void setWindowMode("expanded")}
          className="text-[13px] font-medium hover:underline transition-colors"
          style={{ color: "var(--collie-accent-text)" }}
        >
          展开完整看板
        </button>
      </footer>
    </div>
  );
}
