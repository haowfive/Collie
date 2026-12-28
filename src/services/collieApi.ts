import { invoke } from "@tauri-apps/api/core";
import type {
  AiConnectionTestResult,
  AppSettings,
  IssueItem,
  MergeMergeRequestInput,
  MergeRequestItem,
  NoteItem,
  OverviewSnapshot,
  ProjectSnapshot,
  RemoteProjectOption,
  RequestMrReviewInput,
  ReviewBotHealthStatus,
  SourceAccount,
  TimeSuggestion,
  UpdateIssueMetaInput,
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

export interface ReorderIssueInput {
  projectId: string;
  issueIid: number;
  moveAfterId?: number | null;
  moveBeforeId?: number | null;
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
  fetchAiModels: (baseUrl: string, apiKey?: string | null) =>
    call<string[]>("fetch_ai_models", {
      baseUrl,
      apiKey: apiKey ?? null,
    }),
  testAiConnection: (
    baseUrl: string,
    apiKey?: string | null,
    model?: string | null
  ) =>
    call<AiConnectionTestResult>("test_ai_connection", {
      baseUrl,
      apiKey: apiKey ?? null,
      model: model ?? null,
    }),
  fetchCodexModels: () => call<string[]>("fetch_codex_models"),
  testCodexConnection: (model?: string | null) =>
    call<AiConnectionTestResult>("test_codex_connection", {
      model: model ?? null,
    }),

  // Sync & Cache (Zero polling: cache-first + on-demand refresh)
  getCachedOverview: () => call<OverviewSnapshot | null>("get_cached_overview"),
  syncOverview: () => call<OverviewSnapshot>("sync_overview"),
  getCachedProjectSnapshot: (projectId: string) =>
    call<ProjectSnapshot | null>("get_cached_project_snapshot", { projectId }),
  syncProject: (projectId: string) =>
    call<ProjectSnapshot>("sync_project", { projectId }),

  // Issue, Board & MR mutations
  moveIssueColumn: (input: MoveIssueInput) =>
    call<IssueItem>("move_issue_column", { req: input }),
  reorderIssue: (input: ReorderIssueInput) =>
    call<void>("reorder_issue", {
      req: {
        projectId: input.projectId,
        issueIid: input.issueIid,
        moveAfterId: input.moveAfterId ?? null,
        moveBeforeId: input.moveBeforeId ?? null,
      },
    }),
  updateIssueMeta: (input: UpdateIssueMetaInput) =>
    call<IssueItem>("update_issue_meta", {
      req: {
        projectId: input.projectId,
        issueIid: input.issueIid,
        assigneeIds: input.assigneeIds ?? null,
        milestoneId: input.milestoneId ?? null,
      },
    }),
  getIssueDetail: (projectId: string, issueIid: number) =>
    call<IssueItem>("get_issue_detail", { projectId, issueIid }),
  getMrDetail: (projectId: string, mrIid: number) =>
    call<MergeRequestItem>("get_mr_detail", { projectId, mrIid }),
  getIssueNotes: (projectId: string, issueIid: number) =>
    call<NoteItem[]>("get_issue_notes", { projectId, issueIid }),
  addIssueNote: (projectId: string, issueIid: number, body: string) =>
    call<NoteItem>("add_issue_note", { projectId, issueIid, body }),
  getMrNotes: (projectId: string, mrIid: number) =>
    call<NoteItem[]>("get_mr_notes", { projectId, mrIid }),
  addMrNote: (projectId: string, mrIid: number, body: string) =>
    call<NoteItem>("add_mr_note", { projectId, mrIid, body }),
  mergeMergeRequest: (input: MergeMergeRequestInput) =>
    call<MergeRequestItem>("merge_merge_request", {
      req: {
        projectId: input.projectId,
        mrIid: input.mrIid,
        squash: Boolean(input.squash),
        shouldRemoveSourceBranch: Boolean(input.shouldRemoveSourceBranch),
      },
    }),
  requestMrAiReview: (input: RequestMrReviewInput) =>
    call<MergeRequestItem>("request_mr_ai_review", {
      req: {
        projectId: input.projectId,
        mrIid: input.mrIid,
      },
    }),
  checkReviewBotHealth: (url: string) =>
    call<ReviewBotHealthStatus>("check_review_bot_health", { url }),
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

  // Weekly Report
  collectWeeklyMaterials: (
    projectIds: string[],
    startDate: string,
    endDate: string,
    perspective: "personal" | "manager",
    statusFilters?: Record<string, string[]>
  ) =>
    call<WeeklyMaterialItem[]>("collect_weekly_materials", {
      projectIds,
      startDate,
      endDate,
      perspective,
      statusFilters: statusFilters ?? null,
    }),
  generateWeeklyReport: (req: WeeklyReportRequest) =>
    call<WeeklyReportResult>("generate_weekly_report", { req }),

  // Window management (macOS menu bar popover <-> expanded board <-> pinned window)
  getWindowMode: () => call<"compact" | "expanded">("get_window_mode"),
  setWindowMode: (mode: "compact" | "expanded") =>
    call<"compact" | "expanded">("set_window_mode", { mode }),
  setWindowPinned: (pinned: boolean) =>
    call<boolean>("set_window_pinned", { pinned }),
  hideMainWindow: () => call<void>("hide_main_window"),
  updateTrayBadge: (mentionCount: number) =>
    call<void>("update_tray_badge", { mentionCount }),
  openExternalUrl: (url: string) => call<void>("open_external_url", { url }),
};
