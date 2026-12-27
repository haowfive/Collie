import { useMemo, useState } from "react";
import {
  AlertTriangle,
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Columns3,
  FileText,
  GitPullRequest,
  Maximize2,
  Play,
  RefreshCw,
  Settings,
  Sparkles,
  WifiOff,
  Zap,
} from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import {
  classifyIssuesIntoLists,
  formatRelativeTime,
  isIssueAssignedToUser,
  isMissingActualTime,
  isMrRelevantToUser,
} from "../utils/boardHelpers";
import { CollieMark, LabelChip, ThreadStatusBadge } from "./CollieMark";

type CompactTab = "board" | "mentions" | "mrs";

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
  const enableDemoMode = useCollieStore((s) => s.enableDemoMode);

  const [compactTab, setCompactTab] = useState<CompactTab>("board");
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const [collapsedLanes, setCollapsedLanes] = useState<Record<string, boolean>>(
    {}
  );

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

  const todos = overview?.todos ?? [];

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
            title: "未关闭 Issue",
            color: "#3b82f6",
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

    // Overview compact view: group by project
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
        title: `${proj.name}${proj.role === "manager" ? " · 管理" : ""}`,
        color: proj.role === "manager" ? "#2563eb" : "#10b981",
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
          proj.role === "participant" &&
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
    <div className="h-full w-full flex flex-col overflow-hidden">
      {/* Compact Header (Magpie-style menu bar popover top) */}
      <header
        data-tauri-drag-region
        className="h-11 px-3 flex items-center justify-between gap-2 border-b shrink-0 relative z-30"
        style={{
          borderColor: "var(--collie-border)",
          background: "var(--collie-glass-bg)",
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0 relative">
          <span
            className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
            style={{
              background: "var(--collie-glass-strong)",
              border: "1px solid var(--collie-border-strong)",
            }}
            data-tauri-drag-region
          >
            <CollieMark className="w-4 h-4" />
          </span>

          <button
            type="button"
            onClick={() => setProjectPickerOpen((v) => !v)}
            className="glass-pill h-7 px-2 rounded-lg flex items-center gap-1 text-xs font-semibold min-w-0 max-w-[175px]"
          >
            {activeProject ? (
              <span className="truncate">{activeProject.name}</span>
            ) : (
              <>
                <Zap
                  className="w-3 h-3 shrink-0"
                  style={{ color: "var(--collie-accent)" }}
                />
                <span className="truncate">全项目总览</span>
              </>
            )}
            <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
          </button>

          {projectPickerOpen && (
            <div className="absolute left-0 top-9 w-60 glass-popover rounded-xl p-1.5 z-50">
              <button
                type="button"
                onClick={() => {
                  selectOverview();
                  setProjectPickerOpen(false);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-xs hover:bg-black/5 dark:hover:bg-white/10"
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <Zap
                    className="w-3.5 h-3.5"
                    style={{ color: "var(--collie-accent)" }}
                  />
                  全项目总览
                </span>
                {activeView === "overview" && <Check className="w-3.5 h-3.5" />}
              </button>
              {enabledProjects.length > 0 && (
                <div
                  className="my-1 border-t"
                  style={{ borderColor: "var(--collie-border)" }}
                />
              )}
              {enabledProjects.map((proj) => {
                const offline = offlineAccountIds.has(proj.accountId);
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => {
                      selectProject(proj.id, "board");
                      setProjectPickerOpen(false);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-xs hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <span className="truncate font-medium">{proj.name}</span>
                    <span className="flex items-center gap-1 shrink-0">
                      {offline && (
                        <WifiOff
                          className="w-3 h-3"
                          style={{ color: "var(--collie-text-muted)" }}
                        />
                      )}
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px]"
                        style={{
                          background: "var(--collie-glass-subtle)",
                          color: "var(--collie-text-muted)",
                        }}
                      >
                        {proj.role === "manager" ? "管理" : "参与"}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void syncActive(true)}
            disabled={syncing}
            className="glass-pill w-7 h-7 rounded-lg flex items-center justify-center"
            title="同步刷新 (⌘R)"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
            />
          </button>
          <button
            type="button"
            onClick={() => void setWindowMode("expanded")}
            className="glass-pill h-7 px-2 rounded-lg flex items-center gap-1 text-[11px] font-medium"
            style={{
              background: "var(--collie-accent-soft)",
              color: "var(--collie-accent-text)",
              borderColor: "var(--collie-accent)",
            }}
            title="展开为完整多列看板"
          >
            <Maximize2 className="w-3 h-3" />
            <span>大看板</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="glass-pill w-7 h-7 rounded-lg flex items-center justify-center"
            title="设置"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void hideWindow()}
            className="glass-pill w-7 h-7 rounded-lg flex items-center justify-center"
            title="收起到顶部菜单栏 (Esc)"
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Quick Sub-bar */}
      <div
        className="px-3 py-2 flex items-center justify-between gap-2 border-b shrink-0"
        style={{
          borderColor: "var(--collie-border)",
          background: "var(--collie-glass-subtle)",
        }}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setCompactTab("board")}
            className="h-7 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors"
            style={{
              background:
                compactTab === "board"
                  ? "var(--collie-glass-strong)"
                  : "transparent",
              color:
                compactTab === "board"
                  ? "var(--collie-text-primary)"
                  : "var(--collie-text-muted)",
            }}
          >
            <Columns3 className="w-3.5 h-3.5" />
            <span>看板</span>
          </button>
          <button
            type="button"
            onClick={() => setCompactTab("mentions")}
            className="h-7 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors"
            style={{
              background:
                compactTab === "mentions"
                  ? "var(--collie-glass-strong)"
                  : "transparent",
              color:
                todos.length > 0
                  ? "var(--collie-danger)"
                  : compactTab === "mentions"
                    ? "var(--collie-text-primary)"
                    : "var(--collie-text-muted)",
            }}
          >
            <AtSign className="w-3.5 h-3.5" />
            <span className="tabular-nums">{todos.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setCompactTab("mrs")}
            className="h-7 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors"
            style={{
              background:
                compactTab === "mrs"
                  ? "var(--collie-glass-strong)"
                  : "transparent",
              color:
                compactTab === "mrs"
                  ? "var(--collie-text-primary)"
                  : "var(--collie-text-muted)",
            }}
          >
            <GitPullRequest className="w-3.5 h-3.5" />
            <span className="tabular-nums">{compactMrs.length}</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              setScopeFilter(scopeFilter === "mine" ? "all" : "mine")
            }
            className="glass-pill h-7 px-2 rounded-lg text-[11px] font-medium"
            title="切换 只看我的 / 看全部"
          >
            {scopeFilter === "mine" ? "只看我的" : "全部"}
          </button>
          <button
            type="button"
            onClick={() => setShowMissingTime(true)}
            className="glass-pill h-7 px-2 rounded-lg flex items-center gap-1 text-[11px] font-medium"
            style={
              missingTimeCount > 0
                ? {
                    color: "var(--collie-warning)",
                    background: "var(--collie-warning-soft)",
                  }
                : undefined
            }
            title="补录缺失工时"
          >
            <Clock className="w-3 h-3" />
            <span className="tabular-nums">{missingTimeCount}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowWeeklyReport(true)}
            className="glass-pill w-7 h-7 rounded-lg flex items-center justify-center"
            title="生成周报"
          >
            <FileText className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Scrollable Mini-Board Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-2.5">
        {needsOnboarding ? (
          <div className="glass-card rounded-2xl p-4 text-center space-y-3 mt-4">
            <div className="w-10 h-10 rounded-2xl mx-auto flex items-center justify-center glass-pill">
              <CollieMark className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-semibold">欢迎使用 Collie 顶部看板</h2>
              <p
                className="text-xs leading-relaxed"
                style={{ color: "var(--collie-text-muted)" }}
              >
                连接公司 GitLab 同步原样看板，或先一键开启演示模式体验全部交互。
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void enableDemoMode()}
                className="h-8 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 text-white"
                style={{ background: "var(--collie-accent)" }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                开启演示模式
              </button>
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                className="glass-pill h-8 px-3 rounded-lg text-xs font-medium"
              >
                配置 GitLab
              </button>
            </div>
          </div>
        ) : compactTab === "board" ? (
          compactLanes.every((l) => l.items.length === 0) ? (
            <div
              className="py-12 text-center text-xs"
              style={{ color: "var(--collie-text-muted)" }}
            >
              当前筛选下暂无 Issue，可切「全部」或展开完整大看板查看
            </div>
          ) : (
            compactLanes.map((lane) => {
              const collapsed = !!collapsedLanes[lane.id];
              return (
                <section
                  key={lane.id}
                  className="glass-card rounded-xl overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedLanes((prev) => ({
                        ...prev,
                        [lane.id]: !prev[lane.id],
                      }))
                    }
                    className="w-full px-3 py-2 flex items-center justify-between text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ background: lane.color }}
                      />
                      <span className="truncate">{lane.title}</span>
                      <span
                        className="tabular-nums text-[11px] font-normal"
                        style={{ color: "var(--collie-text-muted)" }}
                      >
                        {lane.items.length}
                      </span>
                    </span>
                    {collapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 opacity-60" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                    )}
                  </button>

                  {!collapsed && lane.items.length > 0 && (
                    <div
                      className="divide-y border-t"
                      style={{
                        borderColor: "var(--collie-border)",
                      }}
                    >
                      {lane.items.map(({ issue, visibleLabels }) => (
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
                          className="px-3 py-2 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer group space-y-1.5"
                          style={{ borderColor: "var(--collie-border)" }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-medium leading-snug line-clamp-2">
                              <span
                                className="tabular-nums mr-1.5"
                                style={{ color: "var(--collie-text-muted)" }}
                              >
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
                              className="glass-pill h-6 px-2 rounded-md text-[10px] font-medium flex items-center gap-1 shrink-0 opacity-85 group-hover:opacity-100"
                              title={
                                issue.linkedThread ? "继续会话" : "去处理"
                              }
                            >
                              <Play className="w-2.5 h-2.5" />
                              {issue.linkedThread ? "继续" : "处理"}
                            </button>
                          </div>

                          <div className="flex items-center flex-wrap gap-1">
                            {visibleLabels.slice(0, 3).map((lb) => (
                              <LabelChip key={lb.name} label={lb} compact />
                            ))}
                            {issue.linkedThread && (
                              <ThreadStatusBadge thread={issue.linkedThread} />
                            )}
                            {issue.hasMentionForMe && (
                              <span
                                className="px-1.5 py-0.5 rounded text-[10px] font-medium"
                                style={{
                                  background: "var(--collie-danger-soft)",
                                  color: "var(--collie-danger)",
                                }}
                              >
                                @我
                              </span>
                            )}
                            {isMissingActualTime(issue) && (
                              <span
                                className="px-1.5 py-0.5 rounded text-[10px] font-medium"
                                style={{
                                  background: "var(--collie-warning-soft)",
                                  color: "var(--collie-warning)",
                                }}
                              >
                                缺工时
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })
          )
        ) : compactTab === "mentions" ? (
          todos.length === 0 ? (
            <div
              className="py-12 text-center text-xs"
              style={{ color: "var(--collie-text-muted)" }}
            >
              暂无待回应的 @我 消息
            </div>
          ) : (
            <div className="space-y-2">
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
                  className="glass-card rounded-xl p-2.5 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className="font-medium truncate"
                      style={{ color: "var(--collie-accent-text)" }}
                    >
                      {todo.projectName} ·{" "}
                      {todo.targetType === "MergeRequest" ? "!" : "#"}
                      {todo.targetIid}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void markTodoDone(todo.accountId, todo.id);
                      }}
                      className="glass-pill px-1.5 py-0.5 rounded text-[10px] shrink-0"
                    >
                      已读
                    </button>
                  </div>
                  <p className="text-xs font-medium line-clamp-1">
                    {todo.targetTitle}
                  </p>
                  <p
                    className="text-[11px] line-clamp-2"
                    style={{ color: "var(--collie-text-muted)" }}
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
            className="py-12 text-center text-xs"
            style={{ color: "var(--collie-text-muted)" }}
          >
            当前暂无待处理的 MR / PR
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
                className="glass-card rounded-xl p-2.5 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-medium line-clamp-2">
                    <span
                      className="tabular-nums mr-1"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      !{mr.iid}
                    </span>
                    {mr.title}
                  </p>
                  {mr.hasConflicts && (
                    <AlertTriangle
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: "var(--collie-danger)" }}
                    />
                  )}
                </div>
                <div className="flex items-center flex-wrap gap-1">
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded"
                    style={{
                      background: "var(--collie-glass-subtle)",
                      color: "var(--collie-text-muted)",
                    }}
                  >
                    {proj.name}
                  </span>
                  {mr.reviewLabels.map((lb) => (
                    <LabelChip key={lb.name} label={lb} compact />
                  ))}
                  {mr.pipelineStatus && (
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded"
                      style={{
                        background:
                          mr.pipelineStatus === "success"
                            ? "var(--collie-success-soft)"
                            : mr.pipelineStatus === "failed"
                              ? "var(--collie-danger-soft)"
                              : "var(--collie-glass-subtle)",
                        color:
                          mr.pipelineStatus === "success"
                            ? "var(--collie-success)"
                            : mr.pipelineStatus === "failed"
                              ? "var(--collie-danger)"
                              : "var(--collie-text-muted)",
                      }}
                    >
                      CI: {mr.pipelineStatus}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer */}
      <footer
        className="h-9 px-3 border-t flex items-center justify-between text-[11px] shrink-0"
        style={{
          borderColor: "var(--collie-border)",
          background: "var(--collie-glass-bg)",
          color: "var(--collie-text-muted)",
        }}
      >
        <span>
          {overview?.syncedAt
            ? `已同步 · ${formatRelativeTime(overview.syncedAt)}`
            : "点击顶部图标随时展开"}
        </span>
        <button
          type="button"
          onClick={() => void setWindowMode("expanded")}
          className="font-medium hover:underline flex items-center gap-1"
          style={{ color: "var(--collie-accent-text)" }}
        >
          <span>展开完整多列看板</span>
          <Maximize2 className="w-3 h-3" />
        </button>
      </footer>
    </div>
  );
}
