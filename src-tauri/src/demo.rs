use crate::ai_runner;
use crate::models::{
    compute_mr_request_review_labels, AccountStatus, BoardInfo, BoardList, IssueItem, LabelInfo,
    MergeRequestItem, MilestoneInfo, NoteItem, OverviewSnapshot, ProjectConfig, ProjectRole,
    ProjectSnapshot, ProviderKind, ReorderIssueRequest, SourceAccount, TimeStats, TimeSuggestion,
    TodoItem, UpdateIssueMetaRequest, UserRef, WeeklyMaterialItem,
};
use crate::providers::{apply_mutation_to_issue, compute_column_move_mutation};
use crate::time_tracker;
use anyhow::{anyhow, bail, Result};
use base64::Engine;
use chrono::Utc;
use std::collections::HashMap;

pub const DEMO_ACCOUNT_ID: &str = "demo-gitlab";
pub const DEMO_PROJECT_BIDMIND: &str = "demo-bidmind";
pub const DEMO_PROJECT_REVIEW_AGENT: &str = "demo-review-agent";

pub struct DemoStore {
    pub accounts: Vec<SourceAccount>,
    pub projects: Vec<ProjectConfig>,
    pub overview: OverviewSnapshot,
    pub snapshots: HashMap<String, ProjectSnapshot>,
    pub issue_notes: HashMap<(String, u64), Vec<NoteItem>>,
    pub mr_notes: HashMap<(String, u64), Vec<NoteItem>>,
    next_note_id: u64,
}

impl DemoStore {
    pub fn new() -> Self {
        let user_ahao = UserRef {
            id: 101,
            name: "吴浩".to_string(),
            username: "ahao".to_string(),
            avatar_url: None,
        };
        let user_lin = UserRef {
            id: 102,
            name: "林晨".to_string(),
            username: "linchen".to_string(),
            avatar_url: None,
        };
        let user_chen = UserRef {
            id: 103,
            name: "陈思远".to_string(),
            username: "chensy".to_string(),
            avatar_url: None,
        };
        let user_zhou = UserRef {
            id: 104,
            name: "周雨桐".to_string(),
            username: "zhouyt".to_string(),
            avatar_url: None,
        };

        let account = SourceAccount {
            id: DEMO_ACCOUNT_ID.to_string(),
            name: "公司内网 GitLab（Demo）".to_string(),
            provider: ProviderKind::Gitlab,
            base_url: "http://10.52.3.188".to_string(),
            username: Some("ahao".to_string()),
            user_id: Some(101),
            avatar_url: None,
            insecure_tls: false,
            timeout_secs: 3,
            has_token: true,
        };

        let proj_bidmind = ProjectConfig {
            id: DEMO_PROJECT_BIDMIND.to_string(),
            account_id: DEMO_ACCOUNT_ID.to_string(),
            remote_project_id: 2048,
            name: "bidmind".to_string(),
            path_with_namespace: "ai/bidmind".to_string(),
            web_url: "http://10.52.3.188/ai/bidmind".to_string(),
            role: ProjectRole::Manager,
            default_board_id: Some(1001),
            review_label_prefix: "ai-review".to_string(),
            review_labels: vec![
                "ai-review::needed".to_string(),
                "ai-review-running".to_string(),
                "ai-review-retrying".to_string(),
                "ai-review-paused".to_string(),
                "ai-review::changes-requested".to_string(),
                "ai-review::needs-human".to_string(),
                "ai-review::ready-for-human".to_string(),
            ],
            review_stage_labels: None,
            review_bot_health_url: None,
            done_labels: vec![],
            enabled: true,
        };

        let proj_review = ProjectConfig {
            id: DEMO_PROJECT_REVIEW_AGENT.to_string(),
            account_id: DEMO_ACCOUNT_ID.to_string(),
            remote_project_id: 3096,
            name: "review-agent".to_string(),
            path_with_namespace: "ai/review-agent".to_string(),
            web_url: "http://10.52.3.188/ai/review-agent".to_string(),
            role: ProjectRole::Participant,
            default_board_id: Some(2001),
            review_label_prefix: "ai-review".to_string(),
            review_labels: vec![
                "ai-review::needed".to_string(),
                "ai-review-running".to_string(),
                "ai-review-retrying".to_string(),
                "ai-review-paused".to_string(),
                "ai-review::changes-requested".to_string(),
                "ai-review::needs-human".to_string(),
                "ai-review::ready-for-human".to_string(),
            ],
            review_stage_labels: None,
            review_bot_health_url: None,
            done_labels: vec![],
            enabled: true,
        };

        let lbl = |name: &str, color: &str| LabelInfo {
            name: name.to_string(),
            color: color.to_string(),
            text_color: Some("#ffffff".to_string()),
        };

        let bidmind_labels = vec![
            lbl("排期中", "#64748b"),
            lbl("进行中", "#2563eb"),
            lbl("验收中", "#d97706"),
            lbl("已完成", "#16a34a"),
            lbl("bug", "#dc2626"),
            lbl("前端", "#0891b2"),
            lbl("后端", "#7c3aed"),
            lbl("AI引擎", "#db2777"),
            lbl("P0", "#e11d48"),
            lbl("P1", "#ea580c"),
            lbl("ai-review::needed", "#1F75CB"),
            lbl("ai-review-running", "#6366F1"),
            lbl("ai-review-retrying", "#F59E0B"),
            lbl("ai-review-paused", "#E11D48"),
            lbl("ai-review::changes-requested", "#D73A4A"),
            lbl("ai-review::needs-human", "#FBCA04"),
            lbl("ai-review::ready-for-human", "#0E8A16"),
        ];

        let ms_v24 = MilestoneInfo {
            id: 240,
            iid: 14,
            title: "v2.4 迭代".to_string(),
            state: "active".to_string(),
            due_date: Some("2026-12-31".to_string()),
            web_url: Some("http://10.52.3.188/ai/bidmind/-/milestones/14".to_string()),
        };

        let ms_v25 = MilestoneInfo {
            id: 250,
            iid: 15,
            title: "v2.5 迭代".to_string(),
            state: "active".to_string(),
            due_date: Some("2027-01-31".to_string()),
            web_url: Some("http://10.52.3.188/ai/bidmind/-/milestones/15".to_string()),
        };

        let bidmind_board = BoardInfo {
            id: 1001,
            name: "研发看板".to_string(),
            hide_backlog_list: true,
            hide_closed_list: false,
            lists: vec![
                BoardList {
                    id: "list-plan".to_string(),
                    list_type: "label".to_string(),
                    position: 0,
                    title: "排期中".to_string(),
                    color: Some("#64748b".to_string()),
                    label_name: Some("排期中".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-doing".to_string(),
                    list_type: "label".to_string(),
                    position: 1,
                    title: "进行中".to_string(),
                    color: Some("#2563eb".to_string()),
                    label_name: Some("进行中".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-qa".to_string(),
                    list_type: "label".to_string(),
                    position: 2,
                    title: "验收中".to_string(),
                    color: Some("#d97706".to_string()),
                    label_name: Some("验收中".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-done".to_string(),
                    list_type: "label".to_string(),
                    position: 3,
                    title: "已完成".to_string(),
                    color: Some("#16a34a".to_string()),
                    label_name: Some("已完成".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "closed".to_string(),
                    list_type: "closed".to_string(),
                    position: 9999,
                    title: "Closed".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: None,
                    assignee_id: None,
                },
            ],
        };

        let bidmind_assignee_board = BoardInfo {
            id: 1002,
            name: "按成员分工".to_string(),
            hide_backlog_list: false,
            hide_closed_list: true,
            lists: vec![
                BoardList {
                    id: "backlog".to_string(),
                    list_type: "backlog".to_string(),
                    position: -1,
                    title: "Open / Backlog".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-u-101".to_string(),
                    list_type: "assignee".to_string(),
                    position: 0,
                    title: "吴浩".to_string(),
                    color: Some("#2563eb".to_string()),
                    label_name: None,
                    milestone_id: None,
                    assignee_id: Some(101),
                },
                BoardList {
                    id: "list-u-102".to_string(),
                    list_type: "assignee".to_string(),
                    position: 1,
                    title: "林晨".to_string(),
                    color: Some("#0891b2".to_string()),
                    label_name: None,
                    milestone_id: None,
                    assignee_id: Some(102),
                },
                BoardList {
                    id: "list-u-103".to_string(),
                    list_type: "assignee".to_string(),
                    position: 2,
                    title: "陈思远".to_string(),
                    color: Some("#7c3aed".to_string()),
                    label_name: None,
                    milestone_id: None,
                    assignee_id: Some(103),
                },
            ],
        };

        let bidmind_issues = vec![
            IssueItem {
                id: 5001,
                iid: 142,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "修复标书长文档分块抽取偶发超时与 Token 截断".to_string(),
                description: "## 问题现象\n上传超过 180 页的 PDF 招标文件时，条款解析队列在 45s 后触发上游网关超时。\n\n## 预期目标\n1. 引入流式分块并行抽取（batch=8）\n2. 失败分块自动指数退避重试\n3. 补充单测与压测基线\n\n![超时日志截图](/uploads/demo/timeout-trace.png)".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("进行中", "#2563eb"), lbl("bug", "#dc2626"), lbl("AI引擎", "#db2777"), lbl("P0", "#e11d48")],
                assignees: vec![user_ahao.clone()],
                author: Some(user_zhou.clone()),
                milestone: Some(ms_v24.clone()),
                time_stats: TimeStats {
                    time_estimate: 14400,
                    total_time_spent: 0,
                    human_time_estimate: Some("4h".to_string()),
                    human_total_time_spent: None,
                },
                user_notes_count: 2,
                merge_requests_count: 1,
                web_url: "http://10.52.3.188/ai/bidmind/-/issues/142".to_string(),
                created_at: "2026-12-22T02:10:00Z".to_string(),
                updated_at: "2026-12-27T07:40:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: true,
                todo_id: Some(9001),
            },
            IssueItem {
                id: 5002,
                iid: 145,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "合规条款对比页新增差异高亮与原文锚点定位".to_string(),
                description: "前端双栏对比视图支持点击风险点直接滚动到左侧原文页码，并用浅琥珀色高亮对应段落。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("进行中", "#2563eb"), lbl("前端", "#0891b2"), lbl("P1", "#ea580c")],
                assignees: vec![user_lin.clone()],
                author: Some(user_ahao.clone()),
                milestone: Some(ms_v24.clone()),
                time_stats: TimeStats {
                    time_estimate: 10800,
                    total_time_spent: 5400,
                    human_time_estimate: Some("3h".to_string()),
                    human_total_time_spent: Some("1h 30m".to_string()),
                },
                user_notes_count: 1,
                merge_requests_count: 1,
                web_url: "http://10.52.3.188/ai/bidmind/-/issues/145".to_string(),
                created_at: "2026-12-23T03:00:00Z".to_string(),
                updated_at: "2026-12-27T06:20:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            IssueItem {
                id: 5003,
                iid: 148,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "资质证书 OCR 有效期自动核验规则引擎".to_string(),
                description: "抽取营业执照、ISO 认证等扫描件截止日期，对比开标日期自动标记过期高风险项。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("进行中", "#2563eb"), lbl("后端", "#7c3aed"), lbl("AI引擎", "#db2777")],
                assignees: vec![user_ahao.clone()],
                author: Some(user_ahao.clone()),
                milestone: Some(ms_v24.clone()),
                time_stats: TimeStats::default(),
                user_notes_count: 0,
                merge_requests_count: 0,
                web_url: "http://10.52.3.188/ai/bidmind/-/issues/148".to_string(),
                created_at: "2026-12-24T01:30:00Z".to_string(),
                updated_at: "2026-12-27T08:05:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            IssueItem {
                id: 5004,
                iid: 139,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "导出 Word 审查报告支持自定义公司页眉与风险汇总表".to_string(),
                description: "客户要求导出的 docx 报告首页包含高/中/低风险统计表与对应条款页码索引。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("验收中", "#d97706"), lbl("后端", "#7c3aed")],
                assignees: vec![user_ahao.clone()],
                author: Some(user_zhou.clone()),
                milestone: Some(ms_v24.clone()),
                time_stats: TimeStats {
                    time_estimate: 7200,
                    total_time_spent: 0,
                    human_time_estimate: Some("2h".to_string()),
                    human_total_time_spent: None,
                },
                user_notes_count: 1,
                merge_requests_count: 1,
                web_url: "http://10.52.3.188/ai/bidmind/-/issues/139".to_string(),
                created_at: "2026-12-21T04:00:00Z".to_string(),
                updated_at: "2026-12-26T10:15:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            IssueItem {
                id: 5005,
                iid: 140,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "多租户权限隔离：项目成员不可跨部门检索历史标书".to_string(),
                description: "向量检索与全文索引层补齐 `org_id` 强制过滤条件，杜绝跨租户召回。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("验收中", "#d97706"), lbl("后端", "#7c3aed"), lbl("P0", "#e11d48")],
                assignees: vec![user_chen.clone()],
                author: Some(user_ahao.clone()),
                milestone: Some(ms_v24.clone()),
                time_stats: TimeStats {
                    time_estimate: 10800,
                    total_time_spent: 0,
                    human_time_estimate: Some("3h".to_string()),
                    human_total_time_spent: None,
                },
                user_notes_count: 2,
                merge_requests_count: 1,
                web_url: "http://10.52.3.188/ai/bidmind/-/issues/140".to_string(),
                created_at: "2026-12-21T07:30:00Z".to_string(),
                updated_at: "2026-12-26T15:00:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: true,
                todo_id: Some(9002),
            },
            IssueItem {
                id: 5006,
                iid: 150,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "支持批量上传 10 份投标文件并排队生成对比矩阵".to_string(),
                description: "招采评审场景需要一次上传多家投标人文件并输出横向打分矩阵。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("排期中", "#64748b"), lbl("前端", "#0891b2"), lbl("AI引擎", "#db2777")],
                assignees: vec![user_ahao.clone()],
                author: Some(user_zhou.clone()),
                milestone: Some(ms_v25.clone()),
                time_stats: TimeStats::default(),
                user_notes_count: 0,
                merge_requests_count: 0,
                web_url: "http://10.52.3.188/ai/bidmind/-/issues/150".to_string(),
                created_at: "2026-12-25T03:00:00Z".to_string(),
                updated_at: "2026-12-25T03:00:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            IssueItem {
                id: 5007,
                iid: 151,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "接入模型推理成本看板（按项目/用户统计 Token 消耗）".to_string(),
                description: "记录每次任务 Prompt/Completion Token 与模型单价，在管理后台展示周趋势图。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("排期中", "#64748b"), lbl("后端", "#7c3aed")],
                assignees: vec![user_chen.clone()],
                author: Some(user_ahao.clone()),
                milestone: Some(ms_v25.clone()),
                time_stats: TimeStats::default(),
                user_notes_count: 0,
                merge_requests_count: 0,
                web_url: "http://10.52.3.188/ai/bidmind/-/issues/151".to_string(),
                created_at: "2026-12-25T09:00:00Z".to_string(),
                updated_at: "2026-12-25T09:00:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            IssueItem {
                id: 5008,
                iid: 134,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "招标文件废标条款识别准确率优化至 96%+".to_string(),
                description: "补充 42 条行业常见废标红线 Few-Shot 与二次交叉校验提示词，评测集 F1 提升 7.4%。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("已完成", "#16a34a"), lbl("AI引擎", "#db2777"), lbl("P0", "#e11d48")],
                assignees: vec![user_ahao.clone()],
                author: Some(user_ahao.clone()),
                milestone: Some(ms_v24.clone()),
                time_stats: TimeStats {
                    time_estimate: 14400,
                    total_time_spent: 12600,
                    human_time_estimate: Some("4h".to_string()),
                    human_total_time_spent: Some("3h 30m".to_string()),
                },
                user_notes_count: 3,
                merge_requests_count: 1,
                web_url: "http://10.52.3.188/ai/bidmind/-/issues/134".to_string(),
                created_at: "2026-12-19T02:00:00Z".to_string(),
                updated_at: "2026-12-24T11:20:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            IssueItem {
                id: 5009,
                iid: 135,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "修复暗色模式下 PDF 预览工具栏对比度偏低问题".to_string(),
                description: "调整工具栏按钮描边与毛玻璃不透明度，保证 WCAG AA 对比度。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("已完成", "#16a34a"), lbl("前端", "#0891b2"), lbl("bug", "#dc2626")],
                assignees: vec![user_lin.clone()],
                author: Some(user_zhou.clone()),
                milestone: Some(ms_v24.clone()),
                time_stats: TimeStats {
                    time_estimate: 3600,
                    total_time_spent: 0,
                    human_time_estimate: Some("1h".to_string()),
                    human_total_time_spent: None,
                },
                user_notes_count: 1,
                merge_requests_count: 1,
                web_url: "http://10.52.3.188/ai/bidmind/-/issues/135".to_string(),
                created_at: "2026-12-20T06:00:00Z".to_string(),
                updated_at: "2026-12-25T05:30:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            IssueItem {
                id: 5010,
                iid: 130,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "升级 PostgreSQL pgvector 索引至 HNSW 提速 4 倍".to_string(),
                description: "迁移 IVFFlat 至 HNSW 并验证召回率与查询 P95 延迟。".to_string(),
                state: "closed".to_string(),
                labels: vec![lbl("后端", "#7c3aed")],
                assignees: vec![user_ahao.clone()],
                author: Some(user_ahao.clone()),
                milestone: Some(ms_v24.clone()),
                time_stats: TimeStats {
                    time_estimate: 7200,
                    total_time_spent: 7200,
                    human_time_estimate: Some("2h".to_string()),
                    human_total_time_spent: Some("2h".to_string()),
                },
                user_notes_count: 2,
                merge_requests_count: 1,
                web_url: "http://10.52.3.188/ai/bidmind/-/issues/130".to_string(),
                created_at: "2026-12-18T03:00:00Z".to_string(),
                updated_at: "2026-12-23T09:10:00Z".to_string(),
                closed_at: Some("2026-12-23T09:10:00Z".to_string()),
                has_mention_for_me: false,
                todo_id: None,
            },
        ];

        let bidmind_mrs = vec![
            MergeRequestItem {
                id: 6001,
                iid: 88,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "fix(parser): PDF 长文档流式并发分块与超时重试".to_string(),
                description: "对应 #142，重构 PDF 文本分块管线，引入并发度限制与单块退避重试。".to_string(),
                state: "opened".to_string(),
                source_branch: "fix/issue-142".to_string(),
                target_branch: "develop".to_string(),
                author: Some(user_ahao.clone()),
                assignees: vec![user_ahao.clone()],
                reviewers: vec![user_chen.clone()],
                labels: vec![lbl("ai-review::ready-for-human", "#0E8A16"), lbl("AI引擎", "#db2777")],
                review_labels: vec![lbl("ai-review::ready-for-human", "#0E8A16")],
                pipeline_status: Some("success".to_string()),
                has_conflicts: false,
                draft: false,
                user_notes_count: 2,
                changes_count: Some("11".to_string()),
                web_url: "http://10.52.3.188/ai/bidmind/-/merge_requests/88".to_string(),
                created_at: "2026-12-26T11:00:00Z".to_string(),
                updated_at: "2026-12-27T07:30:00Z".to_string(),
                merged_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            MergeRequestItem {
                id: 6002,
                iid: 89,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "feat(auth): 向量召回与全文搜索强制租户隔离".to_string(),
                description: "对应 #140，所有查询拦截器强制注入 `org_id`，新增跨租户集成测试。".to_string(),
                state: "opened".to_string(),
                source_branch: "feat/issue-140-tenant-guard".to_string(),
                target_branch: "develop".to_string(),
                author: Some(user_chen.clone()),
                assignees: vec![user_chen.clone()],
                reviewers: vec![user_ahao.clone()],
                labels: vec![lbl("ai-review::changes-requested", "#D73A4A"), lbl("后端", "#7c3aed")],
                review_labels: vec![lbl("ai-review::changes-requested", "#D73A4A")],
                pipeline_status: Some("failed".to_string()),
                has_conflicts: false,
                draft: false,
                user_notes_count: 4,
                changes_count: Some("18".to_string()),
                web_url: "http://10.52.3.188/ai/bidmind/-/merge_requests/89".to_string(),
                created_at: "2026-12-25T14:00:00Z".to_string(),
                updated_at: "2026-12-27T06:50:00Z".to_string(),
                merged_at: None,
                has_mention_for_me: true,
                todo_id: Some(9003),
            },
            MergeRequestItem {
                id: 6003,
                iid: 90,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "feat(ui): 合规条款差异高亮与原文页码联动定位".to_string(),
                description: "对应 #145，新增 PDF 锚点高亮浮层与键盘上下跳转快捷键。".to_string(),
                state: "opened".to_string(),
                source_branch: "feat/issue-145-anchor-highlight".to_string(),
                target_branch: "develop".to_string(),
                author: Some(user_lin.clone()),
                assignees: vec![user_lin.clone()],
                reviewers: vec![user_ahao.clone()],
                labels: vec![lbl("ai-review::needs-human", "#FBCA04"), lbl("前端", "#0891b2")],
                review_labels: vec![lbl("ai-review::needs-human", "#FBCA04")],
                pipeline_status: Some("success".to_string()),
                has_conflicts: true,
                draft: false,
                user_notes_count: 1,
                changes_count: Some("9".to_string()),
                web_url: "http://10.52.3.188/ai/bidmind/-/merge_requests/90".to_string(),
                created_at: "2026-12-26T08:00:00Z".to_string(),
                updated_at: "2026-12-27T05:10:00Z".to_string(),
                merged_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            MergeRequestItem {
                id: 6004,
                iid: 86,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "feat(export): 支持企业自定义 Word 页眉与风险汇总首页".to_string(),
                description: "对应 #139，支持上传页眉 Logo 并自动统计高中低风险。".to_string(),
                state: "opened".to_string(),
                source_branch: "feat/issue-139".to_string(),
                target_branch: "develop".to_string(),
                author: Some(user_ahao.clone()),
                assignees: vec![user_ahao.clone()],
                reviewers: vec![user_zhou.clone()],
                labels: vec![lbl("ai-review-running", "#6366F1"), lbl("后端", "#7c3aed")],
                review_labels: vec![lbl("ai-review-running", "#6366F1")],
                pipeline_status: Some("running".to_string()),
                has_conflicts: false,
                draft: false,
                user_notes_count: 1,
                changes_count: Some("14".to_string()),
                web_url: "http://10.52.3.188/ai/bidmind/-/merge_requests/86".to_string(),
                created_at: "2026-12-26T04:00:00Z".to_string(),
                updated_at: "2026-12-26T16:40:00Z".to_string(),
                merged_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            MergeRequestItem {
                id: 6005,
                iid: 91,
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                remote_project_id: 2048,
                project_name: "bidmind".to_string(),
                title: "Draft: 资质证书有效期 OCR 校验规则引擎初版".to_string(),
                description: "WIP 对应 #148，先验证扫描件日期抽取精度。".to_string(),
                state: "opened".to_string(),
                source_branch: "feat/issue-148".to_string(),
                target_branch: "develop".to_string(),
                author: Some(user_ahao.clone()),
                assignees: vec![user_ahao.clone()],
                reviewers: vec![],
                labels: vec![lbl("ai-review::needed", "#1F75CB"), lbl("AI引擎", "#db2777")],
                review_labels: vec![lbl("ai-review::needed", "#1F75CB")],
                pipeline_status: Some("success".to_string()),
                has_conflicts: false,
                draft: true,
                user_notes_count: 0,
                changes_count: Some("6".to_string()),
                web_url: "http://10.52.3.188/ai/bidmind/-/merge_requests/91".to_string(),
                created_at: "2026-12-27T02:00:00Z".to_string(),
                updated_at: "2026-12-27T07:55:00Z".to_string(),
                merged_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
        ];

        let bidmind_snapshot = ProjectSnapshot {
            project_id: DEMO_PROJECT_BIDMIND.to_string(),
            synced_at: Utc::now().to_rfc3339(),
            offline: false,
            error_message: None,
            boards: vec![bidmind_board, bidmind_assignee_board],
            active_board_id: Some(1001),
            issues: bidmind_issues,
            merge_requests: bidmind_mrs,
            milestones: vec![ms_v24, ms_v25],
            members: vec![
                user_ahao.clone(),
                user_lin.clone(),
                user_chen.clone(),
                user_zhou.clone(),
            ],
            labels: bidmind_labels,
        };

        // Project 2: review-agent (Participant, Scoped-label board)
        let review_labels_catalog = vec![
            lbl("status::todo", "#64748b"),
            lbl("status::doing", "#2563eb"),
            lbl("status::review", "#d97706"),
            lbl("status::done", "#16a34a"),
            lbl("skill", "#7c3aed"),
            lbl("bug", "#dc2626"),
            lbl("ai-review::needed", "#1F75CB"),
            lbl("ai-review::ready-for-human", "#0E8A16"),
        ];
        let review_board = BoardInfo {
            id: 2001,
            name: "Scoped 状态看板".to_string(),
            hide_backlog_list: false,
            hide_closed_list: false,
            lists: vec![
                BoardList {
                    id: "backlog".to_string(),
                    list_type: "backlog".to_string(),
                    position: -1,
                    title: "Open / Backlog".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-ra-1".to_string(),
                    list_type: "label".to_string(),
                    position: 0,
                    title: "status::todo".to_string(),
                    color: Some("#64748b".to_string()),
                    label_name: Some("status::todo".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-ra-2".to_string(),
                    list_type: "label".to_string(),
                    position: 1,
                    title: "status::doing".to_string(),
                    color: Some("#2563eb".to_string()),
                    label_name: Some("status::doing".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-ra-3".to_string(),
                    list_type: "label".to_string(),
                    position: 2,
                    title: "status::review".to_string(),
                    color: Some("#d97706".to_string()),
                    label_name: Some("status::review".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "list-ra-4".to_string(),
                    list_type: "label".to_string(),
                    position: 3,
                    title: "status::done".to_string(),
                    color: Some("#16a34a".to_string()),
                    label_name: Some("status::done".to_string()),
                    milestone_id: None,
                    assignee_id: None,
                },
                BoardList {
                    id: "closed".to_string(),
                    list_type: "closed".to_string(),
                    position: 9999,
                    title: "Closed".to_string(),
                    color: None,
                    label_name: None,
                    milestone_id: None,
                    assignee_id: None,
                },
            ],
        };

        let review_issues = vec![
            IssueItem {
                id: 7001,
                iid: 21,
                project_id: DEMO_PROJECT_REVIEW_AGENT.to_string(),
                remote_project_id: 3096,
                project_name: "review-agent".to_string(),
                title: "自动审核完成后回写 GitLab MR ai-review* 标签".to_string(),
                description: "根据模型审查结论自动切换 `ai-review::ready-for-human` 或 `ai-review::changes-requested`，并保留历史审计评论。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("status::doing", "#2563eb"), lbl("skill", "#7c3aed")],
                assignees: vec![user_ahao.clone()],
                author: Some(user_chen.clone()),
                milestone: None,
                time_stats: TimeStats::default(),
                user_notes_count: 1,
                merge_requests_count: 1,
                web_url: "http://10.52.3.188/ai/review-agent/-/issues/21".to_string(),
                created_at: "2026-12-24T04:00:00Z".to_string(),
                updated_at: "2026-12-27T07:10:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: true,
                todo_id: Some(9004),
            },
            IssueItem {
                id: 7002,
                iid: 22,
                project_id: DEMO_PROJECT_REVIEW_AGENT.to_string(),
                remote_project_id: 3096,
                project_name: "review-agent".to_string(),
                title: "忽略 lockfile 与自动生成代码减少无意义审核评论".to_string(),
                description: "过滤 `Cargo.lock`、`pnpm-lock.yaml` 和 `*.pb.go` diff。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("status::review", "#d97706"), lbl("skill", "#7c3aed")],
                assignees: vec![user_ahao.clone()],
                author: Some(user_ahao.clone()),
                milestone: None,
                time_stats: TimeStats {
                    time_estimate: 3600,
                    total_time_spent: 2700,
                    human_time_estimate: Some("1h".to_string()),
                    human_total_time_spent: Some("45m".to_string()),
                },
                user_notes_count: 0,
                merge_requests_count: 1,
                web_url: "http://10.52.3.188/ai/review-agent/-/issues/22".to_string(),
                created_at: "2026-12-23T06:00:00Z".to_string(),
                updated_at: "2026-12-26T12:00:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            IssueItem {
                id: 7003,
                iid: 23,
                project_id: DEMO_PROJECT_REVIEW_AGENT.to_string(),
                remote_project_id: 3096,
                project_name: "review-agent".to_string(),
                title: "支持按语言加载自定义安全检查清单".to_string(),
                description: "针对 Rust/TypeScript/Python 仓库加载对应的安全规则集。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("status::todo", "#64748b"), lbl("skill", "#7c3aed")],
                assignees: vec![user_lin.clone()],
                author: Some(user_chen.clone()),
                milestone: None,
                time_stats: TimeStats::default(),
                user_notes_count: 0,
                merge_requests_count: 0,
                web_url: "http://10.52.3.188/ai/review-agent/-/issues/23".to_string(),
                created_at: "2026-12-25T08:00:00Z".to_string(),
                updated_at: "2026-12-25T08:00:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            IssueItem {
                id: 7004,
                iid: 19,
                project_id: DEMO_PROJECT_REVIEW_AGENT.to_string(),
                remote_project_id: 3096,
                project_name: "review-agent".to_string(),
                title: "修复大 MR diff 分片超出上下文窗口导致审核中止".to_string(),
                description: "按文件维度优先评审业务代码并在摘要页给出覆盖率统计。".to_string(),
                state: "opened".to_string(),
                labels: vec![lbl("status::done", "#16a34a"), lbl("bug", "#dc2626")],
                assignees: vec![user_ahao.clone()],
                author: Some(user_ahao.clone()),
                milestone: None,
                time_stats: TimeStats {
                    time_estimate: 5400,
                    total_time_spent: 5400,
                    human_time_estimate: Some("1h 30m".to_string()),
                    human_total_time_spent: Some("1h 30m".to_string()),
                },
                user_notes_count: 1,
                merge_requests_count: 1,
                web_url: "http://10.52.3.188/ai/review-agent/-/issues/19".to_string(),
                created_at: "2026-12-21T09:00:00Z".to_string(),
                updated_at: "2026-12-25T11:30:00Z".to_string(),
                closed_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
        ];

        let review_mrs = vec![
            MergeRequestItem {
                id: 8001,
                iid: 15,
                project_id: DEMO_PROJECT_REVIEW_AGENT.to_string(),
                remote_project_id: 3096,
                project_name: "review-agent".to_string(),
                title: "feat: 审核完成自动打标 ai-review* 并写回行内建议".to_string(),
                description: "对应 #21，支持 Scoped 标签原子切换。".to_string(),
                state: "opened".to_string(),
                source_branch: "feat/issue-21".to_string(),
                target_branch: "main".to_string(),
                author: Some(user_ahao.clone()),
                assignees: vec![user_ahao.clone()],
                reviewers: vec![user_chen.clone()],
                labels: vec![lbl("ai-review::needed", "#1F75CB"), lbl("skill", "#7c3aed")],
                review_labels: vec![lbl("ai-review::needed", "#1F75CB")],
                pipeline_status: Some("success".to_string()),
                has_conflicts: false,
                draft: false,
                user_notes_count: 1,
                changes_count: Some("7".to_string()),
                web_url: "http://10.52.3.188/ai/review-agent/-/merge_requests/15".to_string(),
                created_at: "2026-12-26T07:00:00Z".to_string(),
                updated_at: "2026-12-27T07:00:00Z".to_string(),
                merged_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
            MergeRequestItem {
                id: 8002,
                iid: 14,
                project_id: DEMO_PROJECT_REVIEW_AGENT.to_string(),
                remote_project_id: 3096,
                project_name: "review-agent".to_string(),
                title: "chore: 默认忽略 lockfile 与生成文件 diff".to_string(),
                description: "对应 #22，显著降低误报与 Token 消耗。".to_string(),
                state: "opened".to_string(),
                source_branch: "feat/issue-22".to_string(),
                target_branch: "main".to_string(),
                author: Some(user_ahao.clone()),
                assignees: vec![user_ahao.clone()],
                reviewers: vec![user_lin.clone()],
                labels: vec![lbl("ai-review::ready-for-human", "#0E8A16")],
                review_labels: vec![lbl("ai-review::ready-for-human", "#0E8A16")],
                pipeline_status: Some("success".to_string()),
                has_conflicts: false,
                draft: false,
                user_notes_count: 0,
                changes_count: Some("3".to_string()),
                web_url: "http://10.52.3.188/ai/review-agent/-/merge_requests/14".to_string(),
                created_at: "2026-12-25T10:00:00Z".to_string(),
                updated_at: "2026-12-26T12:00:00Z".to_string(),
                merged_at: None,
                has_mention_for_me: false,
                todo_id: None,
            },
        ];

        let review_snapshot = ProjectSnapshot {
            project_id: DEMO_PROJECT_REVIEW_AGENT.to_string(),
            synced_at: Utc::now().to_rfc3339(),
            offline: false,
            error_message: None,
            boards: vec![review_board],
            active_board_id: Some(2001),
            issues: review_issues,
            merge_requests: review_mrs,
            milestones: vec![],
            members: vec![user_ahao.clone(), user_lin.clone(), user_chen.clone()],
            labels: review_labels_catalog,
        };

        let overview = OverviewSnapshot {
            synced_at: Utc::now().to_rfc3339(),
            todos: vec![
                TodoItem {
                    id: 9001,
                    account_id: DEMO_ACCOUNT_ID.to_string(),
                    project_id: Some(DEMO_PROJECT_BIDMIND.to_string()),
                    remote_project_id: 2048,
                    project_name: "bidmind".to_string(),
                    target_type: "Issue".to_string(),
                    target_iid: 142,
                    target_title: "修复标书长文档分块抽取偶发超时与 Token 截断".to_string(),
                    action_name: "mentioned".to_string(),
                    body: "@ahao 客户刚才又上传了一份 230 页的医疗招标文件，今天下班前能先上测试环境验证吗？".to_string(),
                    author: Some(user_zhou.clone()),
                    target_url: "http://10.52.3.188/ai/bidmind/-/issues/142".to_string(),
                    created_at: "2026-12-27T07:40:00Z".to_string(),
                },
                TodoItem {
                    id: 9003,
                    account_id: DEMO_ACCOUNT_ID.to_string(),
                    project_id: Some(DEMO_PROJECT_BIDMIND.to_string()),
                    remote_project_id: 2048,
                    project_name: "bidmind".to_string(),
                    target_type: "MergeRequest".to_string(),
                    target_iid: 89,
                    target_title: "feat(auth): 向量召回与全文搜索强制租户隔离".to_string(),
                    action_name: "review_requested".to_string(),
                    body: "@ahao 按审核意见补了 pgvector 过滤索引，CI 有一条旧夹具报错帮看下是否需要更新？".to_string(),
                    author: Some(user_chen.clone()),
                    target_url: "http://10.52.3.188/ai/bidmind/-/merge_requests/89".to_string(),
                    created_at: "2026-12-27T06:50:00Z".to_string(),
                },
                TodoItem {
                    id: 9004,
                    account_id: DEMO_ACCOUNT_ID.to_string(),
                    project_id: Some(DEMO_PROJECT_REVIEW_AGENT.to_string()),
                    remote_project_id: 3096,
                    project_name: "review-agent".to_string(),
                    target_type: "Issue".to_string(),
                    target_iid: 21,
                    target_title: "自动审核完成后回写 GitLab MR ai-review* 标签".to_string(),
                    action_name: "mentioned".to_string(),
                    body: "@ahao 标签前缀约定统一用 `ai-review` 对吧？我把 README 同步改一下。".to_string(),
                    author: Some(user_chen.clone()),
                    target_url: "http://10.52.3.188/ai/review-agent/-/issues/21".to_string(),
                    created_at: "2026-12-27T07:10:00Z".to_string(),
                },
                TodoItem {
                    id: 9002,
                    account_id: DEMO_ACCOUNT_ID.to_string(),
                    project_id: Some(DEMO_PROJECT_BIDMIND.to_string()),
                    remote_project_id: 2048,
                    project_name: "bidmind".to_string(),
                    target_type: "Issue".to_string(),
                    target_iid: 140,
                    target_title: "多租户权限隔离：项目成员不可跨部门检索历史标书".to_string(),
                    action_name: "mentioned".to_string(),
                    body: "@ahao 预发环境回归已通过，确认无问题就可以合入并验收。".to_string(),
                    author: Some(user_chen.clone()),
                    target_url: "http://10.52.3.188/ai/bidmind/-/issues/140".to_string(),
                    created_at: "2026-12-26T15:00:00Z".to_string(),
                },
            ],
            account_statuses: vec![AccountStatus {
                account_id: DEMO_ACCOUNT_ID.to_string(),
                account_name: account.name.clone(),
                offline: false,
                error_message: None,
            }],
        };

        let mut snapshots = HashMap::new();
        snapshots.insert(DEMO_PROJECT_BIDMIND.to_string(), bidmind_snapshot);
        snapshots.insert(DEMO_PROJECT_REVIEW_AGENT.to_string(), review_snapshot);

        let mut issue_notes = HashMap::new();
        issue_notes.insert(
            (DEMO_PROJECT_BIDMIND.to_string(), 142),
            vec![
                NoteItem {
                    id: 1,
                    body: "已复现，主要是 OCR 兜底路径串联调用导致整单超时，建议并发池化处理。".to_string(),
                    author: Some(user_ahao.clone()),
                    created_at: "2026-12-26T09:10:00Z".to_string(),
                    system: false,
                },
                NoteItem {
                    id: 2,
                    body: "@ahao 客户刚才又上传了一份 230 页的医疗招标文件，今天下班前能先上测试环境验证吗？".to_string(),
                    author: Some(user_zhou.clone()),
                    created_at: "2026-12-27T07:40:00Z".to_string(),
                    system: false,
                },
            ],
        );
        issue_notes.insert(
            (DEMO_PROJECT_REVIEW_AGENT.to_string(), 21),
            vec![NoteItem {
                id: 3,
                body: "@ahao 标签前缀约定统一用 `ai-review` 对吧？我把 README 同步改一下。".to_string(),
                author: Some(user_chen.clone()),
                created_at: "2026-12-27T07:10:00Z".to_string(),
                system: false,
            }],
        );

        let mut mr_notes = HashMap::new();
        mr_notes.insert(
            (DEMO_PROJECT_BIDMIND.to_string(), 89),
            vec![NoteItem {
                id: 10,
                body: "@ahao 按审核意见补了 pgvector 过滤索引，CI 有一条旧夹具报错帮看下是否需要更新？".to_string(),
                author: Some(user_chen),
                created_at: "2026-12-27T06:50:00Z".to_string(),
                system: false,
            }],
        );

        Self {
            accounts: vec![account],
            projects: vec![proj_bidmind, proj_review],
            overview,
            snapshots,
            issue_notes,
            mr_notes,
            next_note_id: 100,
        }
    }

    pub fn is_demo_id(id: &str) -> bool {
        id.starts_with("demo-")
    }

    pub fn get_overview(&self) -> OverviewSnapshot {
        self.overview.clone()
    }

    pub fn get_project_snapshot(&self, project_id: &str) -> Option<ProjectSnapshot> {
        self.snapshots.get(project_id).cloned()
    }

    pub fn get_issue_detail(&self, project_id: &str, issue_iid: u64) -> Result<IssueItem> {
        self.snapshots
            .get(project_id)
            .and_then(|s| s.issues.iter().find(|i| i.iid == issue_iid))
            .cloned()
            .ok_or_else(|| anyhow!("Demo Issue #{issue_iid} 不存在"))
    }

    pub fn get_mr_detail(&self, project_id: &str, mr_iid: u64) -> Result<MergeRequestItem> {
        self.snapshots
            .get(project_id)
            .and_then(|s| s.merge_requests.iter().find(|m| m.iid == mr_iid))
            .cloned()
            .ok_or_else(|| anyhow!("Demo MR !{mr_iid} 不存在"))
    }

    pub fn move_issue_column(
        &mut self,
        project_id: &str,
        issue_iid: u64,
        board_id: u64,
        from_list_id: &str,
        to_list_id: &str,
    ) -> Result<IssueItem> {
        let snap = self
            .snapshots
            .get_mut(project_id)
            .ok_or_else(|| anyhow!("Demo 项目不存在: {project_id}"))?;

        let board = snap
            .boards
            .iter()
            .find(|b| b.id == board_id)
            .or_else(|| snap.boards.first())
            .cloned()
            .ok_or_else(|| anyhow!("Demo 看板不存在: {board_id}"))?;
        let from_list = board
            .lists
            .iter()
            .find(|l| l.id == from_list_id)
            .ok_or_else(|| anyhow!("未找到源列: {from_list_id}"))?;
        let to_list = board
            .lists
            .iter()
            .find(|l| l.id == to_list_id)
            .ok_or_else(|| anyhow!("未找到目标列: {to_list_id}"))?;

        let labels_catalog = snap.labels.clone();
        let milestones = snap.milestones.clone();
        let members = snap.members.clone();

        let issue = snap
            .issues
            .iter_mut()
            .find(|i| i.iid == issue_iid)
            .ok_or_else(|| anyhow!("Demo Issue #{issue_iid} 不存在"))?;

        let mutation = compute_column_move_mutation(&board, issue, from_list, to_list)?;
        apply_mutation_to_issue(issue, &mutation, &labels_catalog, &milestones, &members);
        Ok(issue.clone())
    }

    pub fn reorder_issue(&mut self, req: &ReorderIssueRequest) -> Result<()> {
        let snap = self
            .snapshots
            .get_mut(&req.project_id)
            .ok_or_else(|| anyhow!("Demo 项目不存在: {}", req.project_id))?;
        if !crate::models::reorder_issue_in_vec(
            &mut snap.issues,
            req.issue_iid,
            req.move_after_id,
            req.move_before_id,
        ) {
            return Err(anyhow!("Demo Issue #{} 不存在", req.issue_iid));
        }
        Ok(())
    }

    pub fn update_issue_meta(&mut self, req: &UpdateIssueMetaRequest) -> Result<IssueItem> {
        let snap = self
            .snapshots
            .get_mut(&req.project_id)
            .ok_or_else(|| anyhow!("Demo 项目不存在: {}", req.project_id))?;
        let members = snap.members.clone();
        let milestones = snap.milestones.clone();
        let issue = snap
            .issues
            .iter_mut()
            .find(|i| i.iid == req.issue_iid)
            .ok_or_else(|| anyhow!("Demo Issue #{} 不存在", req.issue_iid))?;

        if let Some(aids) = &req.assignee_ids {
            issue.assignees = aids
                .iter()
                .filter_map(|aid| {
                    members
                        .iter()
                        .find(|u| u.id == *aid)
                        .or_else(|| issue.assignees.iter().find(|u| u.id == *aid))
                        .cloned()
                })
                .collect();
        }
        if let Some(mid) = req.milestone_id {
            if mid == 0 {
                issue.milestone = None;
            } else {
                issue.milestone = milestones.iter().find(|m| m.id == mid).cloned();
            }
        }
        let handed_off =
            req.assignee_ids.is_some() && !issue.assignees.iter().any(|u| u.id == 101);
        let remote_pid = issue.remote_project_id;
        if handed_off {
            issue.has_mention_for_me = false;
            issue.todo_id = None;
        }
        issue.updated_at = Utc::now().to_rfc3339();
        let result = issue.clone();
        if handed_off {
            self.overview.todos.retain(|t| {
                !(t.target_type == "Issue"
                    && t.target_iid == req.issue_iid
                    && t.remote_project_id == remote_pid)
            });
        }
        Ok(result)
    }

    pub fn get_issue_notes(&self, project_id: &str, issue_iid: u64) -> Vec<NoteItem> {
        self.issue_notes
            .get(&(project_id.to_string(), issue_iid))
            .cloned()
            .unwrap_or_default()
    }

    pub fn add_issue_note(&mut self, project_id: &str, issue_iid: u64, body: &str) -> NoteItem {
        let id = self.next_note_id;
        self.next_note_id += 1;
        let note = NoteItem {
            id,
            body: body.to_string(),
            author: Some(UserRef {
                id: 101,
                name: "吴浩".to_string(),
                username: "ahao".to_string(),
                avatar_url: None,
            }),
            created_at: Utc::now().to_rfc3339(),
            system: false,
        };
        self.issue_notes
            .entry((project_id.to_string(), issue_iid))
            .or_default()
            .push(note.clone());
        if let Some(snap) = self.snapshots.get_mut(project_id) {
            if let Some(issue) = snap.issues.iter_mut().find(|i| i.iid == issue_iid) {
                issue.user_notes_count += 1;
                issue.updated_at = Utc::now().to_rfc3339();
            }
        }
        note
    }

    pub fn get_mr_notes(&self, project_id: &str, mr_iid: u64) -> Vec<NoteItem> {
        self.mr_notes
            .get(&(project_id.to_string(), mr_iid))
            .cloned()
            .unwrap_or_default()
    }

    pub fn add_mr_note(&mut self, project_id: &str, mr_iid: u64, body: &str) -> NoteItem {
        let id = self.next_note_id;
        self.next_note_id += 1;
        let note = NoteItem {
            id,
            body: body.to_string(),
            author: Some(UserRef {
                id: 101,
                name: "吴浩".to_string(),
                username: "ahao".to_string(),
                avatar_url: None,
            }),
            created_at: Utc::now().to_rfc3339(),
            system: false,
        };
        self.mr_notes
            .entry((project_id.to_string(), mr_iid))
            .or_default()
            .push(note.clone());
        if let Some(snap) = self.snapshots.get_mut(project_id) {
            if let Some(mr) = snap.merge_requests.iter_mut().find(|m| m.iid == mr_iid) {
                mr.user_notes_count += 1;
                mr.updated_at = Utc::now().to_rfc3339();
            }
        }
        note
    }

    pub fn mark_todo_done(&mut self, todo_id: u64) {
        self.overview.todos.retain(|t| t.id != todo_id);
        for snap in self.snapshots.values_mut() {
            for issue in &mut snap.issues {
                if issue.todo_id == Some(todo_id) {
                    issue.todo_id = None;
                    issue.has_mention_for_me = false;
                }
            }
            for mr in &mut snap.merge_requests {
                if mr.todo_id == Some(todo_id) {
                    mr.todo_id = None;
                    mr.has_mention_for_me = false;
                }
            }
        }
    }

    pub fn add_spent_time(
        &mut self,
        project_id: &str,
        issue_iid: u64,
        duration: &str,
    ) -> Result<IssueItem> {
        let delta = time_tracker::parse_duration_to_seconds(duration)?;
        let snap = self
            .snapshots
            .get_mut(project_id)
            .ok_or_else(|| anyhow!("Demo 项目不存在: {project_id}"))?;
        let issue = snap
            .issues
            .iter_mut()
            .find(|i| i.iid == issue_iid)
            .ok_or_else(|| anyhow!("Demo Issue #{issue_iid} 不存在"))?;
        issue.time_stats.total_time_spent += delta;
        issue.time_stats.human_total_time_spent = Some(time_tracker::format_duration_label(
            issue.time_stats.total_time_spent,
        ));
        issue.updated_at = Utc::now().to_rfc3339();
        Ok(issue.clone())
    }

    pub fn estimate_issue_time(&self, project_id: &str, issue_iid: u64) -> TimeSuggestion {
        let est = self
            .snapshots
            .get(project_id)
            .and_then(|snap| snap.issues.iter().find(|i| i.iid == issue_iid))
            .map(|i| i.time_stats.time_estimate)
            .unwrap_or(0);
        time_tracker::suggest_issue_time(project_id, issue_iid, est)
    }

    pub fn merge_merge_request(
        &mut self,
        project_id: &str,
        mr_iid: u64,
    ) -> Result<MergeRequestItem> {
        let snap = self
            .snapshots
            .get_mut(project_id)
            .ok_or_else(|| anyhow!("Demo 项目不存在: {project_id}"))?;
        let mr = snap
            .merge_requests
            .iter_mut()
            .find(|m| m.iid == mr_iid)
            .ok_or_else(|| anyhow!("Demo MR !{mr_iid} 不存在"))?;
        if mr.state != "opened" {
            bail!("该 MR 已非开启状态");
        }
        if mr.draft {
            bail!("Draft MR 暂不可合并，请先取消 Draft 状态");
        }
        if mr.has_conflicts {
            bail!("该 MR 存在代码冲突，请先解决冲突后再合并");
        }
        let now = Utc::now().to_rfc3339();
        mr.state = "merged".to_string();
        mr.merged_at = Some(now.clone());
        mr.updated_at = now;
        let todo_to_clear = mr.todo_id.take();
        mr.has_mention_for_me = false;
        let result = mr.clone();
        if let Some(tid) = todo_to_clear {
            self.overview.todos.retain(|t| t.id != tid);
        }
        Ok(result)
    }

    pub fn request_mr_ai_review(
        &mut self,
        project_id: &str,
        mr_iid: u64,
    ) -> Result<MergeRequestItem> {
        let project = self
            .projects
            .iter()
            .find(|p| p.id == project_id)
            .cloned()
            .ok_or_else(|| anyhow!("Demo 项目不存在: {project_id}"))?;
        let snap = self
            .snapshots
            .get_mut(project_id)
            .ok_or_else(|| anyhow!("Demo 项目不存在: {project_id}"))?;
        let mr = snap
            .merge_requests
            .iter_mut()
            .find(|m| m.iid == mr_iid)
            .ok_or_else(|| anyhow!("Demo MR !{mr_iid} 不存在"))?;
        if mr.state != "opened" {
            bail!("仅支持对 Open 状态的 MR 请求 AI 审核");
        }
        let current_names: Vec<String> = mr.labels.iter().map(|l| l.name.clone()).collect();
        let (trigger, next_names) = compute_mr_request_review_labels(&current_names, &project);
        let mut catalog: HashMap<String, LabelInfo> = snap
            .labels
            .iter()
            .map(|l| (l.name.clone(), l.clone()))
            .collect();
        for l in &mr.labels {
            catalog.entry(l.name.clone()).or_insert_with(|| l.clone());
        }
        catalog.entry(trigger.clone()).or_insert_with(|| LabelInfo {
            name: trigger.clone(),
            color: "#1F75CB".to_string(),
            text_color: Some("#ffffff".to_string()),
        });
        mr.labels = next_names
            .into_iter()
            .map(|name| {
                catalog.get(&name).cloned().unwrap_or(LabelInfo {
                    name,
                    color: "#64748b".to_string(),
                    text_color: Some("#ffffff".to_string()),
                })
            })
            .collect();
        let stage_labels = project
            .review_stage_labels
            .as_ref()
            .map(|s| s.all_labels())
            .unwrap_or_default();
        mr.review_labels = mr
            .labels
            .iter()
            .filter(|l| {
                (!project.review_label_prefix.is_empty()
                    && l.name.starts_with(&project.review_label_prefix))
                    || project.review_labels.iter().any(|r| r == &l.name)
                    || stage_labels.iter().any(|s| s == &l.name)
            })
            .cloned()
            .collect();
        mr.updated_at = Utc::now().to_rfc3339();
        Ok(mr.clone())
    }

    pub fn collect_weekly_materials(
        &self,
        project_ids: &[String],
        start_date: &str,
        end_date: &str,
        perspective: &str,
        status_filters: Option<&std::collections::HashMap<String, Vec<String>>>,
    ) -> Vec<WeeklyMaterialItem> {
        let mut all_items = Vec::new();
        for (pid, snap) in &self.snapshots {
            if !project_ids.is_empty() && !project_ids.iter().any(|id| id == pid) {
                continue;
            }
            let active_board = snap
                .active_board_id
                .and_then(|bid| snap.boards.iter().find(|b| b.id == bid))
                .or_else(|| snap.boards.first());
            let done_labels = self
                .projects
                .iter()
                .find(|p| &p.id == pid)
                .map(|p| p.done_labels.as_slice())
                .unwrap_or(&[]);
            let allowed = status_filters
                .and_then(|m| m.get(pid))
                .map(|v| v.as_slice());
            all_items.extend(ai_runner::filter_weekly_materials(
                &snap.issues,
                start_date,
                end_date,
                perspective,
                Some(101),
                Some("ahao"),
                active_board,
                done_labels,
                allowed,
            ));
        }
        all_items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        all_items
    }

    pub fn proxy_demo_image(image_url: &str) -> String {
        let label = image_url.rsplit('/').next().unwrap_or("preview");
        let svg = format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="520" height="180" viewBox="0 0 520 180">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#e0f2fe"/>
      <stop offset="100%" stop-color="#f1f5f9"/>
    </linearGradient>
  </defs>
  <rect width="520" height="180" rx="12" fill="url(#g)" stroke="#cbd5e1"/>
  <text x="260" y="84" text-anchor="middle" font-family="-apple-system, sans-serif" font-size="16" font-weight="600" fill="#1e293b">Collie Demo GitLab 图片代理预览</text>
  <text x="260" y="112" text-anchor="middle" font-family="monospace" font-size="12" fill="#475569">{label}</text>
</svg>"##
        );
        let b64 = base64::engine::general_purpose::STANDARD.encode(svg.as_bytes());
        format!("data:image/svg+xml;base64,{b64}")
    }
}

impl Default for DemoStore {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demo_store_supports_stateful_drag_drop_notes_todos_and_spent_time() {
        let mut demo = DemoStore::new();
        let snap = demo.get_project_snapshot(DEMO_PROJECT_BIDMIND).unwrap();
        assert_eq!(snap.issues.len(), 10);
        assert_eq!(snap.merge_requests.len(), 5);

        // Move #142 from 进行中 -> 验收中
        let moved = demo
            .move_issue_column(DEMO_PROJECT_BIDMIND, 142, 1001, "list-doing", "list-qa")
            .unwrap();
        assert!(moved.labels.iter().any(|l| l.name == "验收中"));
        assert!(!moved.labels.iter().any(|l| l.name == "进行中"));
        assert!(moved.labels.iter().any(|l| l.name == "bug"));

        // Update assignees & milestone directly (handing off #142 away from me auto-clears todo 9001)
        assert!(demo.overview.todos.iter().any(|t| t.id == 9001));
        let reassigned = demo
            .update_issue_meta(&UpdateIssueMetaRequest {
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                issue_iid: 142,
                assignee_ids: Some(vec![102]),
                milestone_id: Some(250),
            })
            .unwrap();
        assert_eq!(reassigned.assignees.len(), 1);
        assert_eq!(reassigned.milestone.as_ref().map(|m| m.id), Some(250));
        assert!(!reassigned.has_mention_for_me);
        assert!(!demo.overview.todos.iter().any(|t| t.id == 9001));
        let cleared_ms = demo
            .update_issue_meta(&UpdateIssueMetaRequest {
                project_id: DEMO_PROJECT_BIDMIND.to_string(),
                issue_iid: 142,
                assignee_ids: None,
                milestone_id: Some(0),
            })
            .unwrap();
        assert!(cleared_ms.milestone.is_none());

        // Add spent time
        let timed = demo.add_spent_time(DEMO_PROJECT_BIDMIND, 142, "1h 30m").unwrap();
        assert_eq!(timed.time_stats.total_time_spent, 5400);
        assert_eq!(
            timed.time_stats.human_total_time_spent.as_deref(),
            Some("1h 30m")
        );

        // Mark todo done clears mention badge (using todo 9002 on #140)
        assert!(demo.overview.todos.iter().any(|t| t.id == 9002));
        demo.mark_todo_done(9002);
        assert!(!demo.overview.todos.iter().any(|t| t.id == 9002));
        let refreshed_issue = demo
            .get_project_snapshot(DEMO_PROJECT_BIDMIND)
            .unwrap()
            .issues
            .into_iter()
            .find(|i| i.iid == 140)
            .unwrap();
        assert!(!refreshed_issue.has_mention_for_me);

        // Add note
        let note = demo.add_issue_note(DEMO_PROJECT_BIDMIND, 142, "测试环境已验证通过");
        assert_eq!(note.body, "测试环境已验证通过");
        assert_eq!(demo.get_issue_notes(DEMO_PROJECT_BIDMIND, 142).len(), 3);

        // Request AI review on MR !91 (replaces terminal/process labels with ai-review::needed)
        let queued = demo.request_mr_ai_review(DEMO_PROJECT_BIDMIND, 91).unwrap();
        assert!(queued.labels.iter().any(|l| l.name == "ai-review::needed"));
        assert!(!queued
            .labels
            .iter()
            .any(|l| l.name == "ai-review::changes-requested"));

        // Merge MR (succeeds for clean open MR, rejects draft/conflict)
        assert!(demo.merge_merge_request(DEMO_PROJECT_BIDMIND, 91).is_err()); // draft
        assert!(demo.merge_merge_request(DEMO_PROJECT_BIDMIND, 90).is_err()); // conflict
        let merged = demo.merge_merge_request(DEMO_PROJECT_BIDMIND, 88).unwrap();
        assert_eq!(merged.state, "merged");
        assert!(merged.merged_at.is_some());

        // Weekly materials
        let materials = demo.collect_weekly_materials(
            &[DEMO_PROJECT_BIDMIND.to_string()],
            "2026-12-20",
            "2026-12-27",
            "personal",
            None,
        );
        assert!(!materials.is_empty());
    }
}
