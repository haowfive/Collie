export type ProviderKind = "gitlab" | "github";
export type ProjectRole = "participant" | "manager";
export type WorkspaceMode = "worktree" | "current";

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

export interface ProjectConfig {
  id: string;
  accountId: string;
  remoteProjectId: number;
  name: string;
  pathWithNamespace: string;
  webUrl: string;
  role: ProjectRole;
  defaultBoardId?: number | null;
  localRepoPath?: string | null;
  defaultBaseBranch: string;
  branchTemplate: string;
  bugBranchTemplate: string;
  defaultWorkspaceMode: WorkspaceMode;
  defaultLauncherId: string;
  reviewLabelPrefix: string;
  reviewLabels: string[];
  allowMergeInApp: boolean;
  enabled: boolean;
}

export interface AiConfig {
  defaultWeeklyChannel: "t3code" | "generic";
  t3CliPath: string;
  t3WeeklyProjectPath?: string | null;
  genericBaseUrl: string;
  genericModel: string;
  genericHasApiKey: boolean;
  genericCliCommand?: string | null;
}

export interface WeeklyTemplate {
  id: string;
  name: string;
  content: string;
  writeToDingtalk: boolean;
}

export interface WeeklyReportConfig {
  defaultMode: "lookback_days" | "this_week";
  lookbackDays: number;
  templates: WeeklyTemplate[];
  lastProjectIds: string[];
}

export interface CustomLauncher {
  id: string;
  name: string;
  kind: "terminal_cli" | "editor" | "custom";
  commandTemplate: string;
  terminalApp?: string | null;
}

export interface AppSettings {
  shortcut: string;
  theme: "system" | "light" | "dark";
  demoMode: boolean;
  accounts: SourceAccount[];
  projects: ProjectConfig[];
  ai: AiConfig;
  weeklyReport: WeeklyReportConfig;
  customLaunchers: CustomLauncher[];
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

export interface LinkedThreadInfo {
  threadId: string;
  launcherId: string;
  repoPath: string;
  branchName?: string | null;
  baseBranch?: string | null;
  worktreePath?: string | null;
  managedByCollie: boolean;
  status: "running" | "waiting" | "completed" | "idle" | "unknown";
  waitingForInput: boolean;
  lastReply?: string | null;
  updatedAt?: string | null;
  link?: string | null;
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
  linkedThread?: LinkedThreadInfo | null;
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

export interface GitBranchInfo {
  name: string;
  isRemote: boolean;
  isCurrent: boolean;
}

export interface GitRepoStatus {
  isGitRepo: boolean;
  isDirty: boolean;
  currentBranch?: string | null;
  branches: GitBranchInfo[];
}

export interface LaunchIssueRequest {
  projectId: string;
  issueIid: number;
  launcherId: string;
  baseBranch: string;
  newBranch: string;
  fetchFirst: boolean;
  workspaceMode: WorkspaceMode;
  userNote: string;
  moveToListId?: string | null;
  boardId?: number | null;
  fromListId?: string | null;
  provider?: string | null;
  model?: string | null;
  modelOption?: string | null;
}

export interface LaunchIssueResult {
  linkedThread?: LinkedThreadInfo | null;
  message: string;
  copiedToClipboard: boolean;
}

export interface TimeSuggestion {
  projectId: string;
  issueIid: number;
  suggestedSeconds: number;
  suggestedLabel: string;
  threadActiveSeconds: number;
  gitActiveSeconds: number;
  commitCount: number;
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
  timeSpentHuman?: string | null;
  updatedAt: string;
  webUrl: string;
  selected: boolean;
}

export interface WeeklyReportRequest {
  startDate: string;
  endDate: string;
  perspective: "personal" | "manager";
  channel: "t3code" | "generic";
  templateContent: string;
  items: WeeklyMaterialItem[];
  extraNotes: string;
  writeToDingtalk: boolean;
}

export interface WeeklyReportResult {
  channel: string;
  content: string;
  threadId?: string | null;
  threadLink?: string | null;
}
