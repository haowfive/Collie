import { create } from "zustand";
import { api } from "../services/bridge";
import { isTauriRuntime } from "../services/collieApi";
import type {
  AppSettings,
  IssueItem,
  MergeRequestItem,
  OverviewSnapshot,
  ProjectSnapshot,
  TimeSuggestion,
  TodoItem,
  UpdateIssueMetaInput,
} from "../types/collie";
import {
  applyOptimisticMove,
  isMissingTimeReminderForUser,
  isTimeReminderTargetList,
  reorderIssuesList,
  type BoardSortMode,
} from "../utils/boardHelpers";
import type { MrReviewFilter } from "../utils/mrReview";

export type ActiveView = "overview" | "project";
export type ActiveTab = "overview" | "board" | "mrs";
export type ScopeFilter = "mine" | "all";
export type WindowMode = "compact" | "expanded";

export interface SelectedItem {
  kind: "issue" | "mr";
  projectId: string;
  iid: number;
  todoId?: number | null;
  accountId?: string | null;
  remoteProjectId?: number | null;
  projectName?: string | null;
  fallbackTitle?: string | null;
  webUrl?: string | null;
}

export interface MissingTimeBubbleState {
  projectId: string;
  issueIid: number;
  issueTitle: string;
  targetListTitle: string;
  loadingSuggestion: boolean;
  suggestion: TimeSuggestion | null;
}

export interface ToastMessage {
  id: number;
  tone: "info" | "success" | "error";
  message: string;
}

const SYNC_COOLDOWN_MS = 30_000;

let toastSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return "操作失败，请稍后重试";
}

export interface CollieState {
  settings: AppSettings | null;
  initialized: boolean;
  activeView: ActiveView;
  activeProjectId: string | null;
  activeTab: ActiveTab;
  activeBoardIds: Record<string, number>;
  scopeFilter: ScopeFilter;
  mrScopeFilter: ScopeFilter;
  milestoneFilter: number | null;
  memberFilter: number | null;
  boardSortMode: BoardSortMode;
  mrReviewFilter: MrReviewFilter;
  mrViewMode: "list" | "board";
  requestingReviewKeys: Record<string, boolean>;
  overview: OverviewSnapshot | null;
  snapshots: Record<string, ProjectSnapshot>;
  lastSyncedAt: Record<string, number>;
  windowMode: WindowMode;
  pinned: boolean;
  syncing: boolean;
  selectedItem: SelectedItem | null;
  showMissingTime: boolean;
  showWeeklyReport: boolean;
  showSettings: boolean;
  settingsTab: "accounts" | "ai" | "general";
  showQuickSearch: boolean;
  showMentionsPopover: boolean;
  toast: ToastMessage | null;
  missingTimeBubble: MissingTimeBubbleState | null;

  bootstrap: () => Promise<void>;
  selectOverview: () => void;
  selectProject: (projectId: string, preferredTab?: "board" | "mrs") => void;
  setActiveTab: (tab: ActiveTab) => void;
  setActiveBoardId: (projectId: string, boardId: number) => void;
  setScopeFilter: (scope: ScopeFilter) => void;
  setMrScopeFilter: (scope: ScopeFilter) => void;
  setMilestoneFilter: (milestoneId: number | null) => void;
  setMemberFilter: (memberId: number | null) => void;
  setBoardSortMode: (mode: BoardSortMode) => void;
  setMrReviewFilter: (filter: MrReviewFilter) => void;
  setMrViewMode: (mode: "list" | "board") => void;

  syncOverview: (force?: boolean) => Promise<void>;
  syncProject: (projectId: string, force?: boolean) => Promise<void>;
  syncActive: (force?: boolean) => Promise<void>;
  handleWindowVisible: () => void;

  moveIssue: (
    projectId: string,
    issueIid: number,
    boardId: number,
    fromListId: string,
    toListId: string,
    position?: { moveAfterId: number | null; moveBeforeId: number | null }
  ) => Promise<void>;
  reorderIssue: (
    projectId: string,
    issueIid: number,
    moveAfterId: number | null,
    moveBeforeId: number | null
  ) => Promise<void>;
  updateIssueMeta: (input: UpdateIssueMetaInput) => Promise<IssueItem | null>;
  logSpentTime: (
    projectId: string,
    issueIid: number,
    duration: string,
    summary?: string
  ) => Promise<IssueItem | null>;
  mergeMergeRequest: (
    projectId: string,
    mrIid: number,
    options?: { squash?: boolean; shouldRemoveSourceBranch?: boolean }
  ) => Promise<MergeRequestItem | null>;
  requestMrAiReview: (
    projectId: string,
    mrIid: number
  ) => Promise<MergeRequestItem | null>;
  markTodoDone: (
    accountId: string,
    todoId: number,
    options?: { silent?: boolean }
  ) => Promise<boolean>;
  updateIssueInSnapshot: (projectId: string, issue: IssueItem) => void;
  incrementNoteCount: (
    kind: "issue" | "mr",
    projectId: string,
    iid: number
  ) => void;

  openDetail: (item: SelectedItem) => void;
  openTodoDetail: (todo: TodoItem) => void;
  closeDetail: () => void;
  setShowMissingTime: (open: boolean) => void;
  setShowWeeklyReport: (open: boolean) => void;
  setShowSettings: (
    open: boolean,
    tab?: "accounts" | "ai" | "general"
  ) => void;
  setShowQuickSearch: (open: boolean) => void;
  setShowMentionsPopover: (open: boolean) => void;
  dismissMissingTimeBubble: () => void;
  showToast: (message: string, tone?: ToastMessage["tone"]) => void;
  clearToast: () => void;

  setWindowMode: (mode: WindowMode) => Promise<void>;
  setWindowModeLocal: (mode: WindowMode) => void;
  hideWindow: () => Promise<void>;
  togglePinned: () => Promise<void>;
  saveSettings: (next: AppSettings, resync?: boolean) => Promise<AppSettings | null>;
  enableDemoMode: () => Promise<void>;
  reloadSettingsOnly: () => Promise<AppSettings | null>;
  closeTopOverlayOrHide: () => void;
}

export const useCollieStore = create<CollieState>((set, get) => ({
  settings: null,
  initialized: false,
  activeView: "overview",
  activeProjectId: null,
  activeTab: "overview",
  activeBoardIds: {},
  scopeFilter: "all",
  mrScopeFilter: "all",
  milestoneFilter: null,
  memberFilter: null,
  boardSortMode: "board",
  mrReviewFilter: "all",
  mrViewMode: "list",
  requestingReviewKeys: {},
  overview: null,
  snapshots: {},
  lastSyncedAt: {},
  windowMode: "compact",
  pinned: false,
  syncing: false,
  selectedItem: null,
  showMissingTime: false,
  showWeeklyReport: false,
  showSettings: false,
  settingsTab: "accounts",
  showQuickSearch: false,
  showMentionsPopover: false,
  toast: null,
  missingTimeBubble: null,

  bootstrap: async () => {
    try {
      const [settings, runtimeMode] = await Promise.all([
        api.getSettings(),
        api.getWindowMode().catch(() => null),
      ]);
      const boardIds: Record<string, number> = {};
      for (const p of settings.projects) {
        if (p.defaultBoardId != null) {
          boardIds[p.id] = p.defaultBoardId;
        }
      }
      set((state) => ({
        settings,
        activeBoardIds: boardIds,
        windowMode:
          runtimeMode === "expanded" || runtimeMode === "compact"
            ? runtimeMode
            : state.windowMode,
        initialized: true,
      }));

      const enabledProjects = settings.projects.filter((p) => p.enabled);

      // Cache-first immediate hydration (zero blank screen)
      const [cachedOverview, ...cachedProjects] = await Promise.all([
        api.getCachedOverview().catch(() => null),
        ...enabledProjects.map((p) =>
          api.getCachedProjectSnapshot(p.id).catch(() => null)
        ),
      ]);

      const snapshots: Record<string, ProjectSnapshot> = {};
      const nextBoardIds = { ...boardIds };
      for (const snap of cachedProjects) {
        if (snap) {
          snapshots[snap.projectId] = snap;
          if (!nextBoardIds[snap.projectId] && snap.activeBoardId != null) {
            nextBoardIds[snap.projectId] = snap.activeBoardId;
          } else if (
            !nextBoardIds[snap.projectId] &&
            snap.boards.length > 0
          ) {
            nextBoardIds[snap.projectId] = snap.boards[0].id;
          }
        }
      }

      set({
        overview: cachedOverview,
        snapshots,
        activeBoardIds: nextBoardIds,
      });

      if (cachedOverview) {
        void api.updateTrayBadge(cachedOverview.todos.length).catch(() => {});
      }

      // Silent background sync for active view
      if (settings.demoMode || enabledProjects.length > 0 || settings.accounts.length > 0) {
        void get().syncActive(true);
      }
    } catch (err) {
      set({ initialized: true });
      get().showToast(`初始化失败：${formatError(err)}`, "error");
    }
  },

  selectOverview: () => {
    set({
      activeView: "overview",
      activeProjectId: null,
      activeTab: "overview",
      showMentionsPopover: false,
    });
    void get().syncActive(false);
  },

  selectProject: (projectId, preferredTab) => {
    const { activeTab } = get();
    const nextTab: ActiveTab =
      preferredTab ?? (activeTab === "overview" ? "board" : activeTab);
    set({
      activeView: "project",
      activeProjectId: projectId,
      activeTab: nextTab,
      scopeFilter: "all",
      mrScopeFilter: "all",
      milestoneFilter: null,
      memberFilter: null,
      mrReviewFilter: "all",
      showMentionsPopover: false,
    });
    void get().syncProject(projectId, false);
  },

  setActiveTab: (tab) => {
    if (tab === "overview") {
      get().selectOverview();
      return;
    }
    const { activeProjectId, settings } = get();
    let targetProjectId = activeProjectId;
    if (!targetProjectId) {
      const firstEnabled = settings?.projects.find((p) => p.enabled);
      if (!firstEnabled) return;
      targetProjectId = firstEnabled.id;
    }
    set({
      activeView: "project",
      activeProjectId: targetProjectId,
      activeTab: tab,
    });
    void get().syncProject(targetProjectId, false);
  },

  setActiveBoardId: (projectId, boardId) => {
    set((state) => ({
      activeBoardIds: { ...state.activeBoardIds, [projectId]: boardId },
    }));
  },

  setScopeFilter: (scopeFilter) =>
    set((state) => ({
      scopeFilter,
      memberFilter: scopeFilter === "mine" ? null : state.memberFilter,
    })),
  setMrScopeFilter: (mrScopeFilter) => set({ mrScopeFilter }),
  setMilestoneFilter: (milestoneFilter) => set({ milestoneFilter }),
  setMemberFilter: (memberFilter) =>
    set((state) => ({
      memberFilter,
      scopeFilter: memberFilter !== null ? "all" : state.scopeFilter,
    })),

  setBoardSortMode: (boardSortMode) => set({ boardSortMode }),
  setMrReviewFilter: (mrReviewFilter) => set({ mrReviewFilter }),
  setMrViewMode: (mrViewMode) => set({ mrViewMode }),

  syncOverview: async (force = false) => {
    const now = Date.now();
    const last = get().lastSyncedAt["overview"] ?? 0;
    if (!force && now - last < SYNC_COOLDOWN_MS) return;

    try {
      const overview = await api.syncOverview();
      set((state) => ({
        overview,
        lastSyncedAt: { ...state.lastSyncedAt, overview: Date.now() },
      }));
      void api.updateTrayBadge(overview.todos.length).catch(() => {});
    } catch (err) {
      if (force) {
        get().showToast(`总览同步失败：${formatError(err)}`, "error");
      }
    }
  },

  syncProject: async (projectId, force = false) => {
    const now = Date.now();
    const last = get().lastSyncedAt[projectId] ?? 0;
    if (!force && now - last < SYNC_COOLDOWN_MS) return;

    try {
      const snap = await api.syncProject(projectId);
      set((state) => {
        const currentBoardId = state.activeBoardIds[projectId];
        const boardStillValid =
          currentBoardId != null &&
          snap.boards.some((b) => b.id === currentBoardId);
        const resolvedBoardId = boardStillValid
          ? currentBoardId
          : snap.activeBoardId ?? snap.boards[0]?.id;
        return {
          snapshots: { ...state.snapshots, [projectId]: snap },
          activeBoardIds:
            resolvedBoardId != null
              ? { ...state.activeBoardIds, [projectId]: resolvedBoardId }
              : state.activeBoardIds,
          lastSyncedAt: { ...state.lastSyncedAt, [projectId]: Date.now() },
        };
      });
    } catch (err) {
      if (force) {
        get().showToast(`项目同步失败：${formatError(err)}`, "error");
      }
    }
  },

  syncActive: async (force = false) => {
    const { settings, activeView, activeProjectId } = get();
    if (!settings) return;
    const enabledProjects = settings.projects.filter((p) => p.enabled);

    set({ syncing: true });
    try {
      await get().syncOverview(force);
      if (activeView === "project" && activeProjectId) {
        await get().syncProject(activeProjectId, force);
      } else {
        // Sync projects sequentially (each project uses 2-way batched requests) so self-hosted GitLab never returns 502.
        for (const proj of enabledProjects) {
          await get().syncProject(proj.id, force);
        }
      }
    } finally {
      set({ syncing: false });
    }
  },

  handleWindowVisible: () => {
    if (!get().initialized) return;
    void get().syncActive(false);
  },

  moveIssue: async (
    projectId,
    issueIid,
    boardId,
    fromListId,
    toListId,
    position
  ) => {
    if (fromListId === toListId) return;
    const snapshot = get().snapshots[projectId];
    if (!snapshot) return;
    const board =
      snapshot.boards.find((b) => b.id === boardId) ?? snapshot.boards[0];
    const targetIssue = snapshot.issues.find((i) => i.iid === issueIid);
    if (!board || !targetIssue) return;

    const toList = board.lists.find((l) => l.id === toListId);
    const previousIssues = snapshot.issues;
    const optimisticIssue = applyOptimisticMove(
      targetIssue,
      board,
      fromListId,
      toListId
    );

    set((state) => {
      const snap = state.snapshots[projectId];
      if (!snap) return state;
      let nextIssues = snap.issues.map((i) =>
        i.iid === issueIid ? optimisticIssue : i
      );
      if (
        position &&
        (position.moveAfterId != null || position.moveBeforeId != null)
      ) {
        nextIssues = reorderIssuesList(
          nextIssues,
          issueIid,
          position.moveAfterId,
          position.moveBeforeId
        );
      }
      return {
        snapshots: {
          ...state.snapshots,
          [projectId]: {
            ...snap,
            issues: nextIssues,
          },
        },
      };
    });

    try {
      const authoritative = await api.moveIssueColumn({
        projectId,
        issueIid,
        boardId,
        fromListId,
        toListId,
      });
      get().updateIssueInSnapshot(projectId, authoritative);

      if (
        position &&
        (position.moveAfterId != null || position.moveBeforeId != null)
      ) {
        await api
          .reorderIssue({
            projectId,
            issueIid,
            moveAfterId: position.moveAfterId,
            moveBeforeId: position.moveBeforeId,
          })
          .catch(() => {
            // Keep column change succeeded even if server reorder endpoint rejects an older GitLab instance.
          });
      }

      const currentSettings = get().settings;
      const proj = currentSettings?.projects.find((p) => p.id === projectId);
      const acc = proj
        ? currentSettings?.accounts.find((a) => a.id === proj.accountId)
        : undefined;

      if (
        toList &&
        isTimeReminderTargetList(toList) &&
        isMissingTimeReminderForUser(authoritative, acc?.userId, acc?.username, true)
      ) {
        set({
          missingTimeBubble: {
            projectId,
            issueIid,
            issueTitle: authoritative.title,
            targetListTitle: toList.title,
            loadingSuggestion: true,
            suggestion: null,
          },
        });
        api
          .estimateIssueTime(projectId, issueIid)
          .then((suggestion) => {
            set((state) => {
              if (
                state.missingTimeBubble?.projectId !== projectId ||
                state.missingTimeBubble?.issueIid !== issueIid
              ) {
                return state;
              }
              return {
                missingTimeBubble: {
                  ...state.missingTimeBubble,
                  loadingSuggestion: false,
                  suggestion,
                },
              };
            });
          })
          .catch(() => {
            set((state) =>
              state.missingTimeBubble
                ? {
                    missingTimeBubble: {
                      ...state.missingTimeBubble,
                      loadingSuggestion: false,
                    },
                  }
                : state
            );
          });
      }
    } catch (err) {
      // Rollback optimistic update on failure
      set((state) => {
        const snap = state.snapshots[projectId];
        if (!snap) return state;
        return {
          snapshots: {
            ...state.snapshots,
            [projectId]: {
              ...snap,
              issues: previousIssues,
            },
          },
        };
      });
      get().showToast(`写回列状态失败：${formatError(err)}`, "error");
    }
  },

  reorderIssue: async (projectId, issueIid, moveAfterId, moveBeforeId) => {
    if (moveAfterId == null && moveBeforeId == null) return;
    const snapshot = get().snapshots[projectId];
    if (!snapshot) return;
    const previousIssues = snapshot.issues;
    const nextIssues = reorderIssuesList(
      previousIssues,
      issueIid,
      moveAfterId,
      moveBeforeId
    );

    set((state) => {
      const snap = state.snapshots[projectId];
      if (!snap) return state;
      return {
        snapshots: {
          ...state.snapshots,
          [projectId]: {
            ...snap,
            issues: nextIssues,
          },
        },
      };
    });

    try {
      await api.reorderIssue({
        projectId,
        issueIid,
        moveAfterId,
        moveBeforeId,
      });
    } catch (err) {
      set((state) => {
        const snap = state.snapshots[projectId];
        if (!snap) return state;
        return {
          snapshots: {
            ...state.snapshots,
            [projectId]: {
              ...snap,
              issues: previousIssues,
            },
          },
        };
      });
      get().showToast(`调整 Issue 排序失败：${formatError(err)}`, "error");
    }
  },

  updateIssueMeta: async (input) => {
    try {
      const hadTodoBefore = (get().overview?.todos ?? []).some(
        (t) =>
          t.targetType === "Issue" &&
          t.targetIid === input.issueIid &&
          (t.projectId === input.projectId ||
            t.remoteProjectId ===
              get().settings?.projects.find((p) => p.id === input.projectId)
                ?.remoteProjectId)
      );
      const updated = await api.updateIssueMeta(input);
      get().updateIssueInSnapshot(input.projectId, updated);

      let autoDismissed = false;
      if (
        input.assigneeIds != null &&
        !updated.hasMentionForMe &&
        updated.todoId == null
      ) {
        set((state) => {
          const prevTodos = state.overview?.todos ?? [];
          const nextTodos = prevTodos.filter(
            (t) =>
              !(
                t.targetType === "Issue" &&
                t.targetIid === updated.iid &&
                (t.projectId === input.projectId ||
                  t.remoteProjectId === updated.remoteProjectId)
              )
          );
          if (nextTodos.length !== prevTodos.length) {
            autoDismissed = true;
          }
          const nextSelected =
            state.selectedItem?.kind === "issue" &&
            state.selectedItem.projectId === input.projectId &&
            state.selectedItem.iid === updated.iid
              ? { ...state.selectedItem, todoId: null }
              : state.selectedItem;
          return {
            overview: state.overview
              ? { ...state.overview, todos: nextTodos }
              : state.overview,
            selectedItem: nextSelected,
          };
        });
        if (autoDismissed || hadTodoBefore) {
          const remaining = get().overview?.todos.length ?? 0;
          void api.updateTrayBadge(remaining).catch(() => {});
        }
      }

      const label =
        autoDismissed
          ? "已转派并消除 @我 提醒"
          : input.assigneeIds != null && input.milestoneId != null
            ? "已更新指派人与迭代"
            : input.assigneeIds != null
              ? "已更新指派人"
              : "已更新 Milestone";
      get().showToast(label, "success");
      return updated;
    } catch (err) {
      get().showToast(`更新失败：${formatError(err)}`, "error");
      return null;
    }
  },

  logSpentTime: async (projectId, issueIid, duration, summary) => {
    try {
      const updated = await api.addSpentTime(
        projectId,
        issueIid,
        duration,
        summary
      );
      get().updateIssueInSnapshot(projectId, updated);
      const bubble = get().missingTimeBubble;
      if (
        bubble &&
        bubble.projectId === projectId &&
        bubble.issueIid === issueIid
      ) {
        set({ missingTimeBubble: null });
      }
      get().showToast(`已为 #${issueIid} 录入工时 ${duration}`, "success");
      return updated;
    } catch (err) {
      get().showToast(`录入工时失败：${formatError(err)}`, "error");
      return null;
    }
  },

  mergeMergeRequest: async (projectId, mrIid, options) => {
    try {
      const merged = await api.mergeMergeRequest({
        projectId,
        mrIid,
        squash: options?.squash ?? false,
        shouldRemoveSourceBranch: options?.shouldRemoveSourceBranch ?? false,
      });
      set((state) => {
        const snap = state.snapshots[projectId];
        const nextSnapshots = snap
          ? {
              ...state.snapshots,
              [projectId]: {
                ...snap,
                mergeRequests: snap.mergeRequests.map((m) =>
                  m.iid === merged.iid ? merged : m
                ),
              },
            }
          : state.snapshots;
        const nextTodos = (state.overview?.todos ?? []).filter(
          (t) =>
            !(
              t.targetType === "MergeRequest" &&
              t.targetIid === merged.iid &&
              (t.projectId === projectId ||
                t.remoteProjectId === merged.remoteProjectId)
            )
        );
        return {
          snapshots: nextSnapshots,
          overview: state.overview
            ? { ...state.overview, todos: nextTodos }
            : state.overview,
        };
      });
      const remaining = get().overview?.todos.length ?? 0;
      void api.updateTrayBadge(remaining).catch(() => {});
      get().showToast(`已合并 MR !${mrIid}`, "success");
      return merged;
    } catch (err) {
      get().showToast(`合并失败：${formatError(err)}`, "error");
      return null;
    }
  },

  requestMrAiReview: async (projectId, mrIid) => {
    const key = `${projectId}:${mrIid}`;
    if (get().requestingReviewKeys[key]) return null;
    set((state) => ({
      requestingReviewKeys: { ...state.requestingReviewKeys, [key]: true },
    }));
    try {
      const updated = await api.requestMrAiReview({ projectId, mrIid });
      set((state) => {
        const snap = state.snapshots[projectId];
        if (!snap) return state;
        const nextLabels = [...snap.labels];
        for (const lbl of updated.labels) {
          if (
            !nextLabels.some(
              (existing) =>
                existing.name.toLowerCase() === lbl.name.toLowerCase()
            )
          ) {
            nextLabels.push(lbl);
          }
        }
        return {
          snapshots: {
            ...state.snapshots,
            [projectId]: {
              ...snap,
              labels: nextLabels,
              mergeRequests: snap.mergeRequests.map((m) =>
                m.iid === updated.iid ? updated : m
              ),
            },
          },
        };
      });
      get().showToast(`已为 !${mrIid} 标记请求 AI 审核`, "success");
      return updated;
    } catch (err) {
      get().showToast(`请求 AI 审核失败：${formatError(err)}`, "error");
      return null;
    } finally {
      set((state) => {
        const next = { ...state.requestingReviewKeys };
        delete next[key];
        return { requestingReviewKeys: next };
      });
    }
  },

  markTodoDone: async (accountId, todoId, options) => {
    try {
      const serverRemaining = await api.markTodoDone(accountId, todoId);
      set((state) => {
        const nextTodos = (state.overview?.todos ?? []).filter(
          (t) => t.id !== todoId
        );
        const nextSnapshots: Record<string, ProjectSnapshot> = {};
        for (const [pid, snap] of Object.entries(state.snapshots)) {
          nextSnapshots[pid] = {
            ...snap,
            issues: snap.issues.map((issue) =>
              issue.todoId === todoId
                ? { ...issue, todoId: null, hasMentionForMe: false }
                : issue
            ),
            mergeRequests: snap.mergeRequests.map((mr) =>
              mr.todoId === todoId
                ? { ...mr, todoId: null, hasMentionForMe: false }
                : mr
            ),
          };
        }
        const nextSelected =
          state.selectedItem?.todoId === todoId
            ? { ...state.selectedItem, todoId: null }
            : state.selectedItem;
        return {
          overview: state.overview
            ? { ...state.overview, todos: nextTodos }
            : state.overview,
          snapshots: nextSnapshots,
          selectedItem: nextSelected,
          lastSyncedAt: { ...state.lastSyncedAt, overview: Date.now() },
        };
      });
      const remaining =
        typeof serverRemaining === "number"
          ? serverRemaining
          : get().overview?.todos.length ?? 0;
      await api.updateTrayBadge(remaining).catch(() => {});
      if (!options?.silent) {
        get().showToast("已消除 @我 待办", "success");
      }
      return true;
    } catch (err) {
      get().showToast(`标记已读失败：${formatError(err)}`, "error");
      return false;
    }
  },

  updateIssueInSnapshot: (projectId, issue) => {
    set((state) => {
      const snap = state.snapshots[projectId];
      if (!snap) return state;
      return {
        snapshots: {
          ...state.snapshots,
          [projectId]: {
            ...snap,
            issues: snap.issues.map((i) => (i.iid === issue.iid ? issue : i)),
          },
        },
      };
    });
  },

  incrementNoteCount: (kind, projectId, iid) => {
    set((state) => {
      const snap = state.snapshots[projectId];
      if (!snap) return state;
      if (kind === "issue") {
        return {
          snapshots: {
            ...state.snapshots,
            [projectId]: {
              ...snap,
              issues: snap.issues.map((i) =>
                i.iid === iid
                  ? { ...i, userNotesCount: i.userNotesCount + 1 }
                  : i
              ),
            },
          },
        };
      }
      return {
        snapshots: {
          ...state.snapshots,
          [projectId]: {
            ...snap,
            mergeRequests: snap.mergeRequests.map((m) =>
              m.iid === iid ? { ...m, userNotesCount: m.userNotesCount + 1 } : m
            ),
          },
        },
      };
    });
  },

  openDetail: (item) => {
    if (get().windowMode === "compact") {
      void get().setWindowMode("expanded");
    }
    set({ selectedItem: item, showMentionsPopover: false });
    if (!item.projectId.startsWith("remote:") && !get().snapshots[item.projectId]) {
      void get().syncProject(item.projectId, true);
    }
  },
  openTodoDetail: (todo) => {
    const projectId =
      todo.projectId || `remote:${todo.accountId}:${todo.remoteProjectId}`;
    get().openDetail({
      kind: todo.targetType === "MergeRequest" ? "mr" : "issue",
      projectId,
      iid: todo.targetIid,
      todoId: todo.id,
      accountId: todo.accountId,
      remoteProjectId: todo.remoteProjectId,
      projectName: todo.projectName,
      fallbackTitle: todo.targetTitle,
      webUrl: todo.targetUrl,
    });
  },
  closeDetail: () => set({ selectedItem: null }),
  setShowMissingTime: (showMissingTime) => {
    if (showMissingTime && get().windowMode === "compact") {
      void get().setWindowMode("expanded");
    }
    set({ showMissingTime });
  },
  setShowWeeklyReport: (showWeeklyReport) => {
    if (showWeeklyReport && get().windowMode === "compact") {
      void get().setWindowMode("expanded");
    }
    set({ showWeeklyReport });
  },
  setShowSettings: (showSettings, tab) => {
    if (showSettings && get().windowMode === "compact") {
      void get().setWindowMode("expanded");
    }
    set((state) => ({
      showSettings,
      settingsTab: tab ?? state.settingsTab,
    }));
  },
  setShowQuickSearch: (showQuickSearch) => set({ showQuickSearch }),
  setShowMentionsPopover: (showMentionsPopover) => set({ showMentionsPopover }),
  dismissMissingTimeBubble: () => set({ missingTimeBubble: null }),

  showToast: (message, tone = "info") => {
    const id = ++toastSeq;
    set({ toast: { id, tone, message } });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (get().toast?.id === id) {
        set({ toast: null });
      }
    }, 3400);
  },
  clearToast: () => set({ toast: null }),

  setWindowModeLocal: (mode) => {
    set((state) => ({
      windowMode: mode,
      pinned: mode === "compact" ? false : state.pinned,
    }));
  },

  setWindowMode: async (mode) => {
    // In Tauri macOS, let Rust drive `collie://window-mode-changed` right after
    // fading out and resizing the window so React never squishes into the old frame.
    if (!isTauriRuntime()) {
      set((state) => ({
        windowMode: mode,
        pinned: mode === "compact" ? false : state.pinned,
      }));
    }
    try {
      await api.setWindowMode(mode);
    } catch (err) {
      get().showToast(`切换窗口模式失败：${formatError(err)}`, "error");
    }
  },

  hideWindow: async () => {
    try {
      await api.hideMainWindow();
    } catch {
      // ignore outside Tauri
    }
  },

  togglePinned: async () => {
    const next = !get().pinned;
    try {
      const actual = await api.setWindowPinned(next);
      set({ pinned: actual });
    } catch (err) {
      get().showToast(`切换钉住模式失败：${formatError(err)}`, "error");
    }
  },

  saveSettings: async (next, resync = false) => {
    try {
      const saved = await api.saveSettings(next);
      set({ settings: saved });
      if (resync) {
        set({ lastSyncedAt: {} });
        await get().syncActive(true);
      }
      return saved;
    } catch (err) {
      get().showToast(`保存配置失败：${formatError(err)}`, "error");
      return null;
    }
  },

  enableDemoMode: async () => {
    const current = get().settings;
    if (!current) return;
    const saved = await get().saveSettings(
      { ...current, demoMode: true },
      true
    );
    if (saved) {
      const fresh = await api.getSettings();
      set({
        settings: fresh,
        activeView: "overview",
        activeProjectId: null,
        activeTab: "overview",
        lastSyncedAt: {},
      });
      await get().syncActive(true);
      get().showToast("已开启演示模式", "success");
    }
  },

  reloadSettingsOnly: async () => {
    try {
      const settings = await api.getSettings();
      set({ settings });
      return settings;
    } catch {
      return null;
    }
  },

  closeTopOverlayOrHide: () => {
    const state = get();
    if (state.showQuickSearch) {
      set({ showQuickSearch: false });
      return;
    }
    if (state.showMentionsPopover) {
      set({ showMentionsPopover: false });
      return;
    }
    if (state.showMissingTime) {
      set({ showMissingTime: false });
      return;
    }
    if (state.showWeeklyReport) {
      set({ showWeeklyReport: false });
      return;
    }
    if (state.showSettings) {
      set({ showSettings: false });
      return;
    }
    if (state.selectedItem) {
      set({ selectedItem: null });
      return;
    }
    if (state.windowMode === "compact") {
      void api.hideMainWindow().catch(() => {});
    }
  },
}));
