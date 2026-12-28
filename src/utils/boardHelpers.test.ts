import { describe, expect, it } from "vitest";
import type { BoardInfo, IssueItem, LabelInfo } from "../types/collie";
import {
  applyOptimisticMove,
  buildSpentDuration,
  classifyIssuesIntoLists,
  classifyMrReviewStage,
  computeDefaultWeeklyRange,
  computeMilestoneProgress,
  computeWeeklyPresetRange,
  filterTodosByProject,
  getDefaultWeeklyStatusKeys,
  getEffectiveMrReviewLabels,
  getMrReviewActionState,
  getMrReviewStageMeta,
  getProjectWeeklyStatusOptions,
  isIssueCompleted,
  isMissingActualTime,
  isMissingTimeReminderForUser,
  isTimeReminderTargetList,
  reorderIssuesList,
  resolveProjectReviewTriggerLabel,
  searchIssuesAndMrs,
  shouldIncludeOverviewIssue,
  shouldIncludeOverviewMr,
  sortBoardIssues,
  WEEKLY_CLOSED_STATUS_KEY,
} from "./boardHelpers";

function makeIssue(overrides: Partial<IssueItem> = {}): IssueItem {
  return {
    id: 1001,
    iid: 42,
    projectId: "proj-1",
    remoteProjectId: 10,
    projectName: "智慧碳能调度平台",
    title: "测试任务",
    description: "",
    state: "opened",
    labels: [],
    assignees: [],
    author: null,
    milestone: null,
    timeStats: {
      timeEstimate: 0,
      totalTimeSpent: 0,
      humanTimeEstimate: null,
      humanTotalTimeSpent: null,
    },
    userNotesCount: 0,
    mergeRequestsCount: 0,
    webUrl: "http://10.52.3.188/group/proj/-/issues/42",
    createdAt: "2026-12-20T09:00:00Z",
    updatedAt: "2026-12-26T10:00:00Z",
    closedAt: null,
    hasMentionForMe: false,
    todoId: null,
    ...overrides,
  };
}

describe("classifyIssuesIntoLists", () => {
  const fullBoard: BoardInfo = {
    id: 1,
    name: "综合原样看板",
    hideBacklogList: false,
    hideClosedList: false,
    lists: [
      { id: "closed", listType: "closed", position: 99, title: "Closed", color: "#10b981" },
      { id: "list-doing", listType: "label", position: 1, title: "进行中", color: "#3b82f6", labelName: "进行中" },
      { id: "backlog", listType: "backlog", position: -1, title: "Open", color: "#94a3b8" },
      { id: "list-ms", listType: "milestone", position: 2, title: "v1.4 迭代", color: "#0ea5e9", milestoneId: 77 },
      { id: "list-assignee", listType: "assignee", position: 3, title: "吴浩", color: "#6366f1", assigneeId: 7 },
    ],
  };

  it("classifies issues across all 5 list types in column order and strips only the column label", () => {
    const bugLabel: LabelInfo = { name: "bug", color: "#dc2626", textColor: "#ffffff" };
    const doingLabel: LabelInfo = { name: "进行中", color: "#3b82f6", textColor: "#ffffff" };
    const p1Label: LabelInfo = { name: "P1", color: "#f59e0b", textColor: "#0f172a" };

    const issues: IssueItem[] = [
      makeIssue({ iid: 1, labels: [bugLabel] }), // unmatched -> backlog
      makeIssue({ iid: 2, labels: [doingLabel, bugLabel, p1Label] }), // label list
      makeIssue({
        iid: 3,
        milestone: { id: 77, iid: 4, title: "v1.4 迭代", state: "active" },
        labels: [p1Label],
      }), // milestone list
      makeIssue({
        iid: 4,
        assignees: [{ id: 7, name: "吴浩", username: "wuhao" }],
        labels: [bugLabel],
      }), // assignee list
      makeIssue({ iid: 5, state: "closed", labels: [doingLabel, bugLabel] }), // closed list only
    ];

    const columns = classifyIssuesIntoLists(fullBoard, issues);
    expect(columns.map((c) => c.list.id)).toEqual([
      "backlog",
      "list-doing",
      "list-ms",
      "list-assignee",
      "closed",
    ]);

    expect(columns[0].cards.map((c) => c.issue.iid)).toEqual([1]);
    expect(columns[1].cards.map((c) => c.issue.iid)).toEqual([2]);
    // Column's own label ("进行中") is stripped while bug and P1 preserve exact original colors
    expect(columns[1].cards[0].remainingLabels).toEqual([bugLabel, p1Label]);
    expect(columns[2].cards.map((c) => c.issue.iid)).toEqual([3]);
    expect(columns[2].cards[0].remainingLabels).toEqual([p1Label]);
    expect(columns[3].cards.map((c) => c.issue.iid)).toEqual([4]);
    expect(columns[4].cards.map((c) => c.issue.iid)).toEqual([5]);
    // Closed issues keep all original labels intact
    expect(columns[4].cards[0].remainingLabels).toEqual([doingLabel, bugLabel]);
  });

  it("respects hideBacklogList and hideClosedList", () => {
    const hiddenBoard: BoardInfo = {
      ...fullBoard,
      hideBacklogList: true,
      hideClosedList: true,
    };
    const columns = classifyIssuesIntoLists(hiddenBoard, [
      makeIssue({ iid: 1 }),
      makeIssue({ iid: 2, state: "closed" }),
    ]);
    expect(columns.map((c) => c.list.listType)).toEqual([
      "label",
      "milestone",
      "assignee",
    ]);
  });
});

describe("computeMilestoneProgress", () => {
  const board: BoardInfo = {
    id: 2,
    name: "研发看板",
    hideBacklogList: false,
    hideClosedList: false,
    lists: [
      { id: "backlog", listType: "backlog", position: -1, title: "待排期", color: "#94a3b8" },
      { id: "doing", listType: "label", position: 0, title: "进行中", color: "#3b82f6", labelName: "进行中" },
      { id: "review", listType: "label", position: 1, title: "验收中", color: "#f59e0b", labelName: "验收中" },
      { id: "done", listType: "label", position: 2, title: "已完成", color: "#10b981", labelName: "已完成" },
      { id: "closed", listType: "closed", position: 99, title: "Closed", color: "#059669" },
    ],
  };

  it("calculates milestone completion rate and colored column segments", () => {
    const ms1 = { id: 10, iid: 1, title: "v1.4", state: "active" };
    const ms2 = { id: 20, iid: 2, title: "v1.5", state: "active" };
    const issues = [
      makeIssue({ iid: 1, milestone: ms1, labels: [{ name: "进行中", color: "#3b82f6" }] }),
      makeIssue({ iid: 2, milestone: ms1, labels: [{ name: "验收中", color: "#f59e0b" }] }),
      makeIssue({ iid: 3, milestone: ms1, labels: [{ name: "已完成", color: "#10b981" }] }),
      makeIssue({ iid: 4, milestone: ms1, state: "closed" }),
      makeIssue({ iid: 5, milestone: ms2, labels: [{ name: "进行中", color: "#3b82f6" }] }),
    ];

    const summary = computeMilestoneProgress(board, issues, 10);
    expect(summary.total).toBe(4);
    expect(summary.completed).toBe(2);
    expect(summary.percentage).toBe(50);
    expect(summary.segments.map((s) => [s.listId, s.count, s.color])).toEqual([
      ["doing", 1, "#3b82f6"],
      ["review", 1, "#f59e0b"],
      ["done", 1, "#10b981"],
      ["closed", 1, "#059669"],
    ]);
  });

  it("handles empty milestone cleanly without NaN", () => {
    const summary = computeMilestoneProgress(board, [], 999);
    expect(summary).toEqual({
      total: 0,
      completed: 0,
      percentage: 0,
      segments: [],
    });
  });

  it("treats the selected done label and all subsequent board columns as completed", () => {
    const ms1 = { id: 10, iid: 1, title: "v1.4", state: "active" };
    const issues = [
      makeIssue({ iid: 1, milestone: ms1, labels: [{ name: "进行中", color: "#3b82f6" }] }),
      makeIssue({ iid: 2, milestone: ms1, labels: [{ name: "验收中", color: "#f59e0b" }] }),
      makeIssue({ iid: 3, milestone: ms1, labels: [{ name: "已完成", color: "#10b981" }] }),
      makeIssue({ iid: 4, milestone: ms1, state: "closed" }),
    ];

    // Selecting ONLY "验收中" as threshold marks 验收中 + 已完成 + Closed as completed (3/4 = 75%).
    const summary = computeMilestoneProgress(board, issues, 10, ["验收中"]);
    expect(summary.completed).toBe(3);
    expect(summary.percentage).toBe(75);

    expect(isIssueCompleted(issues[0], board, ["验收中"])).toBe(false);
    expect(isIssueCompleted(issues[1], board, ["验收中"])).toBe(true);
    expect(isIssueCompleted(issues[2], board, ["验收中"])).toBe(true);
    expect(isIssueCompleted(issues[3], board, ["验收中"])).toBe(true);
  });
});

describe("isMissingActualTime & reminder target detection", () => {
  it("flags active, review, done, and closed issues with zero spent time", () => {
    expect(isMissingActualTime(makeIssue({ state: "closed" }))).toBe(true);
    expect(
      isMissingActualTime(
        makeIssue({ labels: [{ name: "进行中", color: "#3b82f6" }] })
      )
    ).toBe(true);
    expect(
      isMissingActualTime(
        makeIssue({ labels: [{ name: "status::review", color: "#f59e0b" }] })
      )
    ).toBe(true);
  });

  it("does not flag issues with logged time or untouched backlog/planning issues", () => {
    expect(
      isMissingActualTime(
        makeIssue({
          state: "closed",
          timeStats: { timeEstimate: 0, totalTimeSpent: 3600 },
        })
      )
    ).toBe(false);
    expect(
      isMissingActualTime(
        makeIssue({ labels: [{ name: "排期中", color: "#94a3b8" }] })
      )
    ).toBe(false);
    expect(isMissingActualTime(makeIssue({ labels: [] }))).toBe(false);
  });

  it("only includes issues assigned to the current user in missing-time reminders", () => {
    const me = { id: 99, username: "wuhao", name: "吴豪" };
    const other = { id: 100, username: "alice", name: "Alice" };
    const myActive = makeIssue({
      labels: [{ name: "进行中", color: "#3b82f6" }],
      assignees: [me],
    });
    const otherActive = makeIssue({
      labels: [{ name: "进行中", color: "#3b82f6" }],
      assignees: [other],
    });
    const unassignedActive = makeIssue({
      labels: [{ name: "进行中", color: "#3b82f6" }],
      assignees: [],
    });
    const myBacklog = makeIssue({
      labels: [],
      assignees: [me],
    });

    // Individual issue cards still flag any missing-time issue regardless of assignee
    expect(isMissingActualTime(otherActive)).toBe(true);
    expect(isMissingActualTime(unassignedActive)).toBe(true);

    // Top-bar / modal reminders only include issues assigned to the current user
    expect(isMissingTimeReminderForUser(myActive, 99, "wuhao")).toBe(true);
    expect(isMissingTimeReminderForUser(otherActive, 99, "wuhao")).toBe(false);
    expect(isMissingTimeReminderForUser(unassignedActive, 99, "wuhao")).toBe(
      false
    );
    expect(isMissingTimeReminderForUser(myActive, null, null)).toBe(false);

    // includeBacklog only expands to my own unstarted issues, never others'
    expect(isMissingTimeReminderForUser(myBacklog, 99, "wuhao", false)).toBe(
      false
    );
    expect(isMissingTimeReminderForUser(myBacklog, 99, "wuhao", true)).toBe(
      true
    );
    expect(isMissingTimeReminderForUser(otherActive, 99, "wuhao", true)).toBe(
      false
    );
  });

  it("formats numeric spent time input with selected unit into GitLab durations", () => {
    expect(buildSpentDuration("30", "m")).toBe("30m");
    expect(buildSpentDuration("2", "h")).toBe("2h");
    expect(buildSpentDuration("1.5", "h")).toBe("1h 30m");
    expect(buildSpentDuration("0.5", "h")).toBe("30m");
    expect(buildSpentDuration("1", "d")).toBe("1d");
    expect(buildSpentDuration("0.5", "d")).toBe("4h");
    expect(buildSpentDuration("1.5", "d")).toBe("1d 4h");
    expect(buildSpentDuration("1h 20m", "h")).toBe("1h 20m");
    expect(buildSpentDuration("", "h")).toBeNull();
    expect(buildSpentDuration("0", "h")).toBeNull();
    expect(buildSpentDuration("-2", "h")).toBeNull();
    expect(buildSpentDuration("abc", "h")).toBeNull();
  });

  it("derives per-project weekly workflow status options and smart defaults", () => {
    const project = {
      id: "proj-1",
      accountId: "acc-1",
      remoteProjectId: 146,
      name: "BidMind",
      pathWithNamespace: "g/bidmind",
      webUrl: "http://example/g/bidmind",
      role: "manager" as const,
      reviewLabelPrefix: "review::",
      reviewLabels: [],
      doneLabels: ["rc-ready"],
      enabled: true,
    };
    const snapshot = {
      projectId: "proj-1",
      syncedAt: "2026-12-28T00:00:00Z",
      offline: false,
      activeBoardId: 1,
      boards: [
        {
          id: 1,
          name: "Dev",
          hideBacklogList: false,
          hideClosedList: false,
          lists: [
            { id: "b", listType: "backlog" as const, position: 0, title: "Open" },
            { id: "p", listType: "label" as const, position: 1, title: "排期中", labelName: "排期中", color: "#94a3b8" },
            { id: "d", listType: "label" as const, position: 2, title: "Doing", labelName: "Doing", color: "#3b82f6" },
            { id: "r", listType: "label" as const, position: 3, title: "rc-ready", labelName: "rc-ready", color: "#f59e0b" },
            { id: "a", listType: "label" as const, position: 4, title: "已验收", labelName: "已验收", color: "#22c55e" },
            { id: "c", listType: "closed" as const, position: 99, title: "Closed" },
          ],
        },
      ],
      issues: [],
      mergeRequests: [],
      milestones: [],
      members: [],
      labels: [],
    };

    const opts = getProjectWeeklyStatusOptions(project, snapshot);
    expect(opts.map((o) => o.key)).toEqual([
      "排期中",
      "Doing",
      "rc-ready",
      "已验收",
      WEEKLY_CLOSED_STATUS_KEY,
    ]);
    expect(getDefaultWeeklyStatusKeys(opts, "active_and_done")).toEqual([
      "Doing",
      "rc-ready",
      "已验收",
      WEEKLY_CLOSED_STATUS_KEY,
    ]);
    expect(getDefaultWeeklyStatusKeys(opts, "done_only")).toEqual([
      "rc-ready",
      "已验收",
      WEEKLY_CLOSED_STATUS_KEY,
    ]);
  });

  it("recognizes review/done/closed columns for missing-time drag reminder", () => {
    expect(
      isTimeReminderTargetList({
        id: "r",
        listType: "label",
        position: 2,
        title: "验收中",
        labelName: "验收中",
      })
    ).toBe(true);
    expect(
      isTimeReminderTargetList({
        id: "c",
        listType: "closed",
        position: 99,
        title: "Closed",
      })
    ).toBe(true);
    expect(
      isTimeReminderTargetList({
        id: "d",
        listType: "label",
        position: 1,
        title: "进行中",
        labelName: "进行中",
      })
    ).toBe(false);
  });
});

describe("computeDefaultWeeklyRange", () => {
  it("computes lookback_days inclusive range from today", () => {
    const sunday = new Date(2026, 11, 27); // 2026-12-27 (Sunday)
    expect(computeDefaultWeeklyRange("lookback_days", 7, sunday)).toEqual({
      startDate: "2026-12-21",
      endDate: "2026-12-27",
    });
  });

  it("computes this_week starting from Monday (including Sunday edge case)", () => {
    const sunday = new Date(2026, 11, 27);
    expect(computeDefaultWeeklyRange("this_week", 7, sunday)).toEqual({
      startDate: "2026-12-21",
      endDate: "2026-12-27",
    });
    const wednesday = new Date(2026, 11, 23);
    expect(computeDefaultWeeklyRange("this_week", 7, wednesday)).toEqual({
      startDate: "2026-12-21",
      endDate: "2026-12-23",
    });
  });

  it("computes last_week preset cleanly", () => {
    const sunday = new Date(2026, 11, 27);
    expect(computeWeeklyPresetRange("last_week", sunday)).toEqual({
      startDate: "2026-12-14",
      endDate: "2026-12-20",
    });
  });
});

describe("applyOptimisticMove", () => {
  it("swaps column label while preserving non-column labels and reopens closed issues", () => {
    const board: BoardInfo = {
      id: 1,
      name: "看板",
      hideBacklogList: false,
      hideClosedList: false,
      lists: [
        { id: "doing", listType: "label", position: 1, title: "进行中", color: "#3b82f6", labelName: "进行中" },
        { id: "review", listType: "label", position: 2, title: "验收中", color: "#f59e0b", labelName: "验收中" },
        { id: "closed", listType: "closed", position: 99, title: "Closed", color: "#10b981" },
      ],
    };
    const issue = makeIssue({
      state: "closed",
      labels: [{ name: "bug", color: "#dc2626" }],
    });
    const moved = applyOptimisticMove(issue, board, "closed", "doing");
    expect(moved.state).toBe("opened");
    expect(moved.labels.map((l) => l.name)).toEqual(["bug", "进行中"]);

    const movedToReview = applyOptimisticMove(moved, board, "doing", "review");
    expect(movedToReview.labels.map((l) => l.name)).toEqual(["bug", "验收中"]);
  });
});

describe("filterTodosByProject", () => {
  it("returns all todos in overview and restricts todos to the active project", () => {
    const todos = [
      {
        id: 1,
        accountId: "demo-gitlab",
        projectId: "demo-bidmind",
        remoteProjectId: 2048,
        projectName: "bidmind",
        targetType: "Issue" as const,
        targetIid: 142,
        targetTitle: "bidmind issue",
        actionName: "mentioned",
        body: "@ahao",
        targetUrl: "http://10.52.3.188/ai/bidmind/-/issues/142",
        createdAt: "2026-12-27T08:00:00Z",
      },
      {
        id: 2,
        accountId: "demo-gitlab",
        projectId: "demo-review-agent",
        remoteProjectId: 3096,
        projectName: "review-agent",
        targetType: "MergeRequest" as const,
        targetIid: 18,
        targetTitle: "review-agent mr",
        actionName: "mentioned",
        body: "@ahao",
        targetUrl: "http://10.52.3.188/ai/review-agent/-/merge_requests/18",
        createdAt: "2026-12-27T08:05:00Z",
      },
    ];

    expect(filterTodosByProject(todos, null)).toHaveLength(2);
    const bidmindOnly = filterTodosByProject(todos, {
      id: "demo-bidmind",
      accountId: "demo-gitlab",
      remoteProjectId: 2048,
      name: "bidmind",
      pathWithNamespace: "ai/bidmind",
      webUrl: "http://10.52.3.188/ai/bidmind",
      role: "manager",
      reviewLabelPrefix: "review::",
      reviewLabels: [],
      enabled: true,
    });
    expect(bidmindOnly.map((t) => t.id)).toEqual([1]);
  });
});

describe("searchIssuesAndMrs", () => {
  it("prioritizes exact #issue number matches and supports MR and keyword lookup", () => {
    const projects = [
      {
        id: "demo-bidmind",
        accountId: "demo-gitlab",
        remoteProjectId: 2048,
        name: "bidmind",
        pathWithNamespace: "ai/bidmind",
        webUrl: "http://10.52.3.188/ai/bidmind",
        role: "manager" as const,
        reviewLabelPrefix: "review::",
        reviewLabels: [],
        enabled: true,
      },
    ];
    const snapshots = {
      "demo-bidmind": {
        projectId: "demo-bidmind",
        syncedAt: "2026-12-27T08:00:00Z",
        offline: false,
        boards: [],
        issues: [
          makeIssue({
            iid: 142,
            projectId: "demo-bidmind",
            title: "修复 PDF 超时",
            assignees: [{ id: 7, name: "吴浩", username: "wuhao" }],
          }),
          makeIssue({ iid: 1420, projectId: "demo-bidmind", title: "批量导入优化" }),
        ],
        mergeRequests: [
          {
            id: 90,
            iid: 88,
            projectId: "demo-bidmind",
            remoteProjectId: 2048,
            projectName: "bidmind",
            title: "fix(parser): PDF 超时重试",
            description: "",
            state: "opened" as const,
            sourceBranch: "fix/issue-142",
            targetBranch: "develop",
            assignees: [],
            reviewers: [],
            labels: [],
            reviewLabels: [],
            hasConflicts: false,
            draft: false,
            userNotesCount: 0,
            webUrl: "http://10.52.3.188/ai/bidmind/-/merge_requests/88",
            createdAt: "2026-12-26T00:00:00Z",
            updatedAt: "2026-12-27T00:00:00Z",
            hasMentionForMe: false,
          },
        ],
        milestones: [],
        members: [],
        labels: [],
      },
    };

    const byHash = searchIssuesAndMrs("#142", projects, snapshots, "demo-bidmind");
    expect(byHash[0]).toMatchObject({ kind: "issue", iid: 142 });
    expect(byHash.some((h) => h.kind === "mr")).toBe(false);

    const byNum = searchIssuesAndMrs("142", projects, snapshots, "demo-bidmind");
    expect(byNum[0]).toMatchObject({ kind: "issue", iid: 142 });

    const byMr = searchIssuesAndMrs("!88", projects, snapshots, "demo-bidmind");
    expect(byMr).toHaveLength(1);
    expect(byMr[0]).toMatchObject({ kind: "mr", iid: 88 });

    const byKeyword = searchIssuesAndMrs("导入", projects, snapshots, "demo-bidmind");
    expect(byKeyword.map((h) => h.iid)).toEqual([1420]);

    const otherProjectScoped = searchIssuesAndMrs(
      "#142",
      projects,
      snapshots,
      "demo-bidmind",
      "other-project"
    );
    expect(otherProjectScoped).toHaveLength(0);

    const unassignedOnlyHits = searchIssuesAndMrs(
      "",
      projects,
      snapshots,
      "demo-bidmind",
      "demo-bidmind",
      { unassignedOnly: true }
    );
    expect(unassignedOnlyHits.map((h) => h.iid)).toEqual([1420]);

    const byUnassignedKeyword = searchIssuesAndMrs(
      "未指派",
      projects,
      snapshots,
      "demo-bidmind",
      "demo-bidmind"
    );
    expect(byUnassignedKeyword.map((h) => h.iid)).toEqual([1420]);
  });

  it("hides unrelated issues and MRs for participant projects in overview even under 'all' scope", () => {
    const me = { id: 1, name: "Ahao", username: "ahao" };
    const teammate = { id: 2, name: "Zhang", username: "zhang" };

    const managerProject = {
      id: "p-mgr",
      accountId: "a1",
      remoteProjectId: 101,
      name: "ManagerRepo",
      pathWithNamespace: "g/mgr",
      webUrl: "https://gitlab.example.com/g/mgr",
      role: "manager" as const,
      reviewLabelPrefix: "ai-review",
      reviewLabels: [],
      doneLabels: [],
      enabled: true,
    };
    const participantProject = {
      ...managerProject,
      id: "p-part",
      remoteProjectId: 102,
      name: "ParticipantRepo",
      role: "participant" as const,
    };

    const myIssue = makeIssue({ iid: 1, assignees: [me] });
    const otherIssue = makeIssue({ iid: 2, assignees: [teammate] });

    const myMr = {
      id: 11,
      iid: 11,
      projectId: "p-part",
      remoteProjectId: 102,
      projectName: "ParticipantRepo",
      title: "my mr",
      description: "",
      state: "opened" as const,
      sourceBranch: "feat/1",
      targetBranch: "main",
      author: me,
      assignees: [],
      reviewers: [],
      labels: [],
      reviewLabels: [],
      hasConflicts: false,
      draft: false,
      userNotesCount: 0,
      webUrl: "",
      createdAt: "",
      updatedAt: "",
      hasMentionForMe: false,
    };
    const otherMr = { ...myMr, id: 12, iid: 12, author: teammate, assignees: [teammate] };

    // Participant project: never includes unrelated items even under "all"
    expect(shouldIncludeOverviewIssue(myIssue, participantProject, "all", 1, "ahao")).toBe(true);
    expect(shouldIncludeOverviewIssue(otherIssue, participantProject, "all", 1, "ahao")).toBe(false);
    expect(shouldIncludeOverviewMr(myMr, participantProject, "all", 1, "ahao")).toBe(true);
    expect(shouldIncludeOverviewMr(otherMr, participantProject, "all", 1, "ahao")).toBe(false);

    // Manager project: "mine" restricts to self, "all" includes team items
    expect(shouldIncludeOverviewIssue(otherIssue, managerProject, "mine", 1, "ahao")).toBe(false);
    expect(shouldIncludeOverviewIssue(otherIssue, managerProject, "all", 1, "ahao")).toBe(true);
    expect(shouldIncludeOverviewMr(otherMr, managerProject, "mine", 1, "ahao")).toBe(false);
    expect(shouldIncludeOverviewMr(otherMr, managerProject, "all", 1, "ahao")).toBe(true);
  });

  it("sorts board issues by selected mode and reorders issues relative to neighbors", () => {
    const a = makeIssue({ id: 101, iid: 12, updatedAt: "2026-12-20T00:00:00Z" });
    const b = makeIssue({ id: 102, iid: 35, updatedAt: "2026-12-28T00:00:00Z" });
    const c = makeIssue({ id: 103, iid: 7, updatedAt: "2026-12-25T00:00:00Z" });
    const list = [a, b, c];

    expect(sortBoardIssues(list, "board").map((i) => i.iid)).toEqual([12, 35, 7]);
    expect(sortBoardIssues(list, "iid_desc").map((i) => i.iid)).toEqual([35, 12, 7]);
    expect(sortBoardIssues(list, "iid_asc").map((i) => i.iid)).toEqual([7, 12, 35]);
    expect(sortBoardIssues(list, "updated_desc").map((i) => i.iid)).toEqual([35, 7, 12]);

    // Move c (#7, id 103) to top before a (id 101)
    expect(reorderIssuesList(list, 7, null, 101).map((i) => i.iid)).toEqual([7, 12, 35]);
    // Move a (#12, id 101) after b (id 102)
    expect(reorderIssuesList(list, 12, 102, 103).map((i) => i.iid)).toEqual([35, 12, 7]);
  });

  it("classifies MRs into 5 review board columns and derives request-review action states", () => {
    const project = {
      id: "proj-bidmind",
      accountId: "acc-1",
      remoteProjectId: 146,
      name: "BidMind",
      pathWithNamespace: "linxiuxing/bidmind",
      webUrl: "http://10.52.3.188/linxiuxing/bidmind",
      role: "manager" as const,
      reviewLabelPrefix: "ai-review",
      reviewLabels: [
        "ai-review::needed",
        "ai-review-running",
        "ai-review-retrying",
        "ai-review-paused",
        "ai-review::changes-requested",
        "ai-review::needs-human",
        "ai-review::ready-for-human",
      ],
      enabled: true,
    };

    const makeMr = (labelNames: string[]) => ({
      id: 1,
      iid: 10,
      projectId: "proj-bidmind",
      remoteProjectId: 146,
      projectName: "BidMind",
      title: "test mr",
      description: "",
      state: "opened" as const,
      sourceBranch: "feat/a",
      targetBranch: "develop#1",
      assignees: [],
      reviewers: [],
      labels: labelNames.map((name) => ({ name, color: "#1F75CB" })),
      reviewLabels: [],
      hasConflicts: false,
      draft: false,
      userNotesCount: 0,
      webUrl: "",
      createdAt: "",
      updatedAt: "",
      hasMentionForMe: false,
    });

    expect(resolveProjectReviewTriggerLabel(project)).toBe("ai-review::needed");
    expect(classifyMrReviewStage(makeMr([]), project)).toBe("pending");
    expect(classifyMrReviewStage(makeMr(["ai-review::needed"]), project)).toBe("pending");
    expect(classifyMrReviewStage(makeMr(["ai-review-running", "ai-review::needed"]), project)).toBe("running");
    expect(classifyMrReviewStage(makeMr(["ai-review-paused"]), project)).toBe("running");
    expect(classifyMrReviewStage(makeMr(["ai-review::changes-requested"]), project)).toBe("changes_requested");
    expect(classifyMrReviewStage(makeMr(["ai-review::needs-human"]), project)).toBe("needs_human");
    expect(classifyMrReviewStage(makeMr(["ai-review::ready-for-human"]), project)).toBe("ready_for_human");

    expect(getMrReviewActionState(makeMr([]), project)).toEqual({
      kind: "request",
      label: "请求 AI 审核",
      disabled: false,
    });
    expect(getMrReviewActionState(makeMr(["ai-review::needed"]), project)).toEqual({
      kind: "queued",
      label: "已入队",
      disabled: true,
    });
    expect(getMrReviewActionState(makeMr(["ai-review-running"]), project)).toEqual({
      kind: "running",
      label: "审核中",
      disabled: true,
    });
    expect(getMrReviewActionState(makeMr(["ai-review::changes-requested"]), project)).toEqual({
      kind: "rerun",
      label: "重新审核",
      disabled: false,
    });
    expect(getMrReviewActionState(makeMr(["ai-review-paused"]), project)).toEqual({
      kind: "rerun",
      label: "重新审核",
      disabled: false,
    });
  });

  it("supports custom per-project Chinese/custom reviewStageLabels mapping and list stage badges", () => {
    const customProject = {
      id: "proj-custom",
      accountId: "acc-1",
      remoteProjectId: 208,
      name: "自定义项目",
      pathWithNamespace: "team/custom",
      webUrl: "http://10.52.3.188/team/custom",
      role: "participant" as const,
      reviewLabelPrefix: "",
      reviewLabels: [],
      reviewStageLabels: {
        pending: ["待评审", "review::todo"],
        running: ["评审中"],
        changesRequested: ["打回修改"],
        needsHuman: ["待人工拍板"],
        readyForHuman: ["评审通过"],
      },
      enabled: true,
    };

    const makeMr = (labelNames: string[]) => ({
      id: 2,
      iid: 20,
      projectId: "proj-custom",
      remoteProjectId: 208,
      projectName: "自定义项目",
      title: "custom mr",
      description: "",
      state: "opened" as const,
      sourceBranch: "feat/b",
      targetBranch: "main",
      assignees: [],
      reviewers: [],
      labels: labelNames.map((name) => ({ name, color: "#2563eb" })),
      reviewLabels: [],
      hasConflicts: false,
      draft: false,
      userNotesCount: 0,
      webUrl: "",
      createdAt: "",
      updatedAt: "",
      hasMentionForMe: false,
    });

    expect(resolveProjectReviewTriggerLabel(customProject)).toBe("待评审");
    expect(classifyMrReviewStage(makeMr(["待评审"]), customProject)).toBe("pending");
    expect(classifyMrReviewStage(makeMr(["评审中"]), customProject)).toBe("running");
    expect(classifyMrReviewStage(makeMr(["打回修改"]), customProject)).toBe("changes_requested");
    expect(classifyMrReviewStage(makeMr(["待人工拍板"]), customProject)).toBe("needs_human");
    expect(classifyMrReviewStage(makeMr(["评审通过"]), customProject)).toBe("ready_for_human");

    // Effective review labels picks up custom labels even without a shared prefix
    expect(
      getEffectiveMrReviewLabels(makeMr(["前端", "评审通过"]), customProject).map((l) => l.name)
    ).toEqual(["评审通过"]);

    // List stage badge distinguishes untriggered MRs from queued/completed MRs
    expect(getMrReviewStageMeta(makeMr(["前端"]), customProject)).toMatchObject({
      key: "pending",
      title: "未触发审核",
      hasReviewLabel: false,
    });
    expect(getMrReviewStageMeta(makeMr(["待评审"]), customProject)).toMatchObject({
      key: "pending",
      title: "待审核",
      hasReviewLabel: true,
      queued: true,
    });
    expect(getMrReviewStageMeta(makeMr(["评审通过"]), customProject)).toMatchObject({
      key: "ready_for_human",
      title: "可合并",
      hasReviewLabel: true,
    });

    expect(getMrReviewActionState(makeMr(["待评审"]), customProject).kind).toBe("queued");
    expect(getMrReviewActionState(makeMr(["评审中"]), customProject).kind).toBe("running");
    expect(getMrReviewActionState(makeMr(["打回修改"]), customProject).kind).toBe("rerun");
  });
});
