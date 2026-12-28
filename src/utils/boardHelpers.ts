import type {
  BoardInfo,
  BoardList,
  IssueItem,
  LabelInfo,
  MergeRequestItem,
  MrReviewStageLabels,
  ProjectConfig,
  ProjectSnapshot,
  TodoItem,
} from "../types/collie";

export interface ClassifiedIssueCard {
  issue: IssueItem;
  listId: string;
  remainingLabels: LabelInfo[];
}

export interface ClassifiedBoardColumn {
  list: BoardList;
  cards: ClassifiedIssueCard[];
}

export interface MilestoneProgressSegment {
  listId: string;
  title: string;
  color: string;
  count: number;
  percentage: number;
}

export interface MilestoneProgressSummary {
  total: number;
  completed: number;
  percentage: number;
  segments: MilestoneProgressSegment[];
}

export interface DateRange {
  startDate: string;
  endDate: string;
}

export type WeeklyPreset = "last_7_days" | "this_week" | "last_week" | "last_14_days";

export const UNASSIGNED_MEMBER_ID = -1;
export const WEEKLY_CLOSED_STATUS_KEY = "__closed__";

export interface WeeklyStatusOption {
  key: string;
  label: string;
  color: string;
  isDone: boolean;
  isPlanning: boolean;
}

export function getProjectWeeklyStatusOptions(
  project: ProjectConfig,
  snapshot: ProjectSnapshot | null | undefined
): WeeklyStatusOption[] {
  const options: WeeklyStatusOption[] = [];
  const seen = new Set<string>();

  const boards = snapshot?.boards ?? [];
  const preferredBoardId =
    project.defaultBoardId ?? snapshot?.activeBoardId ?? boards[0]?.id ?? null;
  const activeBoard =
    boards.find((b) => b.id === preferredBoardId) ?? boards[0] ?? null;

  if (activeBoard) {
    const completedIds = resolveCompletedListIds(activeBoard, project.doneLabels);
    const labelLists = [...activeBoard.lists]
      .filter((l) => l.listType === "label" && Boolean(l.labelName))
      .sort((a, b) => a.position - b.position);

    for (const list of labelLists) {
      const name = list.labelName!.trim();
      const norm = name.toLowerCase();
      if (!name || seen.has(norm)) continue;
      seen.add(norm);
      const isDone = completedIds.has(list.id);
      const isPlanning =
        !isDone && matchesAnyKeyword(name, PLANNING_KEYWORDS);
      options.push({
        key: name,
        label: list.title || name,
        color: list.color || "#64748b",
        isDone,
        isPlanning,
      });
    }
  } else if (snapshot?.labels?.length) {
    const customDone = (project.doneLabels ?? [])
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    for (const lbl of snapshot.labels) {
      const name = lbl.name.trim();
      const norm = name.toLowerCase();
      if (!name || seen.has(norm)) continue;
      seen.add(norm);
      const isDone =
        customDone.length > 0
          ? customDone.includes(norm)
          : matchesAnyKeyword(name, DONE_KEYWORDS);
      const isPlanning = !isDone && matchesAnyKeyword(name, PLANNING_KEYWORDS);
      options.push({
        key: name,
        label: name,
        color: lbl.color || "#64748b",
        isDone,
        isPlanning,
      });
    }
  }

  options.push({
    key: WEEKLY_CLOSED_STATUS_KEY,
    label: "Closed",
    color: "#16a34a",
    isDone: true,
    isPlanning: false,
  });

  return options;
}

export function getDefaultWeeklyStatusKeys(
  options: WeeklyStatusOption[],
  mode: "active_and_done" | "done_only" = "active_and_done"
): string[] {
  if (options.length === 0) return [WEEKLY_CLOSED_STATUS_KEY];
  const picked =
    mode === "done_only"
      ? options.filter((o) => o.isDone).map((o) => o.key)
      : options.filter((o) => !o.isPlanning).map((o) => o.key);
  if (picked.length > 0) return picked;
  return [options[options.length - 1].key];
}

const ACTIVE_OR_DONE_KEYWORDS = [
  "进行中",
  "开发中",
  "处理中",
  "验收中",
  "待验收",
  "测试中",
  "已完成",
  "完成",
  "doing",
  "in progress",
  "in-progress",
  "wip",
  "review",
  "testing",
  "qa",
  "verify",
  "done",
  "completed",
];

const PLANNING_KEYWORDS = [
  "排期中",
  "待排期",
  "待办",
  "待开始",
  "计划中",
  "未开始",
  "todo",
  "to do",
  "backlog",
  "planned",
  "open",
];

const DONE_KEYWORDS = [
  "已完成",
  "完成",
  "已验收",
  "已关闭",
  "done",
  "completed",
  "closed",
  "resolved",
];

const TIME_REMINDER_KEYWORDS = [
  "验收中",
  "待验收",
  "测试中",
  "已完成",
  "完成",
  "done",
  "completed",
  "review",
  "verify",
  "qa",
  "closed",
];

const DEFAULT_LIST_COLORS: Record<BoardList["listType"], string> = {
  backlog: "#94a3b8",
  label: "#3b82f6",
  milestone: "#0ea5e9",
  assignee: "#6366f1",
  closed: "#10b981",
};

function normalizeToken(value: string): string {
  const lower = value.trim().toLowerCase();
  const scopedIdx = lower.lastIndexOf("::");
  return scopedIdx >= 0 ? lower.slice(scopedIdx + 2).trim() : lower;
}

function matchesAnyKeyword(value: string, keywords: string[]): boolean {
  const raw = value.trim().toLowerCase();
  const scoped = normalizeToken(value);
  return keywords.some((kw) => raw === kw || scoped === kw || raw.includes(kw));
}

export function getVisibleBoardLists(board: BoardInfo): BoardList[] {
  const visible = board.lists.filter((list) => {
    if (list.listType === "backlog" && board.hideBacklogList) return false;
    if (list.listType === "closed" && board.hideClosedList) return false;
    return true;
  });

  return [...visible].sort((a, b) => {
    if (a.listType === "backlog" && b.listType !== "backlog") return -1;
    if (b.listType === "backlog" && a.listType !== "backlog") return 1;
    if (a.listType === "closed" && b.listType !== "closed") return 1;
    if (b.listType === "closed" && a.listType !== "closed") return -1;
    return a.position - b.position;
  });
}

function issueMatchesDynamicList(issue: IssueItem, list: BoardList): boolean {
  switch (list.listType) {
    case "label":
      return Boolean(
        list.labelName && issue.labels.some((l) => l.name === list.labelName)
      );
    case "milestone":
      return (
        list.milestoneId != null && issue.milestone?.id === list.milestoneId
      );
    case "assignee":
      return (
        list.assigneeId != null &&
        issue.assignees.some((a) => a.id === list.assigneeId)
      );
    case "backlog":
    case "closed":
      return false;
  }
}

export function filterCardLabelsForList(
  labels: LabelInfo[],
  list: BoardList
): LabelInfo[] {
  if (list.listType !== "label" || !list.labelName) {
    return labels;
  }
  return labels.filter((l) => l.name !== list.labelName);
}

export function classifyIssuesIntoLists(
  board: BoardInfo,
  issues: IssueItem[]
): ClassifiedBoardColumn[] {
  const orderedLists = getVisibleBoardLists(board);
  const buckets = new Map<string, ClassifiedIssueCard[]>();
  for (const list of orderedLists) {
    buckets.set(list.id, []);
  }

  const backlogList = orderedLists.find((l) => l.listType === "backlog");
  const closedList = orderedLists.find((l) => l.listType === "closed");
  const dynamicLists = orderedLists.filter(
    (l) => l.listType !== "backlog" && l.listType !== "closed"
  );

  for (const issue of issues) {
    if (issue.state === "closed") {
      if (closedList) {
        buckets.get(closedList.id)?.push({
          issue,
          listId: closedList.id,
          remainingLabels: issue.labels,
        });
      }
      continue;
    }

    let matchedAny = false;
    for (const list of dynamicLists) {
      if (issueMatchesDynamicList(issue, list)) {
        matchedAny = true;
        buckets.get(list.id)?.push({
          issue,
          listId: list.id,
          remainingLabels: filterCardLabelsForList(issue.labels, list),
        });
      }
    }

    if (!matchedAny && backlogList) {
      buckets.get(backlogList.id)?.push({
        issue,
        listId: backlogList.id,
        remainingLabels: issue.labels,
      });
    }
  }

  return orderedLists.map((list) => ({
    list,
    cards: buckets.get(list.id) ?? [],
  }));
}

export function findPrimaryListForIssue(
  board: BoardInfo,
  issue: IssueItem
): BoardList | null {
  const orderedLists = getVisibleBoardLists(board);
  if (issue.state === "closed") {
    return orderedLists.find((l) => l.listType === "closed") ?? null;
  }
  for (const list of orderedLists) {
    if (
      list.listType !== "backlog" &&
      list.listType !== "closed" &&
      issueMatchesDynamicList(issue, list)
    ) {
      return list;
    }
  }
  return orderedLists.find((l) => l.listType === "backlog") ?? null;
}

function matchesConfiguredDoneLabels(
  value: string,
  doneLabels?: string[]
): boolean {
  if (!doneLabels || doneLabels.length === 0) return false;
  const target = value.trim().toLowerCase();
  if (!target) return false;
  return doneLabels.some((lbl) => lbl.trim().toLowerCase() === target);
}

export function resolveCompletedListIds(
  board: BoardInfo,
  doneLabels?: string[]
): Set<string> {
  const orderedLists = getVisibleBoardLists(board);
  const completedIds = new Set<string>();
  const configured = (doneLabels ?? []).filter((l) => l.trim().length > 0);

  let thresholdIdx = -1;
  if (configured.length > 0) {
    thresholdIdx = orderedLists.findIndex((list) => {
      if (list.listType === "closed") return false;
      return (
        (list.labelName && matchesConfiguredDoneLabels(list.labelName, configured)) ||
        matchesConfiguredDoneLabels(list.title, configured)
      );
    });
  } else {
    thresholdIdx = orderedLists.findIndex((list) => {
      if (list.listType === "closed") return false;
      return (
        (list.labelName && matchesAnyKeyword(list.labelName, DONE_KEYWORDS)) ||
        matchesAnyKeyword(list.title, DONE_KEYWORDS)
      );
    });
  }

  for (let i = 0; i < orderedLists.length; i += 1) {
    const list = orderedLists[i];
    if (list.listType === "closed" || (thresholdIdx >= 0 && i >= thresholdIdx)) {
      completedIds.add(list.id);
    }
  }

  return completedIds;
}

export function isListCompleted(
  list: BoardList,
  doneLabels?: string[],
  board?: BoardInfo | null
): boolean {
  if (list.listType === "closed") return true;
  if (board) {
    return resolveCompletedListIds(board, doneLabels).has(list.id);
  }
  const configured = (doneLabels ?? []).filter((l) => l.trim().length > 0);
  if (configured.length > 0) {
    if (list.labelName && matchesConfiguredDoneLabels(list.labelName, configured)) {
      return true;
    }
    return matchesConfiguredDoneLabels(list.title, configured);
  }
  if (list.labelName && matchesAnyKeyword(list.labelName, DONE_KEYWORDS)) {
    return true;
  }
  return matchesAnyKeyword(list.title, DONE_KEYWORDS);
}

export function isIssueCompleted(
  issue: IssueItem,
  board?: BoardInfo | null,
  doneLabels?: string[]
): boolean {
  if (issue.state === "closed") return true;
  const configured = (doneLabels ?? []).filter((l) => l.trim().length > 0);
  if (board) {
    const completedIds = resolveCompletedListIds(board, configured);
    const primary = findPrimaryListForIssue(board, issue);
    if (primary && completedIds.has(primary.id)) {
      return true;
    }
    // Also check if any of the issue's labels matches a completed column label (for multi-label issues).
    const orderedLists = getVisibleBoardLists(board);
    for (const list of orderedLists) {
      if (
        completedIds.has(list.id) &&
        list.listType === "label" &&
        list.labelName &&
        issue.labels.some((l) => l.name === list.labelName)
      ) {
        return true;
      }
    }
  }
  if (configured.length > 0) {
    return issue.labels.some((l) =>
      matchesConfiguredDoneLabels(l.name, configured)
    );
  }
  return issue.labels.some((l) => matchesAnyKeyword(l.name, DONE_KEYWORDS));
}

export function isTimeReminderTargetList(list: BoardList): boolean {
  if (list.listType === "closed") return true;
  if (
    list.labelName &&
    matchesAnyKeyword(list.labelName, TIME_REMINDER_KEYWORDS)
  ) {
    return true;
  }
  return matchesAnyKeyword(list.title, TIME_REMINDER_KEYWORDS);
}

export function findInProgressList(board: BoardInfo): BoardList | null {
  const lists = getVisibleBoardLists(board);
  return (
    lists.find(
      (l) =>
        l.listType === "label" &&
        matchesAnyKeyword(l.labelName ?? l.title, [
          "进行中",
          "开发中",
          "doing",
          "in progress",
          "in-progress",
          "wip",
        ])
    ) ?? null
  );
}

export function computeMilestoneProgress(
  board: BoardInfo,
  issues: IssueItem[],
  milestoneId: number | null,
  doneLabels?: string[]
): MilestoneProgressSummary {
  const scoped =
    milestoneId === null
      ? issues
      : issues.filter((issue) => issue.milestone?.id === milestoneId);

  const orderedLists = getVisibleBoardLists(board);
  const counts = new Map<string, number>();
  for (const list of orderedLists) {
    counts.set(list.id, 0);
  }

  const completedIds = resolveCompletedListIds(board, doneLabels);
  let completed = 0;
  for (const issue of scoped) {
    const primaryList = findPrimaryListForIssue(board, issue);
    if (primaryList) {
      counts.set(primaryList.id, (counts.get(primaryList.id) ?? 0) + 1);
      if (issue.state === "closed" || completedIds.has(primaryList.id)) {
        completed += 1;
      }
    } else if (issue.state === "closed") {
      completed += 1;
    }
  }

  const total = scoped.length;
  const percentage = total === 0 ? 0 : Math.round((completed / total) * 100);

  const segments: MilestoneProgressSegment[] = orderedLists
    .map((list) => {
      const count = counts.get(list.id) ?? 0;
      return {
        listId: list.id,
        title: list.title,
        color: list.color || DEFAULT_LIST_COLORS[list.listType],
        count,
        percentage: total === 0 ? 0 : (count / total) * 100,
      };
    })
    .filter((segment) => segment.count > 0);

  return {
    total,
    completed,
    percentage,
    segments,
  };
}

export function isMissingActualTime(issue: IssueItem): boolean {
  if (issue.timeStats.totalTimeSpent > 0) {
    return false;
  }
  if (issue.state === "closed") {
    return true;
  }

  const hasActiveOrDoneLabel = issue.labels.some((l) =>
    matchesAnyKeyword(l.name, ACTIVE_OR_DONE_KEYWORDS)
  );
  if (hasActiveOrDoneLabel) {
    return true;
  }

  const hasPlanningLabel = issue.labels.some((l) =>
    matchesAnyKeyword(l.name, PLANNING_KEYWORDS)
  );
  if (hasPlanningLabel) {
    return false;
  }

  return false;
}

export function isMissingTimeReminderForUser(
  issue: IssueItem,
  userId?: number | null,
  username?: string | null,
  includeBacklog = false
): boolean {
  if (userId == null && !username) {
    return false;
  }
  if (!isIssueAssignedToUser(issue, userId, username)) {
    return false;
  }
  if (issue.timeStats.totalTimeSpent > 0) {
    return false;
  }
  return includeBacklog ? true : isMissingActualTime(issue);
}

export type TimeUnit = "m" | "h" | "d";

export function buildSpentDuration(
  rawInput: string,
  unit: TimeUnit
): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // If the user already included explicit GitLab duration units (e.g. "1h 30m", "45m"), pass through.
  if (/[dhms]/i.test(trimmed)) {
    return trimmed;
  }

  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }

  if (unit === "m") {
    const mins = Math.round(num);
    return mins > 0 ? `${mins}m` : null;
  }

  if (unit === "h") {
    const totalMins = Math.round(num * 60);
    if (totalMins <= 0) return null;
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
    if (hours > 0) return `${hours}h`;
    return `${mins}m`;
  }

  // GitLab workday = 8h
  const totalMins = Math.round(num * 8 * 60);
  if (totalMins <= 0) return null;
  const days = Math.floor(totalMins / 480);
  const remAfterDays = totalMins % 480;
  const hours = Math.floor(remAfterDays / 60);
  const mins = remAfterDays % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (mins > 0) parts.push(`${mins}m`);
  return parts.length > 0 ? parts.join(" ") : null;
}

export function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function computeDefaultWeeklyRange(
  mode: "lookback_days" | "this_week",
  lookbackDays: number,
  now: Date = new Date()
): DateRange {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (mode === "this_week") {
    const dayOfWeek = end.getDay();
    const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const start = new Date(end);
    start.setDate(end.getDate() - daysSinceMonday);
    return {
      startDate: formatLocalDate(start),
      endDate: formatLocalDate(end),
    };
  }

  const safeDays = Math.max(1, Math.floor(lookbackDays || 7));
  const start = new Date(end);
  start.setDate(end.getDate() - (safeDays - 1));
  return {
    startDate: formatLocalDate(start),
    endDate: formatLocalDate(end),
  };
}

export function computeWeeklyPresetRange(
  preset: WeeklyPreset,
  now: Date = new Date()
): DateRange {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (preset) {
    case "last_7_days":
      return computeDefaultWeeklyRange("lookback_days", 7, end);
    case "last_14_days":
      return computeDefaultWeeklyRange("lookback_days", 14, end);
    case "this_week":
      return computeDefaultWeeklyRange("this_week", 7, end);
    case "last_week": {
      const dayOfWeek = end.getDay();
      const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      const lastMonday = new Date(end);
      lastMonday.setDate(end.getDate() - daysSinceMonday - 7);
      const lastSunday = new Date(lastMonday);
      lastSunday.setDate(lastMonday.getDate() + 6);
      return {
        startDate: formatLocalDate(lastMonday),
        endDate: formatLocalDate(lastSunday),
      };
    }
  }
}

export function getContrastingTextColor(
  hexColor: string,
  explicitTextColor?: string | null
): string {
  if (explicitTextColor && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(explicitTextColor)) {
    return explicitTextColor;
  }
  const clean = hexColor.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(clean)) {
    return "#ffffff";
  }
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#0f172a" : "#ffffff";
}

export function formatDurationSeconds(seconds: number): string {
  if (!seconds || seconds <= 0) return "0m";
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h`;
  return `${minutes}m`;
}

export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((now.getTime() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} 天前`;
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function isIssueAssignedToUser(
  issue: IssueItem,
  userId?: number | null,
  username?: string | null
): boolean {
  if (userId == null && !username) return true;
  return issue.assignees.some(
    (a) =>
      (userId != null && a.id === userId) ||
      (Boolean(username) && a.username === username)
  );
}

export interface QuickSearchHit {
  kind: "issue" | "mr";
  projectId: string;
  projectName: string;
  iid: number;
  title: string;
  state: string;
  statusLabel?: string | null;
  statusColor?: string | null;
  todoId?: number | null;
  score: number;
}

export interface QuickSearchOptions {
  unassignedOnly?: boolean;
}

export function searchIssuesAndMrs(
  rawQuery: string,
  projects: ProjectConfig[],
  snapshots: Record<string, ProjectSnapshot>,
  activeProjectId: string | null = null,
  filterProjectId: string | null = null,
  options?: QuickSearchOptions
): QuickSearchHit[] {
  const trimmed = rawQuery.trim();
  const lowered = trimmed.toLowerCase();
  const unassignedOnly = Boolean(options?.unassignedOnly);
  const forceIssue = trimmed.startsWith("#") || unassignedOnly;
  const forceMr = !unassignedOnly && trimmed.startsWith("!");
  const bare = trimmed.replace(/^[#!]+/, "").trim();
  const bareLower = bare.toLowerCase();
  const isDigits = /^\d+$/.test(bare);
  const isUnassignedKeyword =
    bareLower === "未指派" || bareLower === "unassigned" || bareLower === "无指派";

  const hits: QuickSearchHit[] = [];

  for (const proj of projects) {
    if (!proj.enabled) continue;
    if (filterProjectId && proj.id !== filterProjectId) continue;
    const snap = snapshots[proj.id];
    if (!snap) continue;
    const board =
      snap.boards.find((b) => b.id === snap.activeBoardId) ??
      snap.boards[0] ??
      null;
    const activeBonus = proj.id === activeProjectId ? 15 : 0;

    if (!forceMr) {
      for (const issue of snap.issues) {
        if (unassignedOnly && (issue.assignees.length > 0 || issue.state !== "opened")) {
          continue;
        }
        const iidStr = String(issue.iid);
        let score = 0;
        if (!trimmed) {
          score = issue.state === "opened" ? 20 : 5;
        } else if (
          isUnassignedKeyword &&
          issue.assignees.length === 0 &&
          issue.state === "opened"
        ) {
          score = 65;
        } else if (isDigits && iidStr === bare) {
          score = forceIssue ? 130 : 120;
        } else if (isDigits && iidStr.startsWith(bare)) {
          score = 80;
        } else if (isDigits && iidStr.includes(bare)) {
          score = 55;
        } else if (
          issue.title.toLowerCase().includes(bareLower) ||
          issue.labels.some((l) => l.name.toLowerCase().includes(bareLower)) ||
          `#${iidStr}`.includes(lowered)
        ) {
          score = 45;
        }
        if (score <= 0) continue;

        const list = board ? findPrimaryListForIssue(board, issue) : null;
        hits.push({
          kind: "issue",
          projectId: proj.id,
          projectName: proj.name,
          iid: issue.iid,
          title: issue.title,
          state: issue.state,
          statusLabel: list?.title ?? (issue.state === "closed" ? "Closed" : "Open"),
          statusColor: list?.color ?? (issue.state === "closed" ? "#15803d" : "#64748b"),
          todoId: issue.todoId,
          score: score + activeBonus,
        });
      }
    }

    if (!forceIssue) {
      for (const mr of snap.mergeRequests) {
        const iidStr = String(mr.iid);
        let score = 0;
        if (!trimmed) {
          score = mr.state === "opened" ? 12 : 2;
        } else if (isDigits && iidStr === bare) {
          score = forceMr ? 130 : 105;
        } else if (isDigits && iidStr.startsWith(bare)) {
          score = 72;
        } else if (
          mr.title.toLowerCase().includes(bareLower) ||
          mr.sourceBranch.toLowerCase().includes(bareLower) ||
          `!${iidStr}`.includes(lowered)
        ) {
          score = 40;
        }
        if (score <= 0) continue;

        hits.push({
          kind: "mr",
          projectId: proj.id,
          projectName: proj.name,
          iid: mr.iid,
          title: mr.title,
          state: mr.state,
          statusLabel: mr.state === "opened" ? "MR" : mr.state,
          statusColor: "#4f46e5",
          todoId: mr.todoId,
          score: score + activeBonus,
        });
      }
    }
  }

  return hits
    .sort((a, b) => b.score - a.score || b.iid - a.iid)
    .slice(0, 30);
}

export function filterTodosByProject(
  todos: TodoItem[],
  activeProject: ProjectConfig | null
): TodoItem[] {
  if (!activeProject) return todos;
  return todos.filter(
    (todo) =>
      todo.projectId === activeProject.id ||
      (todo.accountId === activeProject.accountId &&
        todo.remoteProjectId === activeProject.remoteProjectId)
  );
}

export function isMrRelevantToUser(
  mr: MergeRequestItem,
  userId?: number | null,
  username?: string | null
): boolean {
  if (userId == null && !username) return true;
  const matches = (u?: { id: number; username: string } | null) =>
    Boolean(
      u &&
        ((userId != null && u.id === userId) ||
          (Boolean(username) && u.username === username))
    );
  return (
    matches(mr.author) ||
    mr.assignees.some(matches) ||
    mr.reviewers.some(matches)
  );
}

export function shouldIncludeOverviewIssue(
  issue: IssueItem,
  project: ProjectConfig,
  scope: "mine" | "all",
  userId?: number | null,
  username?: string | null
): boolean {
  if (scope === "mine" || project.role !== "manager") {
    return isIssueAssignedToUser(issue, userId, username);
  }
  return true;
}

export function shouldIncludeOverviewMr(
  mr: MergeRequestItem,
  project: ProjectConfig,
  scope: "mine" | "all",
  userId?: number | null,
  username?: string | null
): boolean {
  if (scope === "mine" || project.role !== "manager") {
    return isMrRelevantToUser(mr, userId, username);
  }
  return true;
}

export const DEFAULT_MR_REVIEW_STAGE_LABELS: Readonly<MrReviewStageLabels> = {
  pending: ["ai-review::needed"],
  running: ["ai-review-running", "ai-review-retrying", "ai-review-paused"],
  changesRequested: ["ai-review::changes-requested"],
  needsHuman: ["ai-review::needs-human"],
  readyForHuman: ["ai-review::ready-for-human"],
};

function cleanStageLabelList(list?: string[] | null): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function getAllStageConfiguredLabels(
  stageLabels?: MrReviewStageLabels | null
): string[] {
  if (!stageLabels) return [];
  return cleanStageLabelList([
    ...(stageLabels.pending ?? []),
    ...(stageLabels.running ?? []),
    ...(stageLabels.changesRequested ?? []),
    ...(stageLabels.needsHuman ?? []),
    ...(stageLabels.readyForHuman ?? []),
  ]);
}

export function hasCustomReviewStageLabels(
  project?: ProjectConfig | null
): boolean {
  return getAllStageConfiguredLabels(project?.reviewStageLabels).length > 0;
}

export function getEffectiveMrReviewLabels(
  mr: MergeRequestItem,
  project?: ProjectConfig | null
): LabelInfo[] {
  const stageSet = new Set(
    getAllStageConfiguredLabels(project?.reviewStageLabels).map((s) =>
      s.toLowerCase()
    )
  );
  const configuredSet = new Set(
    (project?.reviewLabels ?? []).map((s) => s.trim().toLowerCase())
  );
  const prefix = project?.reviewLabelPrefix?.trim().toLowerCase() ?? "";

  if (stageSet.size > 0 || configuredSet.size > 0 || prefix.length > 0) {
    const matched = mr.labels.filter((l) => {
      const lower = l.name.trim().toLowerCase();
      return (
        stageSet.has(lower) ||
        configuredSet.has(lower) ||
        (prefix.length > 0 && lower.startsWith(prefix))
      );
    });
    if (matched.length > 0) return matched;
  }

  return mr.reviewLabels;
}

export type MrReviewColumnKey =
  | "pending"
  | "running"
  | "changes_requested"
  | "needs_human"
  | "ready_for_human";

export interface MrReviewBoardColumnMeta {
  key: MrReviewColumnKey;
  stageField: keyof MrReviewStageLabels;
  title: string;
  color: string;
  hint: string;
}

export const MR_REVIEW_BOARD_COLUMNS: ReadonlyArray<MrReviewBoardColumnMeta> = [
  {
    key: "pending",
    stageField: "pending",
    title: "待审核",
    color: "#1F75CB",
    hint: "触发入队 / 待审核",
  },
  {
    key: "running",
    stageField: "running",
    title: "审核中",
    color: "#6366F1",
    hint: "进行中 / 重试 / 暂停",
  },
  {
    key: "changes_requested",
    stageField: "changesRequested",
    title: "需修改",
    color: "#D73A4A",
    hint: "存在阻断问题需修改",
  },
  {
    key: "needs_human",
    stageField: "needsHuman",
    title: "待人工确认",
    color: "#FBCA04",
    hint: "需人工核实或决策",
  },
  {
    key: "ready_for_human",
    stageField: "readyForHuman",
    title: "可合并",
    color: "#0E8A16",
    hint: "审核通过可人工合并",
  },
];

export function resolveProjectReviewTriggerLabel(
  project?: ProjectConfig | null
): string {
  if (project) {
    const customPending = cleanStageLabelList(
      project.reviewStageLabels?.pending
    );
    if (customPending.length > 0) return customPending[0];
    const needed = project.reviewLabels.find((l) =>
      l.trim().toLowerCase().includes("needed")
    );
    if (needed?.trim()) return needed.trim();
    const first = project.reviewLabels.find((l) => l.trim().length > 0);
    if (first?.trim()) return first.trim();
    const prefix = project.reviewLabelPrefix.trim().replace(/::+$/, "");
    if (prefix) return `${prefix}::needed`;
  }
  return "ai-review::needed";
}

function matchesAnyConfiguredLabel(
  mrLabelLowers: Set<string>,
  configured?: string[] | null
): boolean {
  const list = cleanStageLabelList(configured);
  return list.some((name) => mrLabelLowers.has(name.toLowerCase()));
}

export function isMrQueuedForReview(
  mr: MergeRequestItem,
  project?: ProjectConfig | null
): boolean {
  const allNames = new Set(mr.labels.map((l) => l.name.trim().toLowerCase()));
  const customPending = cleanStageLabelList(
    project?.reviewStageLabels?.pending
  );
  if (customPending.length > 0) {
    return customPending.some((name) => allNames.has(name.toLowerCase()));
  }
  const triggerLower = resolveProjectReviewTriggerLabel(project).toLowerCase();
  return (
    allNames.has(triggerLower) ||
    Array.from(allNames).some((n) => n.includes("needed"))
  );
}

export function classifyMrReviewStage(
  mr: MergeRequestItem,
  project?: ProjectConfig | null
): MrReviewColumnKey {
  const allNames = new Set(mr.labels.map((l) => l.name.trim().toLowerCase()));
  const stages = project?.reviewStageLabels;

  // 1. User-configured stage mapping always takes precedence.
  if (stages) {
    if (matchesAnyConfiguredLabel(allNames, stages.running)) return "running";
    if (matchesAnyConfiguredLabel(allNames, stages.pending)) return "pending";
    if (matchesAnyConfiguredLabel(allNames, stages.changesRequested)) {
      return "changes_requested";
    }
    if (matchesAnyConfiguredLabel(allNames, stages.needsHuman)) {
      return "needs_human";
    }
    if (matchesAnyConfiguredLabel(allNames, stages.readyForHuman)) {
      return "ready_for_human";
    }
  }

  // 2. Fallback to standard keyword inference for unconfigured stages.
  const reviewLabels = getEffectiveMrReviewLabels(mr, project);
  const names = reviewLabels.map((l) => l.name.toLowerCase());
  const triggerLower = resolveProjectReviewTriggerLabel(project).toLowerCase();

  if (
    names.some(
      (n) =>
        n === "ai-review-running" ||
        n === "ai-review-retrying" ||
        n === "ai-review-paused" ||
        n.endsWith("-running") ||
        n.endsWith("-retrying") ||
        n.endsWith("-paused")
    )
  ) {
    return "running";
  }
  if (names.some((n) => n === triggerLower || n.includes("needed"))) {
    return "pending";
  }
  if (names.some((n) => n.includes("changes-requested"))) {
    return "changes_requested";
  }
  if (names.some((n) => n.includes("needs-human"))) {
    return "needs_human";
  }
  if (names.some((n) => n.includes("ready-for-human"))) {
    return "ready_for_human";
  }
  return "pending";
}

export interface MrReviewStageSummary {
  key: MrReviewColumnKey;
  title: string;
  color: string;
  /** Whether the MR explicitly matched a review label (vs untriggered fallback into pending). */
  hasReviewLabel: boolean;
  queued: boolean;
}

export function getMrReviewStageMeta(
  mr: MergeRequestItem,
  project?: ProjectConfig | null
): MrReviewStageSummary {
  const key = classifyMrReviewStage(mr, project);
  const meta =
    MR_REVIEW_BOARD_COLUMNS.find((c) => c.key === key) ??
    MR_REVIEW_BOARD_COLUMNS[0];
  const queued = key === "pending" && isMrQueuedForReview(mr, project);
  const hasReviewLabel = key !== "pending" || queued;
  return {
    key,
    title: hasReviewLabel ? meta.title : "未触发审核",
    color: hasReviewLabel ? meta.color : "#94a3b8",
    hasReviewLabel,
    queued,
  };
}

export interface MrReviewActionState {
  kind: "request" | "rerun" | "queued" | "running";
  label: string;
  disabled: boolean;
}

export function getMrReviewActionState(
  mr: MergeRequestItem,
  project?: ProjectConfig | null
): MrReviewActionState {
  const allNames = new Set(mr.labels.map((l) => l.name.trim().toLowerCase()));
  const names = Array.from(allNames);
  const stage = classifyMrReviewStage(mr, project);

  const isPaused = names.some(
    (n) => n === "ai-review-paused" || n.endsWith("-paused") || n.includes("暂停")
  );
  if (stage === "running") {
    if (isPaused) {
      return { kind: "rerun", label: "重新审核", disabled: false };
    }
    return { kind: "running", label: "审核中", disabled: true };
  }
  if (stage === "pending") {
    if (isMrQueuedForReview(mr, project)) {
      return { kind: "queued", label: "已入队", disabled: true };
    }
    return { kind: "request", label: "请求 AI 审核", disabled: false };
  }
  return { kind: "rerun", label: "重新审核", disabled: false };
}

export type BoardSortMode = "board" | "iid_desc" | "iid_asc" | "updated_desc";

export function sortBoardIssues(
  issues: IssueItem[],
  sortMode: BoardSortMode
): IssueItem[] {
  if (sortMode === "board") {
    return issues;
  }
  const copy = [...issues];
  if (sortMode === "iid_desc") {
    return copy.sort((a, b) => b.iid - a.iid);
  }
  if (sortMode === "iid_asc") {
    return copy.sort((a, b) => a.iid - b.iid);
  }
  return copy.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function reorderIssuesList(
  issues: IssueItem[],
  issueIid: number,
  moveAfterId: number | null,
  moveBeforeId: number | null
): IssueItem[] {
  const fromIdx = issues.findIndex((i) => i.iid === issueIid);
  if (fromIdx < 0) return issues;
  const next = [...issues];
  const [moved] = next.splice(fromIdx, 1);

  if (moveAfterId != null) {
    const afterIdx = next.findIndex((i) => i.id === moveAfterId);
    if (afterIdx >= 0) {
      next.splice(afterIdx + 1, 0, moved);
      return next;
    }
  }
  if (moveBeforeId != null) {
    const beforeIdx = next.findIndex((i) => i.id === moveBeforeId);
    if (beforeIdx >= 0) {
      next.splice(beforeIdx, 0, moved);
      return next;
    }
  }
  next.push(moved);
  return next;
}

export function applyOptimisticMove(
  issue: IssueItem,
  board: BoardInfo,
  fromListId: string,
  toListId: string
): IssueItem {
  const fromList = board.lists.find((l) => l.id === fromListId);
  const toList = board.lists.find((l) => l.id === toListId);
  if (!toList) return issue;

  const boardLabelNames = new Set(
    board.lists
      .filter((l) => l.listType === "label" && l.labelName)
      .map((l) => l.labelName as string)
  );

  let nextState = issue.state;
  let nextLabels = [...issue.labels];
  let nextMilestone = issue.milestone ?? null;
  let nextAssignees = [...issue.assignees];

  if (toList.listType === "closed") {
    nextState = "closed";
  } else {
    if (fromList?.listType === "closed" || issue.state === "closed") {
      nextState = "opened";
    }
    if (toList.listType === "backlog") {
      nextLabels = nextLabels.filter((l) => !boardLabelNames.has(l.name));
    } else if (toList.listType === "label" && toList.labelName) {
      if (fromList?.listType === "label" && fromList.labelName) {
        nextLabels = nextLabels.filter((l) => l.name !== fromList.labelName);
      }
      const scopedPrefix = toList.labelName.includes("::")
        ? toList.labelName.slice(0, toList.labelName.indexOf("::") + 2)
        : null;
      if (scopedPrefix) {
        nextLabels = nextLabels.filter((l) => !l.name.startsWith(scopedPrefix));
      }
      if (!nextLabels.some((l) => l.name === toList.labelName)) {
        nextLabels.push({
          name: toList.labelName,
          color: toList.color || "#3b82f6",
          textColor: null,
        });
      }
    } else if (toList.listType === "milestone" && toList.milestoneId != null) {
      nextMilestone = {
        id: toList.milestoneId,
        iid: toList.milestoneId,
        title: toList.title,
        state: "active",
      };
    } else if (toList.listType === "assignee" && toList.assigneeId != null) {
      if (fromList?.listType === "assignee" && fromList.assigneeId != null) {
        nextAssignees = nextAssignees.filter(
          (a) => a.id !== fromList.assigneeId
        );
      }
      if (!nextAssignees.some((a) => a.id === toList.assigneeId)) {
        nextAssignees.push({
          id: toList.assigneeId,
          name: toList.title,
          username: toList.title,
        });
      }
    }
  }

  return {
    ...issue,
    state: nextState,
    labels: nextLabels,
    milestone: nextMilestone,
    assignees: nextAssignees,
    updatedAt: new Date().toISOString(),
  };
}
