import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  GitRepoStatus,
  IssueItem,
  LaunchIssueRequest,
  LaunchIssueResult,
  LinkedThreadInfo,
  NoteItem,
  OverviewSnapshot,
  ProjectSnapshot,
  RemoteProjectOption,
  SourceAccount,
  TimeSuggestion,
  WeeklyMaterialItem,
  WeeklyReportRequest,
  WeeklyReportResult,
} from "../types/collie";

export interface SaveAccountInput {
  account: SourceAccount;
  token?: string | null;
}

export interface MoveIssueInput {
  projectId: string;
  issueIid: number;
  boardId: number;
  fromListId: string;
  toListId: string;
}

export const isTauriRuntime = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(cmd, args);
}

export const collieApi = {
  // Settings & Accounts (tokens stored in macOS Keychain via Rust)
  getSettings: () => call<AppSettings>("get_settings"),
  saveSettings: (settings: AppSettings) =>
    call<AppSettings>("save_settings", { settings }),
  saveAccount: (input: SaveAccountInput) =>
    call<SourceAccount>("save_account", {
      account: input.account,
      token: input.token ?? null,
    }),
  deleteAccount: (accountId: string) =>
    call<void>("delete_account", { accountId }),
  testAccountConnection: (accountId: string) =>
    call<SourceAccount>("test_account_connection", { accountId }),
  listRemoteProjects: (accountId: string, search?: string) =>
    call<RemoteProjectOption[]>("list_remote_projects", {
      accountId,
      search: search ?? "",
    }),
  saveGenericAiKey: (apiKey: string) =>
    call<void>("save_generic_ai_key", { apiKey }),

  // Sync & Cache (Zero polling: cache-first + on-demand refresh)
  getCachedOverview: () => call<OverviewSnapshot | null>("get_cached_overview"),
  syncOverview: () => call<OverviewSnapshot>("sync_overview"),
  getCachedProjectSnapshot: (projectId: string) =>
    call<ProjectSnapshot | null>("get_cached_project_snapshot", { projectId }),
  syncProject: (projectId: string) =>
    call<ProjectSnapshot>("sync_project", { projectId }),

  // Issue & Board mutations
  moveIssueColumn: (input: MoveIssueInput) =>
    call<IssueItem>("move_issue_column", { req: input }),
  getIssueNotes: (projectId: string, issueIid: number) =>
    call<NoteItem[]>("get_issue_notes", { projectId, issueIid }),
  addIssueNote: (projectId: string, issueIid: number, body: string) =>
    call<NoteItem>("add_issue_note", { projectId, issueIid, body }),
  getMrNotes: (projectId: string, mrIid: number) =>
    call<NoteItem[]>("get_mr_notes", { projectId, mrIid }),
  addMrNote: (projectId: string, mrIid: number, body: string) =>
    call<NoteItem>("add_mr_note", { projectId, mrIid, body }),
  markTodoDone: (accountId: string, todoId: number) =>
    call<number>("mark_todo_done", { accountId, todoId }),

  // Authenticated GitLab Image Proxy -> returns data:image/...;base64,...
  proxyGitlabImage: (projectId: string, imageUrl: string) =>
    call<string>("proxy_gitlab_image", { projectId, imageUrl }),

  // Time Tracking (Actual Spent Time)
  estimateIssueTime: (projectId: string, issueIid: number) =>
    call<TimeSuggestion>("estimate_issue_time", { projectId, issueIid }),
  addSpentTime: (
    projectId: string,
    issueIid: number,
    duration: string,
    summary?: string
  ) =>
    call<IssueItem>("add_spent_time", {
      projectId,
      issueIid,
      duration,
      summary: summary ?? null,
    }),

  // Git & Launchers & T3 Code L2
  inspectGitRepo: (repoPath: string) =>
    call<GitRepoStatus>("inspect_git_repo", { repoPath }),
  launchIssue: (req: LaunchIssueRequest) =>
    call<LaunchIssueResult>("launch_issue", { req }),
  refreshLinkedThread: (projectId: string, issueIid: number) =>
    call<LinkedThreadInfo | null>("refresh_linked_thread", {
      projectId,
      issueIid,
    }),
  sendThreadFollowup: (
    projectId: string,
    issueIid: number,
    message: string
  ) =>
    call<LinkedThreadInfo>("send_thread_followup", {
      projectId,
      issueIid,
      message,
    }),
  openInT3Code: (repoPath: string) =>
    call<void>("open_in_t3_code", { repoPath }),
  cleanupCollieWorktree: (projectId: string, issueIid: number) =>
    call<void>("cleanup_collie_worktree", { projectId, issueIid }),

  // Weekly Report & Dual-Channel AI
  collectWeeklyMaterials: (
    projectIds: string[],
    startDate: string,
    endDate: string,
    perspective: "personal" | "manager"
  ) =>
    call<WeeklyMaterialItem[]>("collect_weekly_materials", {
      projectIds,
      startDate,
      endDate,
      perspective,
    }),
  generateWeeklyReport: (req: WeeklyReportRequest) =>
    call<WeeklyReportResult>("generate_weekly_report", { req }),

  // Window management (macOS menu bar popover <-> expanded board <-> pinned window)
  setWindowMode: (mode: "compact" | "expanded") =>
    call<"compact" | "expanded">("set_window_mode", { mode }),
  setWindowPinned: (pinned: boolean) =>
    call<boolean>("set_window_pinned", { pinned }),
  hideMainWindow: () => call<void>("hide_main_window"),
  updateTrayBadge: (mentionCount: number) =>
    call<void>("update_tray_badge", { mentionCount }),
  openExternalUrl: (url: string) => call<void>("open_external_url", { url }),
};
