export type ProviderKind = "gitlab" | "github";
export type ProjectRole = "participant" | "manager";

export interface SourceAccount {
  id: string;
  name: string;
  provider: ProviderKind;
  baseUrl: string;
  username?: string | null;
  userId?: number | null;
  avatarUrl?: string | null;
  insecureTls: boolean;
  timeoutSecs: number;
  hasToken: boolean;
}

export interface MrReviewStageLabels {
  pending: string[];
  running: string[];
  changesRequested: string[];
  needsHuman: string[];
  readyForHuman: string[];
}

export interface ProjectConfig {
  id: string;
  accountId: string;
  remoteProjectId: number;
  name: string;
  pathWithNamespace: string;
  webUrl: string;
  role: ProjectRole;
  defaultBoardId?: number | null;
  reviewLabelPrefix: string;
  reviewLabels: string[];
  reviewStageLabels?: MrReviewStageLabels | null;
  reviewBotHealthUrl?: string | null;
  doneLabels?: string[];
  enabled: boolean;
}

export type AiProvider = "openai" | "codex";

export interface AiConfig {
  provider?: AiProvider;
  genericBaseUrl: string;
  genericModel: string;
  genericHasApiKey: boolean;
  availableModels?: string[];
  codexModel?: string;
  codexAvailableModels?: string[];
  genericCliCommand?: string | null;
}

export interface AiConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  models: string[];
  testedModel?: string | null;
  message: string;
}

export interface WeeklyTemplate {
  id: string;
  name: string;
  content: string;
}

export interface WeeklyReportConfig {
  defaultMode: "lookback_days" | "this_week";
  lookbackDays: number;
  templates: WeeklyTemplate[];
  lastProjectIds: string[];
  projectStatusFilters?: Record<string, string[]>;
}

export interface AppSettings {
  shortcut: string;
  theme: "system" | "light" | "dark";
  demoMode: boolean;
  accounts: SourceAccount[];
  projects: ProjectConfig[];
  ai: AiConfig;
  weeklyReport: WeeklyReportConfig;
}

export interface RemoteProjectOption {
  id: number;
  name: string;
  pathWithNamespace: string;
  webUrl: string;
  defaultBranch?: string | null;
}

export interface LabelInfo {
  name: string;
  color: string;
  textColor?: string | null;
}

export interface UserRef {
  id: number;
  name: string;
  username: string;
  avatarUrl?: string | null;
}

export interface MilestoneInfo {
  id: number;
  iid: number;
  title: string;
  state: string;
  dueDate?: string | null;
  webUrl?: string | null;
}

export interface TimeStats {
  timeEstimate: number;
  totalTimeSpent: number;
  humanTimeEstimate?: string | null;
  humanTotalTimeSpent?: string | null;
}

export interface BoardList {
  id: string;
  listType: "backlog" | "label" | "milestone" | "assignee" | "closed";
  position: number;
  title: string;
  color?: string | null;
  labelName?: string | null;
  milestoneId?: number | null;
  assigneeId?: number | null;
}

export interface BoardInfo {
  id: number;
  name: string;
  hideBacklogList: boolean;
  hideClosedList: boolean;
  lists: BoardList[];
}

export interface IssueItem {
  id: number;
  iid: number;
  projectId: string;
  remoteProjectId: number;
  projectName: string;
  title: string;
  description: string;
  state: "opened" | "closed";
  labels: LabelInfo[];
  assignees: UserRef[];
  author?: UserRef | null;
  milestone?: MilestoneInfo | null;
  timeStats: TimeStats;
  userNotesCount: number;
  mergeRequestsCount: number;
  webUrl: string;
  createdAt: string;
  updatedAt: string;
  closedAt?: string | null;
  hasMentionForMe: boolean;
  todoId?: number | null;
}

export interface MergeRequestItem {
  id: number;
  iid: number;
  projectId: string;
  remoteProjectId: number;
  projectName: string;
  title: string;
  description: string;
  state: "opened" | "merged" | "closed";
  sourceBranch: string;
  targetBranch: string;
  author?: UserRef | null;
  assignees: UserRef[];
  reviewers: UserRef[];
  labels: LabelInfo[];
  reviewLabels: LabelInfo[];
  pipelineStatus?: string | null;
  hasConflicts: boolean;
  draft: boolean;
  userNotesCount: number;
  changesCount?: string | null;
  webUrl: string;
  createdAt: string;
  updatedAt: string;
  mergedAt?: string | null;
  hasMentionForMe: boolean;
  todoId?: number | null;
}

export interface TodoItem {
  id: number;
  accountId: string;
  projectId?: string | null;
  remoteProjectId: number;
  projectName: string;
  targetType: "Issue" | "MergeRequest";
  targetIid: number;
  targetTitle: string;
  actionName: string;
  body: string;
  author?: UserRef | null;
  targetUrl: string;
  createdAt: string;
}

export interface NoteItem {
  id: number;
  body: string;
  author?: UserRef | null;
  createdAt: string;
  system: boolean;
}

export interface ProjectSnapshot {
  projectId: string;
  syncedAt: string;
  offline: boolean;
  errorMessage?: string | null;
  boards: BoardInfo[];
  activeBoardId?: number | null;
  issues: IssueItem[];
  mergeRequests: MergeRequestItem[];
  milestones: MilestoneInfo[];
  members: UserRef[];
  labels: LabelInfo[];
}

export interface AccountStatus {
  accountId: string;
  accountName: string;
  offline: boolean;
  errorMessage?: string | null;
}

export interface OverviewSnapshot {
  syncedAt: string;
  todos: TodoItem[];
  accountStatuses: AccountStatus[];
}

export interface MergeMergeRequestInput {
  projectId: string;
  mrIid: number;
  squash?: boolean;
  shouldRemoveSourceBranch?: boolean;
}

export interface RequestMrReviewInput {
  projectId: string;
  mrIid: number;
}

export interface ReviewBotJobSummary {
  project: string;
  projectId?: number | null;
  mrIid: number;
  startedAt?: string | null;
}

export interface ReviewBotHealthStatus {
  reachable: boolean;
  ok: boolean;
  mode?: string | null;
  offline: boolean;
  activeCount: number;
  queuedCount: number;
  currentJobs: ReviewBotJobSummary[];
  error?: string | null;
}

export interface UpdateIssueMetaInput {
  projectId: string;
  issueIid: number;
  assigneeIds?: number[] | null;
  milestoneId?: number | null;
}

export interface TimeSuggestion {
  projectId: string;
  issueIid: number;
  suggestedSeconds: number;
  suggestedLabel: string;
  basisSummary: string;
}

export interface WeeklyMaterialItem {
  key: string;
  kind: "issue" | "mr";
  projectId: string;
  projectName: string;
  iid: number;
  title: string;
  statusTag: string;
  isCompleted?: boolean;
  timeSpentHuman?: string | null;
  timeSpentSeconds?: number;
  updatedAt: string;
  webUrl: string;
  selected: boolean;
}

export interface WeeklyReportRequest {
  startDate: string;
  endDate: string;
  perspective: "personal" | "manager";
  templateContent: string;
  items: WeeklyMaterialItem[];
  extraNotes: string;
}

export interface WeeklyReportResult {
  mode: "ai" | "codex" | "local";
  content: string;
  fallbackNotice?: string | null;
}
