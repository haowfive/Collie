import { useEffect, useMemo, useRef, useState } from "react";
import {
  AtSign,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Minimize2,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Settings,
  WifiOff,
} from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import {
  filterTodosByProject,
  formatRelativeTime,
  isIssueAssignedToUser,
  isMissingActualTime,
} from "../utils/boardHelpers";
import { CollieMark } from "./CollieMark";

export function TopBar() {
  const settings = useCollieStore((s) => s.settings);
  const activeView = useCollieStore((s) => s.activeView);
  const activeProjectId = useCollieStore((s) => s.activeProjectId);
  const activeTab = useCollieStore((s) => s.activeTab);
  const activeBoardIds = useCollieStore((s) => s.activeBoardIds);
  const scopeFilter = useCollieStore((s) => s.scopeFilter);
  const overview = useCollieStore((s) => s.overview);
  const snapshots = useCollieStore((s) => s.snapshots);
  const pinned = useCollieStore((s) => s.pinned);
  const syncing = useCollieStore((s) => s.syncing);
  const showMentionsPopover = useCollieStore((s) => s.showMentionsPopover);

  const selectOverview = useCollieStore((s) => s.selectOverview);
  const selectProject = useCollieStore((s) => s.selectProject);
  const setActiveTab = useCollieStore((s) => s.setActiveTab);
  const setActiveBoardId = useCollieStore((s) => s.setActiveBoardId);
  const setScopeFilter = useCollieStore((s) => s.setScopeFilter);
  const syncActive = useCollieStore((s) => s.syncActive);
  const togglePinned = useCollieStore((s) => s.togglePinned);
  const setWindowMode = useCollieStore((s) => s.setWindowMode);
  const hideWindow = useCollieStore((s) => s.hideWindow);
  const setShowMissingTime = useCollieStore((s) => s.setShowMissingTime);
  const setShowWeeklyReport = useCollieStore((s) => s.setShowWeeklyReport);
  const setShowSettings = useCollieStore((s) => s.setShowSettings);
  const setShowQuickSearch = useCollieStore((s) => s.setShowQuickSearch);
  const setShowMentionsPopover = useCollieStore((s) => s.setShowMentionsPopover);
  const openDetail = useCollieStore((s) => s.openDetail);
  const markTodoDone = useCollieStore((s) => s.markTodoDone);

  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [boardMenuOpen, setBoardMenuOpen] = useState(false);
  const projectMenuRef = useRef<HTMLDivElement>(null);
  const boardMenuRef = useRef<HTMLDivElement>(null);
  const mentionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (projectMenuRef.current && !projectMenuRef.current.contains(target)) {
        setProjectMenuOpen(false);
      }
      if (boardMenuRef.current && !boardMenuRef.current.contains(target)) {
        setBoardMenuOpen(false);
      }
      if (mentionsRef.current && !mentionsRef.current.contains(target)) {
        setShowMentionsPopover(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [setShowMentionsPopover]);

  const enabledProjects = useMemo(
    () => (settings?.projects ?? []).filter((p) => p.enabled),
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
    () => enabledProjects.find((p) => p.id === activeProjectId) ?? null,
    [enabledProjects, activeProjectId]
  );

  const activeSnapshot = activeProjectId ? snapshots[activeProjectId] : null;
  const activeBoards = activeSnapshot?.boards ?? [];
  const activeBoardId = activeProjectId
    ? activeBoardIds[activeProjectId] ??
      activeSnapshot?.activeBoardId ??
      activeBoards[0]?.id ??
      null
    : null;
  const activeBoard = activeBoards.find((b) => b.id === activeBoardId) ?? null;

  const openMrCount = useMemo(
    () =>
      (activeSnapshot?.mergeRequests ?? []).filter((m) => m.state === "opened")
        .length,
    [activeSnapshot]
  );

  const missingTimeCount = useMemo(() => {
    const accountsById = new Map(
      (settings?.accounts ?? []).map((a) => [a.id, a])
    );
    const projectsToScan =
      activeView === "project" && activeProject
        ? [activeProject]
        : enabledProjects;

    let count = 0;
    for (const proj of projectsToScan) {
      const snap = snapshots[proj.id];
      if (!snap) continue;
      const acc = accountsById.get(proj.accountId);
      for (const issue of snap.issues) {
        if (!isMissingActualTime(issue)) continue;
        const limitToMine =
          activeView === "overview"
            ? proj.role === "participant" || scopeFilter === "mine"
            : scopeFilter === "mine";
        if (
          limitToMine &&
          !isIssueAssignedToUser(issue, acc?.userId, acc?.username)
        ) {
          continue;
        }
        count += 1;
      }
    }
    return count;
  }, [activeView, activeProject, enabledProjects, snapshots, settings, scopeFilter]);

  const todos = useMemo(
    () =>
      filterTodosByProject(
        overview?.todos ?? [],
        activeView === "project" ? activeProject : null
      ),
    [overview, activeView, activeProject]
  );

  return (
    <header
      data-tauri-drag-region
      className="h-14 pl-[84px] pr-5 flex items-center justify-between gap-3 border-b shrink-0 relative z-30"
      style={{
        borderColor: "var(--collie-border)",
        background: "var(--collie-shell-bg)",
      }}
    >
      {/* Left: Brand + Project Switcher + Borderless Nav Tabs + Board Switcher */}
      <div className="flex items-center gap-2 min-w-0 h-full">
        <div
          className="flex items-center shrink-0 pr-0.5"
          style={{ color: "var(--collie-text-primary)" }}
          data-tauri-drag-region
        >
          <CollieMark className="w-5 h-5" />
        </div>

        {/* Project Switcher Dropdown */}
        <div className="relative" ref={projectMenuRef}>
          <button
            type="button"
            onClick={() => setProjectMenuOpen((v) => !v)}
            className="collie-ghost h-9 px-2.5 rounded-lg flex items-center gap-2 text-[14px] font-semibold max-w-[240px]"
            style={{ color: "var(--collie-text-primary)" }}
          >
            <span className="truncate">
              {activeView === "overview" || !activeProject
                ? "全项目总览"
                : activeProject.name}
            </span>
            {activeView === "project" && activeProject && (
              <span className="collie-mono-meta shrink-0">
                {activeProject.role === "manager" ? "管理" : "参与"}
              </span>
            )}
            <ChevronDown
              className="w-4 h-4 shrink-0"
              strokeWidth={1.6}
              style={{ color: "var(--collie-text-muted)" }}
            />
          </button>

          {projectMenuOpen && (
            <div className="glass-popover absolute left-0 top-11 w-72 rounded-xl p-1.5 z-50">
              <button
                type="button"
                onClick={() => {
                  selectOverview();
                  setProjectMenuOpen(false);
                }}
                className="w-full px-3 py-2 rounded-lg flex items-center justify-between text-left text-[13.5px] transition-colors"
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

              <div className="max-h-64 overflow-y-auto collie-scroll space-y-0.5">
                {enabledProjects.map((proj) => {
                  const isOffline =
                    offlineAccountIds.has(proj.accountId) ||
                    Boolean(snapshots[proj.id]?.offline);
                  const isSelected =
                    activeView === "project" && activeProjectId === proj.id;
                  return (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => {
                        selectProject(proj.id);
                        setProjectMenuOpen(false);
                      }}
                      className="w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left transition-colors"
                      style={{
                        background: isSelected
                          ? "var(--collie-accent-soft)"
                          : "transparent",
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className="truncate text-[13.5px] font-medium"
                            style={{ color: "var(--collie-text-primary)" }}
                          >
                            {proj.name}
                          </span>
                          <span className="collie-mono-meta shrink-0">
                            {proj.role === "manager" ? "管理" : "参与"}
                          </span>
                        </div>
                        <div className="collie-mono-meta truncate mt-0.5">
                          {proj.pathWithNamespace}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isOffline && (
                          <WifiOff
                            className="w-3.5 h-3.5"
                            strokeWidth={1.6}
                            style={{ color: "var(--collie-warning)" }}
                          />
                        )}
                        {isSelected && (
                          <Check
                            className="w-4 h-4"
                            strokeWidth={1.6}
                            style={{ color: "var(--collie-accent)" }}
                          />
                        )}
                      </div>
                    </button>
                  );
                })}
                {enabledProjects.length === 0 && (
                  <div
                    className="px-3 py-4 text-[13px] text-center"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    尚未启用项目，可在设置中添加
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Borderless Ghost Navigation Tabs (看板 | MR) */}
        {activeView === "project" && activeProject && (
          <>
            <span
              className="h-4 w-px mx-1 shrink-0"
              style={{ background: "var(--collie-border-strong)" }}
            />
            <nav className="flex items-center gap-1 h-full">
              <button
                type="button"
                onClick={() => setActiveTab("board")}
                className="relative h-full px-3 flex items-center text-[13.5px] font-medium transition-colors"
                style={{
                  color:
                    activeTab === "board"
                      ? "var(--collie-text-primary)"
                      : "var(--collie-text-secondary)",
                }}
              >
                看板
                {activeTab === "board" && (
                  <span
                    className="absolute left-2.5 right-2.5 bottom-0 h-[2px] rounded-full"
                    style={{ background: "var(--collie-accent)" }}
                  />
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("mrs")}
                className="relative h-full px-3 flex items-center gap-1.5 text-[13.5px] font-medium transition-colors"
                style={{
                  color:
                    activeTab === "mrs"
                      ? "var(--collie-text-primary)"
                      : "var(--collie-text-secondary)",
                }}
              >
                <span>MR</span>
                <span className="collie-mono-meta">{openMrCount}</span>
                {activeTab === "mrs" && (
                  <span
                    className="absolute left-2.5 right-2.5 bottom-0 h-[2px] rounded-full"
                    style={{ background: "var(--collie-accent)" }}
                  />
                )}
              </button>
            </nav>
          </>
        )}

        {/* Board Selector (Borderless ghost when project has > 1 board) */}
        {activeView === "project" &&
          activeTab === "board" &&
          activeProject &&
          activeBoards.length > 1 && (
            <div className="relative ml-1" ref={boardMenuRef}>
              <button
                type="button"
                onClick={() => setBoardMenuOpen((v) => !v)}
                className="collie-ghost h-8 px-2.5 rounded-lg flex items-center gap-1 text-[13px] font-medium max-w-[168px]"
              >
                <span className="truncate">
                  {activeBoard?.name ?? "默认看板"}
                </span>
                <ChevronDown className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
              </button>
              {boardMenuOpen && (
                <div className="glass-popover absolute left-0 top-10 w-52 rounded-xl p-1.5 z-50">
                  {activeBoards.map((board) => (
                    <button
                      key={board.id}
                      type="button"
                      onClick={() => {
                        setActiveBoardId(activeProject.id, board.id);
                        setBoardMenuOpen(false);
                      }}
                      className="w-full px-3 py-2 rounded-lg flex items-center justify-between text-[13px] text-left transition-colors"
                      style={{
                        background:
                          board.id === activeBoardId
                            ? "var(--collie-accent-soft)"
                            : "transparent",
                        color:
                          board.id === activeBoardId
                            ? "var(--collie-accent-text)"
                            : "var(--collie-text-primary)",
                      }}
                    >
                      <span className="truncate">{board.name}</span>
                      {board.id === activeBoardId && (
                        <Check className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
      </div>

      {/* Drag spacer */}
      <div className="flex-1 h-full" data-tauri-drag-region />

      {/* Streamlined Right Controls */}
      <div className="flex items-center gap-1 shrink-0">
        {/* @我 Mentions Popover */}
        <div className="relative" ref={mentionsRef}>
          <button
            type="button"
            onClick={() => setShowMentionsPopover(!showMentionsPopover)}
            className="collie-ghost h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-[13px] font-medium"
            style={
              todos.length > 0
                ? {
                    color: "var(--collie-danger)",
                    background: "var(--collie-danger-soft)",
                  }
                : undefined
            }
            title="待回应的 @我 消息"
          >
            <AtSign className="w-4 h-4" strokeWidth={1.6} />
            <span>我</span>
            {todos.length > 0 && (
              <span
                className="collie-mono-meta"
                style={{ color: "var(--collie-danger)", fontWeight: 600 }}
              >
                {todos.length}
              </span>
            )}
          </button>

          {showMentionsPopover && (
            <div className="glass-popover absolute right-0 top-10 w-[400px] rounded-2xl p-3 z-50">
              <div
                className="px-2 pb-2.5 flex items-center justify-between border-b"
                style={{ borderColor: "var(--collie-border)" }}
              >
                <span className="text-[13.5px] font-semibold">
                  待回应
                </span>
                <span className="collie-mono-meta">{todos.length}</span>
              </div>
              {todos.length === 0 ? (
                <div
                  className="py-10 text-center text-[13px]"
                  style={{ color: "var(--collie-text-muted)" }}
                >
                  暂无待处理的 @我 消息
                </div>
              ) : (
                <div
                  className="max-h-80 overflow-y-auto collie-scroll divide-y mt-1"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  {todos.map((todo) => (
                    <div
                      key={todo.id}
                      className="px-2 py-3 rounded-lg hover:bg-[var(--collie-glass-subtle)] transition-colors cursor-pointer group"
                      style={{ borderColor: "var(--collie-border)" }}
                      onClick={() => {
                        if (todo.projectId) {
                          openDetail({
                            kind:
                              todo.targetType === "MergeRequest"
                                ? "mr"
                                : "issue",
                            projectId: todo.projectId,
                            iid: todo.targetIid,
                            todoId: todo.id,
                          });
                        }
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="collie-mono-meta truncate">
                            {todo.projectName} ·{" "}
                            {todo.targetType === "MergeRequest" ? "!" : "#"}
                            {todo.targetIid} · {formatRelativeTime(todo.createdAt)}
                          </div>
                          <div className="text-[13.5px] font-medium line-clamp-1">
                            {todo.targetTitle}
                          </div>
                          <p
                            className="text-[12.5px] line-clamp-1"
                            style={{ color: "var(--collie-text-secondary)" }}
                          >
                            {todo.author ? `${todo.author.name}：` : ""}
                            {todo.body}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void markTodoDone(todo.accountId, todo.id);
                          }}
                          className="collie-ghost h-7 px-2 rounded-md text-[12px] font-medium shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                        >
                          已读
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Missing Time */}
        <button
          type="button"
          onClick={() => setShowMissingTime(true)}
          className="collie-ghost h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-[13px] font-medium"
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
          <Clock className="w-4 h-4" strokeWidth={1.6} />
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

        {/* Weekly Report */}
        <button
          type="button"
          onClick={() => setShowWeeklyReport(true)}
          className="collie-ghost h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-[13px] font-medium"
          title="周报"
        >
          <FileText className="w-4 h-4" strokeWidth={1.6} />
          <span>周报</span>
        </button>

        {/* Scope Segmented Switch (我的 | 全部) */}
        {activeView === "project" && (
          <div
            className="flex items-center p-0.5 rounded-lg ml-1"
            style={{ background: "var(--collie-glass-subtle)" }}
          >
            <button
              type="button"
              onClick={() => setScopeFilter("mine")}
              className="h-7 px-2.5 rounded-md text-[12.5px] font-medium transition-colors"
              style={{
                background:
                  scopeFilter === "mine"
                    ? "var(--collie-glass-strong)"
                    : "transparent",
                color:
                  scopeFilter === "mine"
                    ? "var(--collie-text-primary)"
                    : "var(--collie-text-secondary)",
                boxShadow:
                  scopeFilter === "mine" ? "var(--collie-shadow-sm)" : "none",
              }}
            >
              我的
            </button>
            <button
              type="button"
              onClick={() => setScopeFilter("all")}
              className="h-7 px-2.5 rounded-md text-[12.5px] font-medium transition-colors"
              style={{
                background:
                  scopeFilter === "all"
                    ? "var(--collie-glass-strong)"
                    : "transparent",
                color:
                  scopeFilter === "all"
                    ? "var(--collie-text-primary)"
                    : "var(--collie-text-secondary)",
                boxShadow:
                  scopeFilter === "all" ? "var(--collie-shadow-sm)" : "none",
              }}
            >
              全部
            </button>
          </div>
        )}

        <span
          className="h-4 w-px mx-1.5 shrink-0"
          style={{ background: "var(--collie-border-strong)" }}
        />

        {/* Icon-only utilities (consistent 16px, strokeWidth 1.6) */}
        <button
          type="button"
          onClick={() => setShowQuickSearch(true)}
          className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
          title="按 Issue 号或关键词搜索 (⌘K)"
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
          aria-label="同步"
        >
          <RefreshCw
            className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`}
            strokeWidth={1.6}
          />
        </button>

        <button
          type="button"
          onClick={() => void togglePinned()}
          className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
          style={
            pinned
              ? {
                  background: "var(--collie-accent-soft)",
                  color: "var(--collie-accent-text)",
                }
              : undefined
          }
          title={pinned ? "取消窗口置顶" : "窗口置顶"}
          aria-label={pinned ? "取消窗口置顶" : "窗口置顶"}
        >
          {pinned ? (
            <Pin className="w-4 h-4" strokeWidth={1.6} />
          ) : (
            <PinOff className="w-4 h-4" strokeWidth={1.6} />
          )}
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
          onClick={() => void setWindowMode("compact")}
          className="collie-ghost h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-[12.5px] font-medium"
          title="切换为顶部小看板"
          aria-label="切换为顶部小看板"
        >
          <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.6} />
          <span>小看板</span>
        </button>

        <button
          type="button"
          onClick={() => void hideWindow()}
          className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
          title="收起到菜单栏"
          aria-label="收起到菜单栏"
        >
          <ChevronUp className="w-4 h-4" strokeWidth={1.6} />
        </button>
      </div>
    </header>
  );
}
