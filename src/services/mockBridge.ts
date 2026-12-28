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
import type {
  MoveIssueInput,
  ReorderIssueInput,
  SaveAccountInput,
} from "./collieApi";
import {
  applyOptimisticMove,
  formatDurationSeconds,
  reorderIssuesList,
} from "../utils/boardHelpers";

const NOW = Date.now();
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();

const USER_ME = {
  id: 7,
  name: "吴浩",
  username: "wuhao",
  avatarUrl: null,
};
const USER_YAO = {
  id: 12,
  name: "姚雯静",
  username: "yaowenjing",
  avatarUrl: null,
};
const USER_JIA = {
  id: 19,
  name: "贾楠",
  username: "jianan",
  avatarUrl: null,
};

let mockSettings: AppSettings = {
  shortcut: "Alt+Shift+K",
  theme: "system",
  demoMode: true,
  accounts: [
    {
      id: "acc-gitlab-corp",
      name: "公司内网 GitLab",
      provider: "gitlab",
      baseUrl: "http://10.52.3.188",
      username: "wuhao",
      userId: 7,
      avatarUrl: null,
      insecureTls: false,
      timeoutSecs: 3,
      hasToken: true,
    },
    {
      id: "acc-gitlab-lab",
      name: "实验室备用 GitLab",
      provider: "gitlab",
      baseUrl: "http://10.52.9.200",
      username: "wuhao",
      userId: 7,
      avatarUrl: null,
      insecureTls: false,
      timeoutSecs: 3,
      hasToken: true,
    },
  ],
  projects: [
    {
      id: "proj-carbon",
      accountId: "acc-gitlab-corp",
      remoteProjectId: 108,
      name: "智慧碳能调度平台",
      pathWithNamespace: "energy/carbon-dispatch",
      webUrl: "http://10.52.3.188/energy/carbon-dispatch",
      role: "manager",
      defaultBoardId: 101,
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
    },
    {
      id: "proj-edge",
      accountId: "acc-gitlab-corp",
      remoteProjectId: 215,
      name: "能源边缘网关",
      pathWithNamespace: "iot/edge-gateway",
      webUrl: "http://10.52.3.188/iot/edge-gateway",
      role: "participant",
      defaultBoardId: 201,
      reviewLabelPrefix: "ai-review",
      reviewLabels: ["ai-review::needed", "ai-review::ready-for-human"],
      enabled: true,
    },
  ],
  ai: {
    provider: "openai",
    genericBaseUrl: "",
    genericModel: "",
    genericHasApiKey: false,
    availableModels: [],
    codexModel: "",
    codexAvailableModels: [],
    genericCliCommand: null,
  },
  weeklyReport: {
    defaultMode: "lookback_days",
    lookbackDays: 7,
    templates: [
      {
        id: "personal-default",
        name: "个人周报标准模板",
        content:
          "## 本周完成\n- [项目名] 事项描述（耗时）\n\n## 进行中\n- [项目名] 当前进展与风险\n\n## 下周计划\n- 计划推进事项",
      },
      {
        id: "manager-default",
        name: "项目进展汇报模板（管理者）",
        content:
          "## 迭代与 Milestone 进展\n- 总体完成率与关键交付\n\n## 核心 MR 与代码质量\n- 本周合并核心改动与审核情况\n\n## 风险与下周重点\n- 阻塞项与排期安排",
      },
    ],
    lastProjectIds: ["proj-carbon", "proj-edge"],
  },
};

let mockOverview: OverviewSnapshot = {
  syncedAt: hoursAgo(0.05),
  accountStatuses: [
    {
      accountId: "acc-gitlab-corp",
      accountName: "公司内网 GitLab",
      offline: false,
      errorMessage: null,
    },
    {
      accountId: "acc-gitlab-lab",
      accountName: "实验室备用 GitLab",
      offline: true,
      errorMessage: "连接超时（3s），未接入实验室 VPN",
    },
  ],
  todos: [
    {
      id: 9001,
      accountId: "acc-gitlab-corp",
      projectId: "proj-carbon",
      remoteProjectId: 108,
      projectName: "智慧碳能调度平台",
      targetType: "Issue",
      targetIid: 142,
      targetTitle: "负荷预测任务切换时段后缓存未失效导致图表错位",
      actionName: "mentioned",
      body: "@wuhao 现场验收时发现跨 0 点切换日期仍会读到旧区间缓存，麻烦确认一下 key 拼装逻辑。",
      author: USER_YAO,
      targetUrl: "http://10.52.3.188/energy/carbon-dispatch/-/issues/142",
      createdAt: hoursAgo(1.2),
    },
    {
      id: 9002,
      accountId: "acc-gitlab-corp",
      projectId: "proj-carbon",
      remoteProjectId: 108,
      projectName: "智慧碳能调度平台",
      targetType: "MergeRequest",
      targetIid: 87,
      targetTitle: "feat(scheduler): 增加储能充放电策略阶梯电价约束",
      actionName: "review_requested",
      body: "@wuhao 核心求解器约束与单测已补齐，请把关一下边际电价边界条件。",
      author: USER_JIA,
      targetUrl: "http://10.52.3.188/energy/carbon-dispatch/-/merge_requests/87",
      createdAt: hoursAgo(2.8),
    },
  ],
};

const MS_V14 = {
  id: 301,
  iid: 4,
  title: "v1.4 负荷调度优化",
  state: "active",
  dueDate: "2026-12-31",
  webUrl: "http://10.52.3.188/energy/carbon-dispatch/-/milestones/4",
};
const MS_V15 = {
  id: 302,
  iid: 5,
  title: "v1.5 碳排核算看板",
  state: "active",
  dueDate: "2027-01-20",
  webUrl: "http://10.52.3.188/energy/carbon-dispatch/-/milestones/5",
};

const mockSnapshots: Record<string, ProjectSnapshot> = {
  "proj-carbon": {
    projectId: "proj-carbon",
    syncedAt: hoursAgo(0.05),
    offline: false,
    errorMessage: null,
    activeBoardId: 101,
    milestones: [MS_V14, MS_V15],
    members: [USER_ME, USER_YAO, USER_JIA],
    labels: [
      { name: "排期中", color: "#64748b", textColor: "#ffffff" },
      { name: "进行中", color: "#2563eb", textColor: "#ffffff" },
      { name: "验收中", color: "#d97706", textColor: "#ffffff" },
      { name: "已完成", color: "#059669", textColor: "#ffffff" },
      { name: "bug", color: "#dc2626", textColor: "#ffffff" },
      { name: "P1", color: "#ea580c", textColor: "#ffffff" },
      { name: "后端", color: "#0284c7", textColor: "#ffffff" },
      { name: "前端", color: "#0d9488", textColor: "#ffffff" },
      { name: "算法", color: "#4f46e5", textColor: "#ffffff" },
    ],
    boards: [
      {
        id: 101,
        name: "研发迭代看板",
        hideBacklogList: false,
        hideClosedList: false,
        lists: [
          { id: "backlog", listType: "backlog", position: -1, title: "Open", color: "#94a3b8" },
          { id: "l-plan", listType: "label", position: 0, title: "排期中", color: "#64748b", labelName: "排期中" },
          { id: "l-doing", listType: "label", position: 1, title: "进行中", color: "#2563eb", labelName: "进行中" },
          { id: "l-verify", listType: "label", position: 2, title: "验收中", color: "#d97706", labelName: "验收中" },
          { id: "l-done", listType: "label", position: 3, title: "已完成", color: "#059669", labelName: "已完成" },
          { id: "closed", listType: "closed", position: 99, title: "Closed", color: "#15803d" },
        ],
      },
      {
        id: 102,
        name: "按成员分配视图",
        hideBacklogList: false,
        hideClosedList: true,
        lists: [
          { id: "backlog", listType: "backlog", position: -1, title: "未指派", color: "#94a3b8" },
          { id: "a-me", listType: "assignee", position: 0, title: "吴浩", color: "#2563eb", assigneeId: 7 },
          { id: "a-yao", listType: "assignee", position: 1, title: "姚雯静", color: "#0d9488", assigneeId: 12 },
          { id: "a-jia", listType: "assignee", position: 2, title: "贾楠", color: "#d97706", assigneeId: 19 },
        ],
      },
    ],
    issues: [
      {
        id: 5001,
        iid: 142,
        projectId: "proj-carbon",
        remoteProjectId: 108,
        projectName: "智慧碳能调度平台",
        title: "负荷预测任务切换时段后缓存未失效导致图表错位",
        description:
          "### 复现步骤\n1. 打开「日前负荷预测」面板并切换日期到昨日。\n2. 跨 00:00 后点击刷新，曲线横坐标与预测序列偏移 1 小时。\n\n### 期望结果\n- 缓存 key 显式包含时区与日期槽位 `YYYY-MM-DD#slot`。\n- 补充边界单元测试。\n\n![错位截图](/uploads/demo/forecast-offset.png)",
        state: "opened",
        labels: [
          { name: "进行中", color: "#2563eb", textColor: "#ffffff" },
          { name: "bug", color: "#dc2626", textColor: "#ffffff" },
          { name: "P1", color: "#ea580c", textColor: "#ffffff" },
          { name: "后端", color: "#0284c7", textColor: "#ffffff" },
        ],
        assignees: [USER_ME],
        author: USER_YAO,
        milestone: MS_V14,
        timeStats: {
          timeEstimate: 7200,
          totalTimeSpent: 0,
          humanTimeEstimate: "2h",
          humanTotalTimeSpent: null,
        },
        userNotesCount: 3,
        mergeRequestsCount: 1,
        webUrl: "http://10.52.3.188/energy/carbon-dispatch/-/issues/142",
        createdAt: hoursAgo(26),
        updatedAt: hoursAgo(1.2),
        closedAt: null,
        hasMentionForMe: true,
        todoId: 9001,
      },
      {
        id: 5002,
        iid: 138,
        projectId: "proj-carbon",
        remoteProjectId: 108,
        projectName: "智慧碳能调度平台",
        title: "支持按厂区维度导出分时电价结算对比报表",
        description:
          "### 需求背景\n园区运营团队需要每周按厂区对比峰谷平电费收益。\n\n- [x] 后端汇总接口 `/api/v1/tariff/summary`\n- [ ] 前端表格列对齐与 CSV 导出",
        state: "opened",
        labels: [
          { name: "进行中", color: "#2563eb", textColor: "#ffffff" },
          { name: "前端", color: "#0d9488", textColor: "#ffffff" },
        ],
        assignees: [USER_ME],
        author: USER_ME,
        milestone: MS_V14,
        timeStats: {
          timeEstimate: 10800,
          totalTimeSpent: 5400,
          humanTimeEstimate: "3h",
          humanTotalTimeSpent: "1h 30m",
        },
        userNotesCount: 2,
        mergeRequestsCount: 1,
        webUrl: "http://10.52.3.188/energy/carbon-dispatch/-/issues/138",
        createdAt: hoursAgo(48),
        updatedAt: hoursAgo(3),
        closedAt: null,
        hasMentionForMe: false,
        todoId: null,
      },
      {
        id: 5003,
        iid: 131,
        projectId: "proj-carbon",
        remoteProjectId: 108,
        projectName: "智慧碳能调度平台",
        title: "光伏逆变器异常离线告警收敛去重",
        description: "同一台逆变器 5 分钟内高频重连仅产生一条聚合告警。",
        state: "opened",
        labels: [
          { name: "验收中", color: "#d97706", textColor: "#ffffff" },
          { name: "后端", color: "#0284c7", textColor: "#ffffff" },
        ],
        assignees: [USER_JIA],
        author: USER_ME,
        milestone: MS_V14,
        timeStats: {
          timeEstimate: 7200,
          totalTimeSpent: 0,
          humanTimeEstimate: "2h",
          humanTotalTimeSpent: null,
        },
        userNotesCount: 1,
        mergeRequestsCount: 1,
        webUrl: "http://10.52.3.188/energy/carbon-dispatch/-/issues/131",
        createdAt: hoursAgo(72),
        updatedAt: hoursAgo(5),
        closedAt: null,
        hasMentionForMe: false,
        todoId: null,
      },
      {
        id: 5004,
        iid: 127,
        projectId: "proj-carbon",
        remoteProjectId: 108,
        projectName: "智慧碳能调度平台",
        title: "储能 SOC 安全下限参数支持按季节策略切换",
        description: "冬夏两季空调负荷波动大，允许按月份配置 SOC 最低保护阈值。",
        state: "opened",
        labels: [
          { name: "已完成", color: "#059669", textColor: "#ffffff" },
          { name: "算法", color: "#4f46e5", textColor: "#ffffff" },
        ],
        assignees: [USER_ME],
        author: USER_YAO,
        milestone: MS_V14,
        timeStats: {
          timeEstimate: 14400,
          totalTimeSpent: 10800,
          humanTimeEstimate: "4h",
          humanTotalTimeSpent: "3h",
        },
        userNotesCount: 4,
        mergeRequestsCount: 1,
        webUrl: "http://10.52.3.188/energy/carbon-dispatch/-/issues/127",
        createdAt: hoursAgo(96),
        updatedAt: hoursAgo(8),
        closedAt: null,
        hasMentionForMe: false,
        todoId: null,
      },
      {
        id: 5005,
        iid: 145,
        projectId: "proj-carbon",
        remoteProjectId: 108,
        projectName: "智慧碳能调度平台",
        title: "碳排放因子库接入 2026 年度华东电网最新系数",
        description: "更新内置排放因子表并提供历史数据重算脚本。",
        state: "opened",
        labels: [
          { name: "排期中", color: "#64748b", textColor: "#ffffff" },
          { name: "后端", color: "#0284c7", textColor: "#ffffff" },
        ],
        assignees: [USER_YAO],
        author: USER_ME,
        milestone: MS_V15,
        timeStats: {
          timeEstimate: 3600,
          totalTimeSpent: 0,
          humanTimeEstimate: "1h",
          humanTotalTimeSpent: null,
        },
        userNotesCount: 0,
        mergeRequestsCount: 0,
        webUrl: "http://10.52.3.188/energy/carbon-dispatch/-/issues/145",
        createdAt: hoursAgo(12),
        updatedAt: hoursAgo(12),
        closedAt: null,
        hasMentionForMe: false,
        todoId: null,
      },
      {
        id: 5006,
        iid: 120,
        projectId: "proj-carbon",
        remoteProjectId: 108,
        projectName: "智慧碳能调度平台",
        title: "调度日志归档任务补充慢查询索引",
        description: "为 `dispatch_logs(station_id, created_at)` 补充联合索引。",
        state: "closed",
        labels: [{ name: "后端", color: "#0284c7", textColor: "#ffffff" }],
        assignees: [USER_ME],
        author: USER_ME,
        milestone: MS_V14,
        timeStats: {
          timeEstimate: 3600,
          totalTimeSpent: 0,
          humanTimeEstimate: "1h",
          humanTotalTimeSpent: null,
        },
        userNotesCount: 2,
        mergeRequestsCount: 1,
        webUrl: "http://10.52.3.188/energy/carbon-dispatch/-/issues/120",
        createdAt: hoursAgo(110),
        updatedAt: hoursAgo(18),
        closedAt: hoursAgo(18),
        hasMentionForMe: false,
        todoId: null,
      },
    ],
    mergeRequests: [
      {
        id: 8001,
        iid: 87,
        projectId: "proj-carbon",
        remoteProjectId: 108,
        projectName: "智慧碳能调度平台",
        title: "feat(scheduler): 增加储能充放电策略阶梯电价约束",
        description:
          "### 改动摘要\n- 新增阶梯电价分段约束建模\n- 补充 12 组边界场景单元测试\n\nCloses #131",
        state: "opened",
        sourceBranch: "feat/tariff-tiered-constraint",
        targetBranch: "develop",
        author: USER_JIA,
        assignees: [USER_JIA],
        reviewers: [USER_ME],
        labels: [
          { name: "ai-review::needed", color: "#1F75CB", textColor: "#ffffff" },
          { name: "算法", color: "#4f46e5", textColor: "#ffffff" },
        ],
        reviewLabels: [
          { name: "ai-review::needed", color: "#1F75CB", textColor: "#ffffff" },
        ],
        pipelineStatus: "success",
        hasConflicts: false,
        draft: false,
        userNotesCount: 3,
        changesCount: "9",
        webUrl: "http://10.52.3.188/energy/carbon-dispatch/-/merge_requests/87",
        createdAt: hoursAgo(6),
        updatedAt: hoursAgo(2.8),
        mergedAt: null,
        hasMentionForMe: true,
        todoId: 9002,
      },
      {
        id: 8002,
        iid: 89,
        projectId: "proj-carbon",
        remoteProjectId: 108,
        projectName: "智慧碳能调度平台",
        title: "fix(forecast): 修复跨 0 点时段切换缓存 key 缺失日期",
        description: "在缓存键中拼接本地日期槽位，修复图表横坐标错位。",
        state: "opened",
        sourceBranch: "fix/issue-142",
        targetBranch: "develop",
        author: USER_ME,
        assignees: [USER_ME],
        reviewers: [USER_YAO],
        labels: [
          { name: "ai-review::ready-for-human", color: "#0E8A16", textColor: "#ffffff" },
          { name: "bug", color: "#dc2626", textColor: "#ffffff" },
        ],
        reviewLabels: [
          { name: "ai-review::ready-for-human", color: "#0E8A16", textColor: "#ffffff" },
        ],
        pipelineStatus: "running",
        hasConflicts: false,
        draft: false,
        userNotesCount: 2,
        changesCount: "4",
        webUrl: "http://10.52.3.188/energy/carbon-dispatch/-/merge_requests/89",
        createdAt: hoursAgo(3),
        updatedAt: hoursAgo(0.5),
        mergedAt: null,
        hasMentionForMe: false,
        todoId: null,
      },
      {
        id: 8003,
        iid: 85,
        projectId: "proj-carbon",
        remoteProjectId: 108,
        projectName: "智慧碳能调度平台",
        title: "Draft: feat(report): 厂区电费对比表格导出优化",
        description: "大表格流式导出 WIP。",
        state: "opened",
        sourceBranch: "feat/issue-138",
        targetBranch: "develop",
        author: USER_YAO,
        assignees: [USER_YAO],
        reviewers: [USER_ME],
        labels: [
          { name: "ai-review::changes-requested", color: "#D73A4A", textColor: "#ffffff" },
          { name: "前端", color: "#0d9488", textColor: "#ffffff" },
        ],
        reviewLabels: [
          { name: "ai-review::changes-requested", color: "#D73A4A", textColor: "#ffffff" },
        ],
        pipelineStatus: "failed",
        hasConflicts: true,
        draft: true,
        userNotesCount: 5,
        changesCount: "14",
        webUrl: "http://10.52.3.188/energy/carbon-dispatch/-/merge_requests/85",
        createdAt: hoursAgo(22),
        updatedAt: hoursAgo(4),
        mergedAt: null,
        hasMentionForMe: false,
        todoId: null,
      },
    ],
  },
  "proj-edge": {
    projectId: "proj-edge",
    syncedAt: hoursAgo(0.05),
    offline: false,
    errorMessage: null,
    activeBoardId: 201,
    milestones: [],
    members: [USER_ME, USER_JIA],
    labels: [
      { name: "status::todo", color: "#64748b", textColor: "#ffffff" },
      { name: "status::doing", color: "#2563eb", textColor: "#ffffff" },
      { name: "status::review", color: "#d97706", textColor: "#ffffff" },
      { name: "status::done", color: "#059669", textColor: "#ffffff" },
      { name: "modbus", color: "#0891b2", textColor: "#ffffff" },
      { name: "bug", color: "#dc2626", textColor: "#ffffff" },
    ],
    boards: [
      {
        id: 201,
        name: "边缘采集看板",
        hideBacklogList: true,
        hideClosedList: false,
        lists: [
          { id: "e-todo", listType: "label", position: 0, title: "status::todo", color: "#64748b", labelName: "status::todo" },
          { id: "e-doing", listType: "label", position: 1, title: "status::doing", color: "#2563eb", labelName: "status::doing" },
          { id: "e-review", listType: "label", position: 2, title: "status::review", color: "#d97706", labelName: "status::review" },
          { id: "e-done", listType: "label", position: 3, title: "status::done", color: "#059669", labelName: "status::done" },
          { id: "closed", listType: "closed", position: 99, title: "Closed", color: "#15803d" },
        ],
      },
    ],
    issues: [
      {
        id: 6001,
        iid: 54,
        projectId: "proj-edge",
        remoteProjectId: 215,
        projectName: "能源边缘网关",
        title: "Modbus TCP 断线指数退避重连防止协程泄漏",
        description: "网关弱网环境下每 2 秒触发重连导致 goroutine 持续上涨，需要引入退避与 context 取消。",
        state: "opened",
        labels: [
          { name: "status::doing", color: "#2563eb", textColor: "#ffffff" },
          { name: "modbus", color: "#0891b2", textColor: "#ffffff" },
          { name: "bug", color: "#dc2626", textColor: "#ffffff" },
        ],
        assignees: [USER_ME],
        author: USER_ME,
        milestone: null,
        timeStats: {
          timeEstimate: 5400,
          totalTimeSpent: 3600,
          humanTimeEstimate: "1h 30m",
          humanTotalTimeSpent: "1h",
        },
        userNotesCount: 1,
        mergeRequestsCount: 0,
        webUrl: "http://10.52.3.188/iot/edge-gateway/-/issues/54",
        createdAt: hoursAgo(16),
        updatedAt: hoursAgo(2),
        closedAt: null,
        hasMentionForMe: false,
        todoId: null,
      },
      {
        id: 6002,
        iid: 58,
        projectId: "proj-edge",
        remoteProjectId: 215,
        projectName: "能源边缘网关",
        title: "补充 MQTT 上报断网本地环形缓冲落盘",
        description: "断网期间最多缓存 24 小时采样点，恢复连接后按批次补传。",
        state: "opened",
        labels: [{ name: "status::todo", color: "#64748b", textColor: "#ffffff" }],
        assignees: [USER_ME],
        author: USER_JIA,
        milestone: null,
        timeStats: {
          timeEstimate: 14400,
          totalTimeSpent: 0,
          humanTimeEstimate: "4h",
          humanTotalTimeSpent: null,
        },
        userNotesCount: 0,
        mergeRequestsCount: 0,
        webUrl: "http://10.52.3.188/iot/edge-gateway/-/issues/58",
        createdAt: hoursAgo(10),
        updatedAt: hoursAgo(10),
        closedAt: null,
        hasMentionForMe: false,
        todoId: null,
      },
    ],
    mergeRequests: [
      {
        id: 9101,
        iid: 31,
        projectId: "proj-edge",
        remoteProjectId: 215,
        projectName: "能源边缘网关",
        title: "fix(modbus): 增加心跳超时回收与连接池上限",
        description: "限制单网关最大连接数并补齐压力测试。",
        state: "opened",
        sourceBranch: "fix/issue-54",
        targetBranch: "main",
        author: USER_ME,
        assignees: [USER_ME],
        reviewers: [USER_JIA],
        labels: [{ name: "ai-review::needed", color: "#1F75CB", textColor: "#ffffff" }],
        reviewLabels: [{ name: "ai-review::needed", color: "#1F75CB", textColor: "#ffffff" }],
        pipelineStatus: "success",
        hasConflicts: false,
        draft: false,
        userNotesCount: 1,
        changesCount: "6",
        webUrl: "http://10.52.3.188/iot/edge-gateway/-/merge_requests/31",
        createdAt: hoursAgo(4),
        updatedAt: hoursAgo(1.5),
        mergedAt: null,
        hasMentionForMe: false,
        todoId: null,
      },
    ],
  },
};

const mockNotes: Record<string, NoteItem[]> = {
  "issue:proj-carbon:142": [
    {
      id: 1,
      body: "已用生产脱敏数据复现，切换日期后 Redis 仍然命中了昨日同一槽位的缓存 key。",
      author: USER_YAO,
      createdAt: hoursAgo(5),
      system: false,
    },
    {
      id: 2,
      body: "@wuhao 现场验收时发现跨 0 点切换日期仍会读到旧区间缓存，麻烦确认一下 key 拼装逻辑。",
      author: USER_YAO,
      createdAt: hoursAgo(1.2),
      system: false,
    },
  ],
  "mr:proj-carbon:87": [
    {
      id: 11,
      body: "@wuhao 核心求解器约束与单测已补齐，请把关一下边际电价边界条件。",
      author: USER_JIA,
      createdAt: hoursAgo(2.8),
      system: false,
    },
  ],
};

let noteSeq = 100;

function parseDurationToSeconds(input: string): number {
  const s = input.trim().toLowerCase();
  let total = 0;
  const regex = /(\d+(?:\.\d+)?)\s*(d|h|m)/g;
  let match: RegExpExecArray | null = regex.exec(s);
  while (match) {
    const val = parseFloat(match[1]);
    if (match[2] === "d") total += Math.round(val * 8 * 3600);
    if (match[2] === "h") total += Math.round(val * 3600);
    if (match[2] === "m") total += Math.round(val * 60);
    match = regex.exec(s);
  }
  if (total === 0 && /^\d+(?:\.\d+)?$/.test(s)) {
    total = Math.round(parseFloat(s) * 3600);
  }
  return total;
}

const DEMO_SVG_PLACEHOLDER =
  "data:image/svg+xml;base64," +
  btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="180" viewBox="0 0 560 180">
      <rect width="560" height="180" rx="10" fill="#f1f5f9"/>
      <rect x="20" y="20" width="520" height="140" rx="8" fill="#ffffff" stroke="#cbd5e1"/>
      <path d="M40 125 L120 96 L200 108 L280 62 L360 74 L440 48 L516 58" fill="none" stroke="#0071e3" stroke-width="2.5"/>
      <path d="M40 132 L120 112 L200 120 L280 86 L360 94 L440 76 L516 82" fill="none" stroke="#dc2626" stroke-width="2" stroke-dasharray="5 4"/>
      <text x="36" y="42" font-family="sans-serif" font-size="12" fill="#475569">Demo Mode · Authenticated GitLab Image Proxy Preview</text>
    </svg>`
  );

export const mockBridge = {
  async getSettings(): Promise<AppSettings> {
    return structuredClone(mockSettings);
  },
  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    mockSettings = structuredClone(settings);
    return structuredClone(mockSettings);
  },
  async saveAccount(input: SaveAccountInput): Promise<SourceAccount> {
    const saved: SourceAccount = {
      ...input.account,
      hasToken: input.account.hasToken || Boolean(input.token?.trim()),
    };
    const idx = mockSettings.accounts.findIndex((a) => a.id === saved.id);
    if (idx >= 0) mockSettings.accounts[idx] = saved;
    else mockSettings.accounts.push(saved);
    return structuredClone(saved);
  },
  async deleteAccount(accountId: string): Promise<void> {
    mockSettings.accounts = mockSettings.accounts.filter((a) => a.id !== accountId);
    mockSettings.projects = mockSettings.projects.filter(
      (p) => p.accountId !== accountId
    );
  },
  async testAccountConnection(accountId: string): Promise<SourceAccount> {
    const acc = mockSettings.accounts.find((a) => a.id === accountId);
    if (!acc) throw new Error("账号不存在");
    acc.username = acc.username || "wuhao";
    acc.userId = acc.userId || 7;
    return structuredClone(acc);
  },
  async listRemoteProjects(
    _accountId: string,
    search?: string
  ): Promise<RemoteProjectOption[]> {
    const all: RemoteProjectOption[] = [
      {
        id: 108,
        name: "智慧碳能调度平台",
        pathWithNamespace: "energy/carbon-dispatch",
        webUrl: "http://10.52.3.188/energy/carbon-dispatch",
        defaultBranch: "develop",
      },
      {
        id: 215,
        name: "能源边缘网关",
        pathWithNamespace: "iot/edge-gateway",
        webUrl: "http://10.52.3.188/iot/edge-gateway",
        defaultBranch: "main",
      },
      {
        id: 309,
        name: "标书卫士核心引擎",
        pathWithNamespace: "ai/bidmind-core",
        webUrl: "http://10.52.3.188/ai/bidmind-core",
        defaultBranch: "main",
      },
    ];
    const q = (search ?? "").trim().toLowerCase();
    return q
      ? all.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.pathWithNamespace.toLowerCase().includes(q)
        )
      : all;
  },
  async saveGenericAiKey(apiKey: string): Promise<void> {
    mockSettings.ai.genericHasApiKey = apiKey.trim().length > 0;
  },
  async fetchAiModels(baseUrl: string): Promise<string[]> {
    if (!baseUrl.trim()) {
      throw new Error("请先填写 AI 接口 Base URL");
    }
    return ["gpt-4.1-mini", "gpt-4.1", "deepseek-chat", "qwen-plus"];
  },
  async testAiConnection(
    baseUrl: string,
    _apiKey?: string | null,
    model?: string | null
  ): Promise<AiConnectionTestResult> {
    if (!baseUrl.trim()) {
      throw new Error("请先填写 AI 接口 Base URL");
    }
    const models = ["gpt-4.1-mini", "gpt-4.1", "deepseek-chat", "qwen-plus"];
    return {
      ok: true,
      latencyMs: 120,
      models,
      testedModel: model?.trim() || null,
      message: model?.trim()
        ? `连接成功，模型「${model.trim()}」响应正常（120 ms）`
        : `连接成功，已拉取 ${models.length} 个可用模型（120 ms）`,
    };
  },
  async fetchCodexModels(): Promise<string[]> {
    return [
      "shenggongsi/DeepSeek-V4.1-Flash-1214",
      "gpt-5.4",
      "gpt-5.4-mini",
    ];
  },
  async testCodexConnection(
    model?: string | null
  ): Promise<AiConnectionTestResult> {
    const models = [
      "shenggongsi/DeepSeek-V4.1-Flash-1214",
      "gpt-5.4",
      "gpt-5.4-mini",
    ];
    const tested = model?.trim() || models[0];
    return {
      ok: true,
      latencyMs: 320,
      models,
      testedModel: tested,
      message: `Codex 连接成功，模型「${tested}」响应正常，共发现 ${models.length} 个可用模型（320 ms）`,
    };
  },

  async getCachedOverview(): Promise<OverviewSnapshot | null> {
    return structuredClone(mockOverview);
  },
  async syncOverview(): Promise<OverviewSnapshot> {
    mockOverview = { ...mockOverview, syncedAt: new Date().toISOString() };
    return structuredClone(mockOverview);
  },
  async getCachedProjectSnapshot(
    projectId: string
  ): Promise<ProjectSnapshot | null> {
    return mockSnapshots[projectId]
      ? structuredClone(mockSnapshots[projectId])
      : null;
  },
  async syncProject(projectId: string): Promise<ProjectSnapshot> {
    const snap = mockSnapshots[projectId];
    if (!snap) {
      return {
        projectId,
        syncedAt: new Date().toISOString(),
        offline: false,
        errorMessage: null,
        boards: [],
        activeBoardId: null,
        issues: [],
        mergeRequests: [],
        milestones: [],
        members: [],
        labels: [],
      };
    }
    snap.syncedAt = new Date().toISOString();
    return structuredClone(snap);
  },

  async moveIssueColumn(input: MoveIssueInput): Promise<IssueItem> {
    const snap = mockSnapshots[input.projectId];
    if (!snap) throw new Error("项目快照不存在");
    const board =
      snap.boards.find((b) => b.id === input.boardId) ?? snap.boards[0];
    const idx = snap.issues.findIndex((i) => i.iid === input.issueIid);
    if (idx < 0 || !board) throw new Error("Issue 不存在");
    const updated = applyOptimisticMove(
      snap.issues[idx],
      board,
      input.fromListId,
      input.toListId
    );
    snap.issues[idx] = updated;
    return structuredClone(updated);
  },

  async reorderIssue(input: ReorderIssueInput): Promise<void> {
    const snap = mockSnapshots[input.projectId];
    if (!snap) throw new Error("项目快照不存在");
    snap.issues = reorderIssuesList(
      snap.issues,
      input.issueIid,
      input.moveAfterId ?? null,
      input.moveBeforeId ?? null
    );
  },

  async updateIssueMeta(input: UpdateIssueMetaInput): Promise<IssueItem> {
    const snap = mockSnapshots[input.projectId];
    const issue = snap?.issues.find((i) => i.iid === input.issueIid);
    if (!snap || !issue) throw new Error(`未找到 Issue #${input.issueIid}`);
    if (input.assigneeIds != null) {
      issue.assignees = input.assigneeIds
        .map(
          (id) =>
            snap.members.find((m) => m.id === id) ??
            issue.assignees.find((a) => a.id === id)
        )
        .filter((u): u is NonNullable<typeof u> => Boolean(u));
    }
    if (input.milestoneId != null) {
      issue.milestone =
        input.milestoneId === 0
          ? null
          : snap.milestones.find((m) => m.id === input.milestoneId) ?? null;
    }
    if (
      input.assigneeIds != null &&
      !issue.assignees.some((a) => a.id === USER_ME.id)
    ) {
      issue.hasMentionForMe = false;
      issue.todoId = null;
      mockOverview.todos = mockOverview.todos.filter(
        (t) =>
          !(
            t.targetType === "Issue" &&
            t.targetIid === input.issueIid &&
            t.remoteProjectId === issue.remoteProjectId
          )
      );
    }
    issue.updatedAt = new Date().toISOString();
    return structuredClone(issue);
  },

  async getIssueDetail(projectId: string, issueIid: number): Promise<IssueItem> {
    const found = mockSnapshots[projectId]?.issues.find((i) => i.iid === issueIid);
    if (!found) throw new Error(`未找到 Issue #${issueIid}`);
    return structuredClone(found);
  },
  async getMrDetail(projectId: string, mrIid: number): Promise<MergeRequestItem> {
    const found = mockSnapshots[projectId]?.mergeRequests.find((m) => m.iid === mrIid);
    if (!found) throw new Error(`未找到 MR !${mrIid}`);
    return structuredClone(found);
  },
  async getIssueNotes(projectId: string, issueIid: number): Promise<NoteItem[]> {
    return structuredClone(mockNotes[`issue:${projectId}:${issueIid}`] ?? []);
  },
  async addIssueNote(
    projectId: string,
    issueIid: number,
    body: string
  ): Promise<NoteItem> {
    const key = `issue:${projectId}:${issueIid}`;
    const item: NoteItem = {
      id: ++noteSeq,
      body,
      author: USER_ME,
      createdAt: new Date().toISOString(),
      system: false,
    };
    mockNotes[key] = [...(mockNotes[key] ?? []), item];
    const issue = mockSnapshots[projectId]?.issues.find((i) => i.iid === issueIid);
    if (issue) issue.userNotesCount += 1;
    return structuredClone(item);
  },
  async getMrNotes(projectId: string, mrIid: number): Promise<NoteItem[]> {
    return structuredClone(mockNotes[`mr:${projectId}:${mrIid}`] ?? []);
  },
  async addMrNote(
    projectId: string,
    mrIid: number,
    body: string
  ): Promise<NoteItem> {
    const key = `mr:${projectId}:${mrIid}`;
    const item: NoteItem = {
      id: ++noteSeq,
      body,
      author: USER_ME,
      createdAt: new Date().toISOString(),
      system: false,
    };
    mockNotes[key] = [...(mockNotes[key] ?? []), item];
    const mr = mockSnapshots[projectId]?.mergeRequests.find((m) => m.iid === mrIid);
    if (mr) mr.userNotesCount += 1;
    return structuredClone(item);
  },
  async mergeMergeRequest(
    input: MergeMergeRequestInput
  ): Promise<MergeRequestItem> {
    const snap = mockSnapshots[input.projectId];
    const mr = snap?.mergeRequests.find((m) => m.iid === input.mrIid);
    if (!mr) throw new Error(`MR !${input.mrIid} 不存在`);
    if (mr.state !== "opened") throw new Error("该 MR 已非开启状态");
    if (mr.draft) throw new Error("Draft MR 暂不可合并，请先取消 Draft 状态");
    if (mr.hasConflicts) throw new Error("该 MR 存在代码冲突，请先解决冲突后再合并");
    const now = new Date().toISOString();
    mr.state = "merged";
    mr.mergedAt = now;
    mr.updatedAt = now;
    if (mr.todoId != null) {
      mockOverview.todos = mockOverview.todos.filter((t) => t.id !== mr.todoId);
      mr.todoId = null;
      mr.hasMentionForMe = false;
    }
    return structuredClone(mr);
  },
  async requestMrAiReview(
    input: RequestMrReviewInput
  ): Promise<MergeRequestItem> {
    const project = mockSettings.projects.find((p) => p.id === input.projectId);
    const snap = mockSnapshots[input.projectId];
    const mr = snap?.mergeRequests.find((m) => m.iid === input.mrIid);
    if (!project || !mr) throw new Error(`MR !${input.mrIid} 不存在`);
    if (mr.state !== "opened") throw new Error("仅支持对 Open 状态的 MR 请求 AI 审核");
    const trigger =
      project.reviewStageLabels?.pending?.find((l) => l.trim().length > 0)?.trim() ??
      project.reviewLabels.find((l) => l.toLowerCase().includes("needed")) ??
      "ai-review::needed";
    const stageLabels = project.reviewStageLabels
      ? [
          ...project.reviewStageLabels.pending,
          ...project.reviewStageLabels.running,
          ...project.reviewStageLabels.changesRequested,
          ...project.reviewStageLabels.needsHuman,
          ...project.reviewStageLabels.readyForHuman,
        ]
      : [];
    const drop = new Set([
      "ai-review-running",
      "ai-review-retrying",
      "ai-review-paused",
      "ai-review::changes-requested",
      "ai-review::needs-human",
      "ai-review::ready-for-human",
      ...project.reviewLabels,
      ...stageLabels,
    ]);
    const preserved = mr.labels.filter(
      (l) => !drop.has(l.name) && !l.name.startsWith("ai-review::")
    );
    const triggerLabel = {
      name: trigger,
      color: "#1F75CB",
      textColor: "#ffffff",
    };
    mr.labels = [...preserved, triggerLabel];
    mr.reviewLabels = [triggerLabel];
    mr.updatedAt = new Date().toISOString();
    return structuredClone(mr);
  },
  async checkReviewBotHealth(url: string): Promise<ReviewBotHealthStatus> {
    if (!url.trim()) {
      return {
        reachable: false,
        ok: false,
        mode: null,
        offline: true,
        activeCount: 0,
        queuedCount: 0,
        currentJobs: [],
        error: "未配置地址",
      };
    }
    return {
      reachable: true,
      ok: true,
      mode: "dry-run",
      offline: false,
      activeCount: 0,
      queuedCount: 0,
      currentJobs: [],
      error: null,
    };
  },
  async markTodoDone(_accountId: string, todoId: number): Promise<number> {
    mockOverview.todos = mockOverview.todos.filter((t) => t.id !== todoId);
    for (const snap of Object.values(mockSnapshots)) {
      for (const issue of snap.issues) {
        if (issue.todoId === todoId) {
          issue.todoId = null;
          issue.hasMentionForMe = false;
        }
      }
      for (const mr of snap.mergeRequests) {
        if (mr.todoId === todoId) {
          mr.todoId = null;
          mr.hasMentionForMe = false;
        }
      }
    }
    return mockOverview.todos.length;
  },
  async proxyGitlabImage(
    _projectId: string,
    _imageUrl: string
  ): Promise<string> {
    return DEMO_SVG_PLACEHOLDER;
  },
  async estimateIssueTime(
    projectId: string,
    issueIid: number
  ): Promise<TimeSuggestion> {
    const issue = mockSnapshots[projectId]?.issues.find((i) => i.iid === issueIid);
    const est = issue?.timeStats.timeEstimate ?? 0;
    if (est > 0) {
      const label = formatDurationSeconds(est);
      return {
        projectId,
        issueIid,
        suggestedSeconds: est,
        suggestedLabel: label,
        basisSummary: `参考预估工时 ${label}，可直接一键补录`,
      };
    }
    return {
      projectId,
      issueIid,
      suggestedSeconds: 3600,
      suggestedLabel: "1h",
      basisSummary: "未设置预估工时，可直接使用下方快捷胶囊补录",
    };
  },
  async addSpentTime(
    projectId: string,
    issueIid: number,
    duration: string,
    _summary?: string
  ): Promise<IssueItem> {
    const snap = mockSnapshots[projectId];
    const issue = snap?.issues.find((i) => i.iid === issueIid);
    if (!issue) throw new Error("Issue 不存在");
    const added = parseDurationToSeconds(duration);
    const total = issue.timeStats.totalTimeSpent + added;
    issue.timeStats = {
      ...issue.timeStats,
      totalTimeSpent: total,
      humanTotalTimeSpent: formatDurationSeconds(total),
    };
    return structuredClone(issue);
  },

  async collectWeeklyMaterials(
    projectIds: string[],
    _startDate: string,
    _endDate: string,
    perspective: "personal" | "manager",
    statusFilters?: Record<string, string[]>
  ): Promise<WeeklyMaterialItem[]> {
    const items: WeeklyMaterialItem[] = [];
    for (const pid of projectIds) {
      const snap = mockSnapshots[pid];
      if (!snap) continue;
      const allowed = statusFilters?.[pid];
      for (const issue of snap.issues) {
        if (
          perspective === "personal" &&
          !issue.assignees.some((a) => a.id === USER_ME.id)
        ) {
          continue;
        }
        if (allowed) {
          if (allowed.length === 0) continue;
          const lowerAllowed = allowed.map((s) => s.toLowerCase());
          const matches =
            issue.state === "closed"
              ? lowerAllowed.includes("__closed__") ||
                lowerAllowed.includes("closed")
              : issue.labels.some((l) =>
                  lowerAllowed.includes(l.name.toLowerCase())
                );
          if (!matches) continue;
        }
        items.push({
          key: `issue:${pid}:${issue.iid}`,
          kind: "issue",
          projectId: pid,
          projectName: issue.projectName,
          iid: issue.iid,
          title: issue.title,
          statusTag:
            issue.state === "closed"
              ? "已关闭"
              : issue.labels[0]?.name ?? "进行中",
          isCompleted: issue.state === "closed",
          timeSpentHuman: issue.timeStats.humanTotalTimeSpent ?? null,
          timeSpentSeconds: issue.timeStats.totalTimeSpent,
          updatedAt: issue.updatedAt,
          webUrl: issue.webUrl,
          selected: true,
        });
      }
    }
    return items;
  },
  async generateWeeklyReport(
    req: WeeklyReportRequest
  ): Promise<WeeklyReportResult> {
    const picked = req.items.filter((i) => i.selected);
    const doneLines = picked
      .filter((i) => i.kind === "issue")
      .map(
        (i) =>
          `- [${i.projectName}] #${i.iid} ${i.title}${
            i.timeSpentHuman ? `（${i.timeSpentHuman}）` : ""
          }`
      );
    const mrLines = picked
      .filter((i) => i.kind === "mr")
      .map((i) => `- [${i.projectName}] !${i.iid} ${i.title}（${i.statusTag}）`);

    const content = [
      `# ${req.perspective === "manager" ? "项目进展周报" : "个人周报"}（${req.startDate} ~ ${req.endDate}）`,
      "",
      "## 本周完成与推进",
      ...(doneLines.length ? doneLines : ["- 暂无勾选 Issue 项"]),
      "",
      "## 代码合并与评审",
      ...(mrLines.length ? mrLines : ["- 暂无勾选 MR 项"]),
      ...(req.extraNotes.trim()
        ? ["", "## 补充事项", req.extraNotes.trim()]
        : []),
    ].join("\n");

    return {
      mode: mockSettings.ai.genericBaseUrl.trim() ? "ai" : "local",
      content,
    };
  },

  async getWindowMode(): Promise<"compact" | "expanded"> {
    return "expanded";
  },
  async setWindowMode(
    mode: "compact" | "expanded"
  ): Promise<"compact" | "expanded"> {
    return mode;
  },
  async setWindowPinned(pinned: boolean): Promise<boolean> {
    return pinned;
  },
  async hideMainWindow(): Promise<void> {
    return;
  },
  async updateTrayBadge(_mentionCount: number): Promise<void> {
    return;
  },
  async openExternalUrl(url: string): Promise<void> {
    window.open(url, "_blank", "noopener,noreferrer");
  },
};
