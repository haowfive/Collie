import { useEffect, useMemo } from "react";
import { listen } from "@tauri-apps/api/event";
import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import { CompactPopover } from "./components/CompactPopover";
import { DetailDrawer } from "./components/DetailDrawer";
import { IssueBoard } from "./components/IssueBoard";
import { MilestoneBar } from "./components/MilestoneBar";
import { MissingTimeModal } from "./components/MissingTimeModal";
import { MissingTimeToast } from "./components/MissingTimeToast";
import { MrList } from "./components/MrList";
import { OverviewPage } from "./components/OverviewPage";
import { QuickSearchModal } from "./components/QuickSearchModal";
import { SettingsModal } from "./components/SettingsModal";
import { TopBar } from "./components/TopBar";
import { WeeklyReportModal } from "./components/WeeklyReportModal";
import { isTauriRuntime } from "./services/collieApi";
import { useCollieStore, type WindowMode } from "./stores/useCollieStore";

export function App() {
  const settings = useCollieStore((s) => s.settings);
  const initialized = useCollieStore((s) => s.initialized);
  const activeView = useCollieStore((s) => s.activeView);
  const activeProjectId = useCollieStore((s) => s.activeProjectId);
  const activeTab = useCollieStore((s) => s.activeTab);
  const activeBoardIds = useCollieStore((s) => s.activeBoardIds);
  const snapshots = useCollieStore((s) => s.snapshots);
  const windowMode = useCollieStore((s) => s.windowMode);
  const toast = useCollieStore((s) => s.toast);

  const bootstrap = useCollieStore((s) => s.bootstrap);
  const syncActive = useCollieStore((s) => s.syncActive);
  const handleWindowVisible = useCollieStore((s) => s.handleWindowVisible);
  const setWindowModeLocal = useCollieStore((s) => s.setWindowModeLocal);
  const setShowQuickSearch = useCollieStore((s) => s.setShowQuickSearch);
  const closeTopOverlayOrHide = useCollieStore((s) => s.closeTopOverlayOrHide);
  const clearToast = useCollieStore((s) => s.clearToast);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Apply system | light | dark theme class
  useEffect(() => {
    const theme = settings?.theme ?? "system";
    const mq = window.matchMedia("(prefers-color-scheme: dark)");

    const apply = () => {
      const isDark =
        theme === "dark" || (theme === "system" && mq.matches);
      document.documentElement.classList.toggle("dark", isDark);
    };

    apply();
    if (theme === "system") {
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
  }, [settings?.theme]);

  // Keyboard shortcuts: Cmd+K quick search, Cmd+R sync, block WebView reload (F5 / Shift+Cmd+R / contextmenu), Escape cascade
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F5") {
        e.preventDefault();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowQuickSearch(true);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "r") {
        e.preventDefault();
        void syncActive(true);
        return;
      }
      if (e.key === "Escape") {
        if (
          document.querySelector(
            "[data-collie-lightbox], [data-collie-menu-open]"
          )
        ) {
          return;
        }
        e.preventDefault();
        closeTopOverlayOrHide();
      }
    };
    const onContextMenu = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      const isEditable = Boolean(
        el?.closest("input, textarea, [contenteditable='true']")
      );
      const hasSelection = Boolean(window.getSelection()?.toString().trim());
      // Suppress WKWebView's native Reload menu outside text fields / selections.
      if (!isEditable && !hasSelection) {
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("contextmenu", onContextMenu);
    };
  }, [syncActive, setShowQuickSearch, closeTopOverlayOrHide]);

  // Focus & visibility-driven silent sync + Tauri tray events (zero polling timers)
  useEffect(() => {
    const onFocus = () => handleWindowVisible();
    const onVisibility = () => {
      if (!document.hidden) handleWindowVisible();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    let unlisteners: Array<() => void> = [];
    if (isTauriRuntime()) {
      void Promise.all([
        listen<WindowMode>("collie://window-mode-changed", (e) => {
          setWindowModeLocal(e.payload === "expanded" ? "expanded" : "compact");
        }),
        listen("collie://window-shown", () => {
          handleWindowVisible();
        }),
        listen("collie://sync-requested", () => {
          void syncActive(true);
        }),
      ]).then((fns) => {
        unlisteners = fns;
      });
    }

    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      for (const fn of unlisteners) fn();
    };
  }, [handleWindowVisible, setWindowModeLocal, syncActive]);

  const activeProject = useMemo(
    () =>
      activeProjectId
        ? settings?.projects.find((p) => p.id === activeProjectId) ?? null
        : null,
    [settings, activeProjectId]
  );

  const activeSnapshot = activeProjectId ? snapshots[activeProjectId] ?? null : null;

  const activeBoard = useMemo(() => {
    if (!activeSnapshot || !activeProjectId) return null;
    const chosenId =
      activeBoardIds[activeProjectId] ?? activeSnapshot.activeBoardId;
    return (
      activeSnapshot.boards.find((b) => b.id === chosenId) ??
      activeSnapshot.boards[0] ??
      null
    );
  }, [activeSnapshot, activeProjectId, activeBoardIds]);

  return (
    <div
      className={`collie-shell h-full w-full flex flex-col overflow-hidden relative ${
        windowMode === "compact" ? "rounded-[14px] border" : ""
      }`}
      style={
        windowMode === "compact"
          ? { borderColor: "var(--collie-border-strong)" }
          : undefined
      }
    >
      <div
        key={windowMode}
        className="flex-1 min-h-0 flex flex-col overflow-hidden collie-mode-enter"
      >
        {windowMode === "compact" ? (
          <CompactPopover />
        ) : (
          <>
            <TopBar />

            <div className="flex-1 min-h-0 flex overflow-hidden">
              <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
                {!initialized ? (
                  <div
                    className="flex-1 flex items-center justify-center gap-2 text-[13.5px]"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.6} />
                    正在加载 Collie
                  </div>
                ) : activeView === "overview" || !activeProject ? (
                  <OverviewPage />
                ) : !activeSnapshot ? (
                  <div
                    className="flex-1 flex items-center justify-center gap-2 text-[13.5px]"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.6} />
                    正在同步「{activeProject.name}」
                  </div>
                ) : (
                  <>
                    {activeTab === "board" && (
                      <MilestoneBar
                        project={activeProject}
                        snapshot={activeSnapshot}
                        board={activeBoard}
                      />
                    )}
                    <div className="flex-1 min-h-0 overflow-hidden">
                      {activeTab === "mrs" ? (
                        <MrList project={activeProject} snapshot={activeSnapshot} />
                      ) : activeBoard ? (
                        <IssueBoard
                          project={activeProject}
                          snapshot={activeSnapshot}
                          board={activeBoard}
                        />
                      ) : (
                        <div
                          className="h-full flex items-center justify-center text-[13.5px]"
                          style={{ color: "var(--collie-text-muted)" }}
                        >
                          暂无可用 Issue 看板
                        </div>
                      )}
                    </div>
                  </>
                )}
              </main>

              <DetailDrawer />
            </div>
          </>
        )}
      </div>

      {/* Modals & Floating Notifications */}
      <QuickSearchModal />
      <MissingTimeModal />
      <WeeklyReportModal />
      <SettingsModal />
      <MissingTimeToast />

      {toast && (
        <div
          className="fixed left-1/2 -translate-x-1/2 bottom-5 z-[60] glass-popover rounded-xl px-4 py-2.5 flex items-center gap-2.5 text-[13.5px] max-w-md"
          role="status"
        >
          {toast.tone === "success" ? (
            <CheckCircle2
              className="w-4 h-4 shrink-0"
              strokeWidth={1.6}
              style={{ color: "var(--collie-success)" }}
            />
          ) : toast.tone === "error" ? (
            <AlertCircle
              className="w-4 h-4 shrink-0"
              strokeWidth={1.6}
              style={{ color: "var(--collie-danger)" }}
            />
          ) : (
            <Info
              className="w-4 h-4 shrink-0"
              strokeWidth={1.6}
              style={{ color: "var(--collie-accent)" }}
            />
          )}
          <span className="truncate">{toast.message}</span>
          <button
            type="button"
            onClick={clearToast}
            className="collie-ghost w-6 h-6 rounded-md flex items-center justify-center ml-1 shrink-0"
            aria-label="关闭提示"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>
        </div>
      )}
    </div>
  );
}
