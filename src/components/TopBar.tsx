import { useEffect, useMemo, useRef, useState } from "react";
import {
  AtSign,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Columns3,
  FileText,
  GitPullRequest,
  Minimize2,
  Pin,
  PinOff,
  RefreshCw,
  Settings,
  WifiOff,
  Zap,
} from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import {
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

  const todos = overview?.todos ?? [];

  return (
    <header
      data-tauri-drag-region
      className="h-12 px-3 flex items-center justify-between gap-2 border-b shrink-0 relative z-30"
      style={{
        borderColor: "var(--collie-border)",
        background: "var(--collie-glass-bg)",
      }}
    >
      {/* Left: Brand + Project Switcher + Main Tabs + Board Switcher */}
      <div className="flex items-center gap-2 min-w-0">
        <div
          className="flex items-center gap-1.5 pr-1 shrink-0"
          data-tauri-drag-region
        >
          <span
            className="w-6 h-6 rounded-lg flex items-center justify-center"
            style={{
              background: "var(--collie-accent-soft)",
              color: "var(--collie-accent-text)",
            }}
          >
            <CollieMark className="w-4 h-4" />
          </span>
        </div>

        {/* Project Switcher Dropdown */}
        <div className="relative" ref={projectMenuRef}>
          <button
            type="button"
            onClick={() => setProjectMenuOpen((v) => !v)}
            className="glass-pill h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-[13px] font-medium max-w-[210px]"
            style={{ color: "var(--collie-text-primary)" }}
          >
            {activeView === "overview" || !activeProject ? (
              <>
                <Zap
                  className="w-3.5 h-3.5 shrink-0"
                  strokeWidth={1.8}
                  style={{ color: "var(--collie-accent)" }}
                />
                <span className="truncate">全项目总览</span>
              </>
            ) : (
              <>
                <span className="truncate">{activeProject.name}</span>
                <span
                  className="px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0"
                  style={{
                    background:
                      activeProject.role === "manager"
                        ? "var(--collie-accent-soft)"
                        : "var(--collie-glass-subtle)",
                    color:
                      activeProject.role === "manager"
                        ? "var(--collie-accent-text)"
                        : "var(--collie-text-muted)",
                  }}
                >
                  {activeProject.role === "manager" ? "管理" : "参与"}
                </span>
              </>
            )}
            <ChevronDown
              className="w-3.5 h-3.5 shrink-0 opacity-65"
              strokeWidth={1.75}
            />
          </button>

          {projectMenuOpen && (
            <div className="glass-popover absolute left-0 top-10 w-72 rounded-xl p-1.5 z-50">
              <button
                type="button"
                onClick={() => {
                  selectOverview();
                  setProjectMenuOpen(false);
                }}
                className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between text-left transition-colors"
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
                <span className="flex items-center gap-2 font-medium">
                  <Zap className="w-3.5 h-3.5" strokeWidth={1.8} />
                  全项目总览
                </span>
                {activeView === "overview" && (
                  <Check className="w-3.5 h-3.5" strokeWidth={2} />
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
                      className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-left transition-colors"
                      style={{
                        background: isSelected
                          ? "var(--collie-accent-soft)"
                          : "transparent",
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="truncate font-medium"
                            style={{ color: "var(--collie-text-primary)" }}
                          >
                            {proj.name}
                          </span>
                          <span
                            className="px-1.5 py-0.5 rounded text-[10px] shrink-0"
                            style={{
                              background:
                                proj.role === "manager"
                                  ? "var(--collie-accent-soft)"
                                  : "var(--collie-glass-subtle)",
                              color:
                                proj.role === "manager"
                                  ? "var(--collie-accent-text)"
                                  : "var(--collie-text-muted)",
                            }}
                          >
                            {proj.role === "manager" ? "管理" : "参与"}
                          </span>
                        </div>
                        <div
                          className="text-[11px] truncate"
                          style={{ color: "var(--collie-text-muted)" }}
                        >
                          {proj.pathWithNamespace}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isOffline && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px]"
                            style={{
                              background: "var(--collie-warning-soft)",
                              color: "var(--collie-warning)",
                            }}
                          >
                            <WifiOff className="w-2.5 h-2.5" strokeWidth={1.8} />
                            暂不可用
                          </span>
                        )}
                        {isSelected && (
                          <Check
                            className="w-3.5 h-3.5"
                            strokeWidth={2}
                            style={{ color: "var(--collie-accent)" }}
                          />
                        )}
                      </div>
                    </button>
                  );
                })}
                {enabledProjects.length === 0 && (
                  <div
                    className="px-2.5 py-3 text-xs text-center"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    尚未启用项目，可在设置中添加
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Project Tabs (Issue Board | MR / PR) */}
        {activeView === "project" && activeProject && (
          <div
            className="flex items-center p-0.5 rounded-lg border"
            style={{
              background: "var(--collie-glass-subtle)",
              borderColor: "var(--collie-border)",
            }}
          >
            <button
              type="button"
              onClick={() => setActiveTab("board")}
              className="h-7 px-2.5 rounded-md flex items-center gap-1.5 text-xs font-medium transition-colors"
              style={{
                background:
                  activeTab === "board"
                    ? "var(--collie-glass-strong)"
                    : "transparent",
                color:
                  activeTab === "board"
                    ? "var(--collie-text-primary)"
                    : "var(--collie-text-secondary)",
                boxShadow:
                  activeTab === "board" ? "var(--collie-shadow-sm)" : "none",
              }}
            >
              <Columns3 className="w-3.5 h-3.5" strokeWidth={1.75} />
              Issue 看板
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("mrs")}
              className="h-7 px-2.5 rounded-md flex items-center gap-1.5 text-xs font-medium transition-colors"
              style={{
                background:
                  activeTab === "mrs"
                    ? "var(--collie-glass-strong)"
                    : "transparent",
                color:
                  activeTab === "mrs"
                    ? "var(--collie-text-primary)"
                    : "var(--collie-text-secondary)",
                boxShadow:
                  activeTab === "mrs" ? "var(--collie-shadow-sm)" : "none",
              }}
            >
              <GitPullRequest className="w-3.5 h-3.5" strokeWidth={1.75} />
              MR / PR
              <span
                className="tabular-nums text-[11px] px-1.5 rounded-full"
                style={{
                  background: "var(--collie-glass-subtle)",
                  color: "var(--collie-text-muted)",
                }}
              >
                {openMrCount}
              </span>
            </button>
          </div>
        )}

        {/* Board Selector Pill when project has > 1 board */}
        {activeView === "project" &&
          activeTab === "board" &&
          activeProject &&
          activeBoards.length > 1 && (
            <div className="relative" ref={boardMenuRef}>
              <button
                type="button"
                onClick={() => setBoardMenuOpen((v) => !v)}
                className="glass-pill h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium max-w-[156px]"
              >
                <span className="truncate">
                  {activeBoard?.name ?? "默认看板"}
                </span>
                <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
              </button>
              {boardMenuOpen && (
                <div className="glass-popover absolute left-0 top-10 w-52 rounded-xl p-1 z-50">
                  {activeBoards.map((board) => (
                    <button
                      key={board.id}
                      type="button"
                      onClick={() => {
                        setActiveBoardId(activeProject.id, board.id);
                        setBoardMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-xs text-left transition-colors"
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
                        <Check className="w-3.5 h-3.5 shrink-0" />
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

      {/* Right Controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* @我 Mentions Popover */}
        <div className="relative" ref={mentionsRef}>
          <button
            type="button"
            onClick={() => setShowMentionsPopover(!showMentionsPopover)}
            className="glass-pill h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium"
            style={
              todos.length > 0
                ? {
                    borderColor: "var(--collie-danger)",
                    color: "var(--collie-danger)",
                    background: "var(--collie-danger-soft)",
                  }
                : undefined
            }
            title="查看待回应的 @我 消息"
          >
            <AtSign className="w-3.5 h-3.5" strokeWidth={1.8} />
            <span>我</span>
            <span className="tabular-nums font-semibold">{todos.length}</span>
          </button>

          {showMentionsPopover && (
            <div className="glass-popover absolute right-0 top-10 w-96 rounded-xl p-2 z-50">
              <div
                className="px-2 py-1.5 flex items-center justify-between border-b mb-1"
                style={{ borderColor: "var(--collie-border)" }}
              >
                <span className="text-xs font-semibold">
                  @我 待回应（{todos.length}）
                </span>
                <span
                  className="text-[11px]"
                  style={{ color: "var(--collie-text-muted)" }}
                >
                  点击直达详情抽屉
                </span>
              </div>
              {todos.length === 0 ? (
                <div
                  className="py-8 text-center text-xs"
                  style={{ color: "var(--collie-text-muted)" }}
                >
                  暂无待处理的 @我 消息
                </div>
              ) : (
                <div className="max-h-80 overflow-y-auto collie-scroll space-y-1">
                  {todos.map((todo) => (
                    <div
                      key={todo.id}
                      className="p-2 rounded-lg border transition-colors cursor-pointer"
                      style={{
                        borderColor: "var(--collie-border)",
                        background: "var(--collie-glass-bg)",
                      }}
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
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px]">
                            <span
                              className="font-medium truncate"
                              style={{ color: "var(--collie-accent-text)" }}
                            >
                              {todo.projectName}
                            </span>
                            <span
                              className="tabular-nums"
                              style={{ color: "var(--collie-text-muted)" }}
                            >
                              {todo.targetType === "MergeRequest" ? "!" : "#"}
                              {todo.targetIid}
                            </span>
                            <span style={{ color: "var(--collie-text-muted)" }}>
                              · {formatRelativeTime(todo.createdAt)}
                            </span>
                          </div>
                          <div className="text-xs font-medium mt-0.5 line-clamp-1">
                            {todo.targetTitle}
                          </div>
                          <p
                            className="text-[11px] mt-0.5 line-clamp-2"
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
                          className="glass-pill px-2 py-1 rounded-md text-[11px] shrink-0"
                          title="标为已读"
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
          className="glass-pill h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium"
          style={
            missingTimeCount > 0
              ? {
                  color: "var(--collie-warning)",
                  background: "var(--collie-warning-soft)",
                  borderColor: "rgba(217, 119, 6, 0.28)",
                }
              : undefined
          }
          title="查看未填实际工时的 Issue"
        >
          <Clock className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span>缺工时</span>
          <span className="tabular-nums font-semibold">{missingTimeCount}</span>
        </button>

        {/* Weekly Report */}
        <button
          type="button"
          onClick={() => setShowWeeklyReport(true)}
          className="glass-pill h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium"
          title="生成周报"
        >
          <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span>周报</span>
        </button>

        {/* Scope Segmented Pill (Mine | All) */}
        {activeView === "project" && (
          <div
            className="flex items-center p-0.5 rounded-lg border"
            style={{
              background: "var(--collie-glass-subtle)",
              borderColor: "var(--collie-border)",
            }}
          >
            <button
              type="button"
              onClick={() => setScopeFilter("mine")}
              className="h-7 px-2 rounded-md text-xs font-medium transition-colors"
              style={{
                background:
                  scopeFilter === "mine"
                    ? "var(--collie-glass-strong)"
                    : "transparent",
                color:
                  scopeFilter === "mine"
                    ? "var(--collie-text-primary)"
                    : "var(--collie-text-muted)",
              }}
            >
              我的
            </button>
            <button
              type="button"
              onClick={() => setScopeFilter("all")}
              className="h-7 px-2 rounded-md text-xs font-medium transition-colors"
              style={{
                background:
                  scopeFilter === "all"
                    ? "var(--collie-glass-strong)"
                    : "transparent",
                color:
                  scopeFilter === "all"
                    ? "var(--collie-text-primary)"
                    : "var(--collie-text-muted)",
              }}
            >
              全部
            </button>
          </div>
        )}

        {/* Sync */}
        <button
          type="button"
          onClick={() => void syncActive(true)}
          disabled={syncing}
          className="glass-pill w-8 h-8 rounded-lg flex items-center justify-center"
          title="同步当前视图 (⌘R)"
          aria-label="同步"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
            strokeWidth={1.75}
          />
        </button>

        {/* Pin Toggle */}
        <button
          type="button"
          onClick={() => void togglePinned()}
          className="glass-pill w-8 h-8 rounded-lg flex items-center justify-center"
          style={
            pinned
              ? {
                  background: "var(--collie-accent-soft)",
                  color: "var(--collie-accent-text)",
                  borderColor: "var(--collie-accent)",
                }
              : undefined
          }
          title={pinned ? "取消钉住（切回顶部浮窗）" : "钉住独立窗口"}
          aria-label={pinned ? "取消钉住" : "钉住"}
        >
          {pinned ? (
            <Pin className="w-3.5 h-3.5" strokeWidth={1.8} />
          ) : (
            <PinOff className="w-3.5 h-3.5" strokeWidth={1.75} />
          )}
        </button>

        {/* Settings */}
        <button
          type="button"
          onClick={() => setShowSettings(true)}
          className="glass-pill w-8 h-8 rounded-lg flex items-center justify-center"
          title="设置"
          aria-label="设置"
        >
          <Settings className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>

        {/* Shrink back to top menu-bar compact board */}
        <button
          type="button"
          onClick={() => void setWindowMode("compact")}
          className="glass-pill w-8 h-8 rounded-lg flex items-center justify-center"
          title="缩小回顶部菜单栏小看板"
          aria-label="缩小为顶部小窗"
        >
          <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>

        {/* Collapse / Hide to top menu bar */}
        <button
          type="button"
          onClick={() => void hideWindow()}
          className="glass-pill w-8 h-8 rounded-lg flex items-center justify-center"
          title="收起到顶部菜单栏 (Esc)"
          aria-label="收起到顶部菜单栏"
        >
          <ChevronUp className="w-4 h-4" strokeWidth={1.9} />
        </button>
      </div>
    </header>
  );
}
