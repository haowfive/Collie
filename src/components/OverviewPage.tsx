import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  GitBranch,
  GitPullRequest,
  Inbox,
  WifiOff,
} from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import type { IssueItem, MergeRequestItem, ProjectConfig } from "../types/collie";
import {
  findPrimaryListForIssue,
  formatRelativeTime,
  getMrReviewStageMeta,
  isIssueCompleted,
  isMissingActualTime,
  isMrRelevantToUser,
  shouldIncludeOverviewIssue,
  shouldIncludeOverviewMr,
} from "../utils/boardHelpers";
import { CollieMark, LabelChip, UserAvatar } from "./CollieMark";
import { SlidingSegmented, SlidingUnderlineTabs } from "./SlidingTabs";

type OverviewTab = "issues" | "todos" | "mrs";
type OverviewScope = "mine" | "all";

export function OverviewPage() {
  const [activeOverviewTab, setActiveOverviewTab] =
    useState<OverviewTab>("issues");
  const [overviewScope, setOverviewScope] = useState<OverviewScope>("mine");
  const settings = useCollieStore((s) => s.settings);
  const overview = useCollieStore((s) => s.overview);
  const snapshots = useCollieStore((s) => s.snapshots);

  const selectProject = useCollieStore((s) => s.selectProject);
  const openDetail = useCollieStore((s) => s.openDetail);
  const openTodoDetail = useCollieStore((s) => s.openTodoDetail);
  const syncActive = useCollieStore((s) => s.syncActive);
  const markTodoDone = useCollieStore((s) => s.markTodoDone);
  const setShowSettings = useCollieStore((s) => s.setShowSettings);
  const enableDemoMode = useCollieStore((s) => s.enableDemoMode);

  const enabledProjects = useMemo(
    () => (settings?.projects ?? []).filter((p) => p.enabled),
    [settings]
  );

  const accountsById = useMemo(
    () => new Map((settings?.accounts ?? []).map((a) => [a.id, a])),
    [settings]
  );

  const offlineAccounts = useMemo(
    () => (overview?.accountStatuses ?? []).filter((s) => s.offline),
    [overview]
  );

  const todos = overview?.todos ?? [];

  const issuesByProject = useMemo(() => {
    const groups: Array<{
      project: ProjectConfig;
      issues: Array<{
        issue: IssueItem;
        columnTitle: string | null;
        columnColor: string | null;
      }>;
    }> = [];

    for (const proj of enabledProjects) {
      const snap = snapshots[proj.id];
      if (!snap) continue;
      const acc = accountsById.get(proj.accountId);
      const board =
        snap.boards.find((b) => b.id === snap.activeBoardId) ??
        snap.boards[0] ??
        null;

      const matched = snap.issues
        .filter(
          (i) =>
            i.state === "opened" &&
            !isIssueCompleted(i, board, proj.doneLabels) &&
            shouldIncludeOverviewIssue(
              i,
              proj,
              overviewScope,
              acc?.userId,
              acc?.username
            )
        )
        .map((issue) => {
          const list = board ? findPrimaryListForIssue(board, issue) : null;
          return {
            issue,
            columnTitle: list?.title ?? null,
            columnColor: list?.color ?? null,
          };
        });

      if (matched.length > 0) {
        groups.push({ project: proj, issues: matched });
      }
    }
    return groups;
  }, [enabledProjects, snapshots, accountsById, overviewScope]);

  const issuesTotal = useMemo(
    () => issuesByProject.reduce((sum, g) => sum + g.issues.length, 0),
    [issuesByProject]
  );

  const visibleMrs = useMemo(() => {
    const list: Array<{
      mr: MergeRequestItem;
      project: ProjectConfig;
      reason: "mine" | "manager_review";
    }> = [];

    for (const proj of enabledProjects) {
      const snap = snapshots[proj.id];
      if (!snap) continue;
      const acc = accountsById.get(proj.accountId);

      for (const mr of snap.mergeRequests) {
        if (mr.state !== "opened") continue;
        if (
          !shouldIncludeOverviewMr(
            mr,
            proj,
            overviewScope,
            acc?.userId,
            acc?.username
          )
        ) {
          continue;
        }
        const isMine = isMrRelevantToUser(mr, acc?.userId, acc?.username);
        list.push({
          mr,
          project: proj,
          reason: isMine ? "mine" : "manager_review",
        });
      }
    }
    return list.sort((a, b) => b.mr.updatedAt.localeCompare(a.mr.updatedAt));
  }, [enabledProjects, snapshots, accountsById, overviewScope]);

  const showOnboarding =
    Boolean(settings) &&
    (settings?.accounts.length ?? 0) === 0 &&
    !settings?.demoMode;

  if (showOnboarding) {
    return (
      <div
        className="h-full flex items-center justify-center px-8 py-12"
        style={{ background: "var(--collie-glass-subtle)" }}
      >
        <div className="glass-card rounded-2xl max-w-md w-full px-8 py-9 text-center space-y-5">
          <div
            className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
            style={{
              background: "var(--collie-accent-soft)",
              color: "var(--collie-accent)",
            }}
          >
            <CollieMark className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h1 className="text-[18px] font-semibold tracking-[-0.01em]">
              连接 GitLab 工作区
            </h1>
            <p
              className="text-[13.5px] leading-[1.6]"
              style={{ color: "var(--collie-text-secondary)" }}
            >
              原样同步多项目看板与 MR 审核状态，随时管理进度、评审合并与周报汇总。
            </p>
          </div>
          <div className="pt-1 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="glass-btn-primary h-9 px-5 rounded-xl text-[13.5px] font-medium"
            >
              配置 GitLab 账号
            </button>
            <button
              type="button"
              onClick={() => void enableDemoMode()}
              className="glass-pill h-9 px-5 rounded-xl text-[13.5px] font-medium"
            >
              开启演示模式
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Crisp White Header Bar: KPI Tabs + Scope Switcher */}
      <div
        className="shrink-0 border-b"
        style={{
          background: "var(--collie-shell-bg)",
          borderColor: "var(--collie-border)",
        }}
      >
        <div className="max-w-5xl w-full mx-auto px-8 pt-5">
          {/* Offline Account Banners */}
          {offlineAccounts.length > 0 && (
            <div className="space-y-2 mb-4">
              {offlineAccounts.map((acc) => (
                <div
                  key={acc.accountId}
                  className="rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-[13px]"
                  style={{
                    background: "var(--collie-warning-soft)",
                    color: "var(--collie-warning)",
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <WifiOff className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                    <span className="font-semibold shrink-0">
                      {acc.accountName}
                    </span>
                    <span className="shrink-0">
                      暂不可用，当前显示上次缓存
                    </span>
                    {acc.errorMessage && (
                      <span className="truncate opacity-80">
                        （{acc.errorMessage}）
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void syncActive(true)}
                    className="h-7 px-2.5 rounded-lg text-[12px] font-medium shrink-0 transition-opacity hover:opacity-80"
                    style={{
                      background: "var(--collie-glass-strong)",
                      color: "var(--collie-text-primary)",
                    }}
                  >
                    重试
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Switchable KPI Tab Strip + Sliding Scope Segmented */}
          <div className="flex items-end justify-between gap-4">
            <SlidingUnderlineTabs
              value={activeOverviewTab}
              onChange={setActiveOverviewTab}
              insetX={10}
              className="gap-1.5"
              items={(
                [
                  {
                    id: "issues" as const,
                    label:
                      overviewScope === "mine" ? "我的进行中" : "全部进行中",
                    count: issuesTotal,
                    dotColor: null,
                  },
                  {
                    id: "todos" as const,
                    label: "待回应",
                    count: todos.length,
                    dotColor: todos.length > 0 ? "var(--collie-danger)" : null,
                  },
                  {
                    id: "mrs" as const,
                    label: overviewScope === "mine" ? "我的 MR" : "全部 MR",
                    count: visibleMrs.length,
                    dotColor: null,
                  },
                ] as const
              ).map((tab) => {
                const active = activeOverviewTab === tab.id;
                return {
                  value: tab.id,
                  className:
                    "px-4 pt-2 pb-3.5 rounded-t-xl text-left min-w-[126px] hover:bg-[var(--collie-glass-subtle)]",
                  content: (
                    <>
                      <div className="text-[12.5px] flex items-center gap-1.5 mb-1">
                        <span
                          className={active ? "font-semibold" : "font-medium"}
                        >
                          {tab.label}
                        </span>
                        {tab.dotColor && (
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ background: tab.dotColor }}
                          />
                        )}
                      </div>
                      <div
                        className="text-[24px] font-semibold leading-none tabular-nums tracking-[-0.02em] transition-colors duration-150"
                        style={{
                          color: active
                            ? "var(--collie-accent-text)"
                            : "var(--collie-text-primary)",
                        }}
                      >
                        {tab.count}
                      </div>
                    </>
                  ),
                };
              })}
            />

            <div className="pb-3.5 flex items-center gap-3 shrink-0">
              {overview?.syncedAt && (
                <span className="collie-mono-meta shrink-0">
                  同步于 {formatRelativeTime(overview.syncedAt)}
                </span>
              )}
              <SlidingSegmented
                value={overviewScope}
                onChange={setOverviewScope}
                size="sm"
                options={[
                  { value: "mine", label: "我的" },
                  { value: "all", label: "全部" },
                ]}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Calm Paper-Grey Scrollable Canvas with Crisp White Cards */}
      <div
        className="flex-1 min-h-0 overflow-y-auto collie-scroll"
        style={{ background: "var(--collie-glass-subtle)" }}
      >
        <div className="max-w-5xl mx-auto px-8 py-6">
          {activeOverviewTab === "todos" && (
            <section>
              {todos.length === 0 ? (
                <EmptyOverviewState
                  icon={<Inbox className="w-5 h-5" strokeWidth={1.6} />}
                  title="暂无待回应消息"
                  description="被 @ 提及、指派任务或请求审核时会汇总在这里。"
                />
              ) : (
                <div className="space-y-2.5">
                  {todos.map((todo) => {
                    const actionBadge =
                      todo.actionName === "review_requested"
                        ? {
                            label: "请求审核",
                            bg: "var(--collie-accent-soft)",
                            color: "var(--collie-accent-text)",
                          }
                        : todo.actionName === "assigned"
                          ? {
                              label: "指派给我",
                              bg: "var(--collie-success-soft)",
                              color: "var(--collie-success)",
                            }
                          : {
                              label: "提及 @我",
                              bg: "var(--collie-danger-soft)",
                              color: "var(--collie-danger)",
                            };
                    return (
                      <div
                        key={todo.id}
                        onClick={() => openTodoDetail(todo)}
                        className="glass-card rounded-xl px-5 py-4 flex items-start justify-between gap-4 cursor-pointer group"
                      >
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex items-center flex-wrap gap-2">
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-md text-[11.5px] font-semibold"
                              style={{
                                background: "var(--collie-glass-subtle)",
                                border: "1px solid var(--collie-border-strong)",
                                color: "var(--collie-text-primary)",
                              }}
                            >
                              {todo.projectName}
                            </span>
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium leading-none"
                              style={{
                                background: actionBadge.bg,
                                color: actionBadge.color,
                              }}
                            >
                              {actionBadge.label}
                            </span>
                            <span className="collie-mono-meta">
                              {todo.targetType === "MergeRequest" ? "!" : "#"}
                              {todo.targetIid} ·{" "}
                              {formatRelativeTime(todo.createdAt)}
                            </span>
                          </div>

                          <p className="text-[14px] font-semibold leading-[1.45] truncate">
                            {todo.targetTitle}
                          </p>

                          <div className="flex items-center gap-2 min-w-0">
                            {todo.author && (
                              <UserAvatar user={todo.author} size="xs" />
                            )}
                            <p
                              className="text-[13px] leading-[1.5] line-clamp-1 min-w-0"
                              style={{ color: "var(--collie-text-secondary)" }}
                            >
                              {todo.author ? `${todo.author.name}：` : ""}
                              {todo.body}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void markTodoDone(todo.accountId, todo.id);
                          }}
                          className="glass-pill h-7 px-2.5 rounded-lg text-[12px] font-medium shrink-0 inline-flex items-center gap-1 opacity-75 group-hover:opacity-100 transition-opacity"
                        >
                          <Check className="w-3.5 h-3.5" strokeWidth={1.7} />
                          已读
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {activeOverviewTab === "issues" && (
            <section>
              {issuesByProject.length === 0 ? (
                <EmptyOverviewState
                  icon={<CheckCircle2 className="w-5 h-5" strokeWidth={1.6} />}
                  title={
                    overviewScope === "mine"
                      ? "当前没有指派给你的进行中 Issue"
                      : "当前没有进行中的 Issue"
                  }
                  description={
                    overviewScope === "mine"
                      ? "可以切换到「全部」查看团队各项目的进展。"
                      : "所有启用项目的活跃任务都已完成。"
                  }
                />
              ) : (
                <div className="space-y-5">
                  {issuesByProject.map(({ project, issues }) => {
                    const accentColor =
                      project.role === "manager" ? "#4f46e5" : "#15803d";
                    return (
                      <div
                        key={project.id}
                        className="rounded-2xl border overflow-hidden"
                        style={{
                          background: "var(--collie-glass-strong)",
                          borderColor: "var(--collie-border)",
                          boxShadow: "var(--collie-shadow-sm)",
                        }}
                      >
                        {/* Project Group Header */}
                        <div
                          className="px-5 py-3.5 border-b flex items-center justify-between gap-3"
                          style={{
                            borderColor: "var(--collie-border)",
                            background: "var(--collie-shell-bg)",
                          }}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-[3px] h-4 rounded-full shrink-0"
                              style={{ background: accentColor }}
                            />
                            <h2
                              className="text-[14px] font-semibold tracking-[-0.01em] truncate"
                              style={{ color: "var(--collie-text-primary)" }}
                            >
                              {project.name}
                            </h2>
                            <span
                              className="collie-mono-meta !text-[11px] font-semibold px-2 py-[1px] rounded-full shrink-0"
                              style={{
                                background: "var(--collie-glass-subtle)",
                                border: "1px solid var(--collie-border-strong)",
                                color: "var(--collie-text-secondary)",
                              }}
                            >
                              {issues.length}
                            </span>
                            <span
                              className="text-[11px] font-medium px-1.5 py-0.5 rounded-md shrink-0"
                              style={{
                                background:
                                  project.role === "manager"
                                    ? "var(--collie-accent-soft)"
                                    : "var(--collie-success-soft)",
                                color:
                                  project.role === "manager"
                                    ? "var(--collie-accent-text)"
                                    : "var(--collie-success)",
                              }}
                            >
                              {project.role === "manager" ? "管理" : "参与"}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => selectProject(project.id, "board")}
                            className="collie-ghost h-7 px-2.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1 shrink-0"
                            style={{ color: "var(--collie-accent-text)" }}
                          >
                            进入看板
                            <ArrowUpRight
                              className="w-3.5 h-3.5"
                              strokeWidth={1.7}
                            />
                          </button>
                        </div>

                        {/* Project Issues Rows */}
                        <div
                          className="divide-y"
                          style={{ borderColor: "var(--collie-border)" }}
                        >
                          {issues.map(({ issue, columnTitle, columnColor }) => {
                            const missingTime = isMissingActualTime(issue);
                            return (
                              <div
                                key={`${project.id}-${issue.iid}`}
                                onClick={() =>
                                  openDetail({
                                    kind: "issue",
                                    projectId: project.id,
                                    iid: issue.iid,
                                    todoId: issue.todoId,
                                  })
                                }
                                className="px-5 py-3 flex items-center justify-between gap-4 cursor-pointer group transition-colors hover:bg-[var(--collie-glass-subtle)]"
                                style={{ borderColor: "var(--collie-border)" }}
                              >
                                <div className="min-w-0 flex items-center gap-2.5 flex-1">
                                  <span
                                    className="w-[7px] h-[7px] rounded-full shrink-0"
                                    style={{
                                      background: columnColor || "#64748b",
                                    }}
                                    title={columnTitle ?? "Open"}
                                  />
                                  <span className="collie-mono-meta shrink-0">
                                    #{issue.iid}
                                  </span>
                                  <span className="text-[13.5px] font-medium leading-[1.5] truncate">
                                    {issue.title}
                                  </span>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  {issue.hasMentionForMe && (
                                    <span
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium leading-none"
                                      style={{
                                        background: "var(--collie-danger-soft)",
                                        color: "var(--collie-danger)",
                                      }}
                                    >
                                      @我
                                    </span>
                                  )}
                                  {columnTitle && (
                                    <LabelChip
                                      label={{
                                        name: columnTitle,
                                        color: columnColor || "#64748b",
                                      }}
                                      compact
                                    />
                                  )}
                                  {missingTime && (
                                    <span
                                      className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-medium leading-none"
                                      style={{
                                        background:
                                          "var(--collie-warning-soft)",
                                        color: "var(--collie-warning)",
                                      }}
                                    >
                                      <span
                                        className="w-1.5 h-1.5 rounded-full"
                                        style={{
                                          background: "var(--collie-warning)",
                                        }}
                                      />
                                      缺工时
                                    </span>
                                  )}
                                  {project.role === "manager" && (
                                    <AssigneePill
                                      assignees={issue.assignees}
                                    />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {activeOverviewTab === "mrs" && (
            <section>
              {visibleMrs.length === 0 ? (
                <EmptyOverviewState
                  icon={<GitPullRequest className="w-5 h-5" strokeWidth={1.6} />}
                  title={
                    overviewScope === "mine"
                      ? "暂无与你相关的 Open MR"
                      : "暂无 Open MR"
                  }
                  description="所有启用项目的待合并请求都会在这里汇总展示。"
                />
              ) : (
                <div className="space-y-2.5">
                  {visibleMrs.map(({ mr, project, reason }) => {
                    const reviewStage = getMrReviewStageMeta(mr, project);
                    return (
                      <div
                        key={`${project.id}-${mr.iid}`}
                        onClick={() =>
                          openDetail({
                            kind: "mr",
                            projectId: project.id,
                            iid: mr.iid,
                            todoId: mr.todoId,
                          })
                        }
                        className="glass-card rounded-xl px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer"
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="collie-mono-meta shrink-0">
                              !{mr.iid}
                            </span>
                            {mr.draft && (
                              <span
                                className="px-1.5 py-0.5 rounded text-[10.5px] font-medium shrink-0"
                                style={{
                                  background: "var(--collie-glass-subtle)",
                                  border: "1px solid var(--collie-border-strong)",
                                  color: "var(--collie-text-secondary)",
                                }}
                              >
                                Draft
                              </span>
                            )}
                            <span className="text-[13.5px] font-semibold leading-[1.45] truncate">
                              {mr.title}
                            </span>
                          </div>

                          <div className="flex items-center flex-wrap gap-2">
                            <span
                              className="inline-flex items-center px-1.5 py-[1.5px] rounded text-[11px] font-semibold"
                              style={{
                                background: "var(--collie-glass-subtle)",
                                border: "1px solid var(--collie-border-strong)",
                                color: "var(--collie-text-primary)",
                              }}
                            >
                              {project.name}
                            </span>
                            {reason === "manager_review" && (
                              <span
                                className="px-1.5 py-0.5 rounded text-[11px] font-medium leading-none"
                                style={{
                                  background: "var(--collie-accent-soft)",
                                  color: "var(--collie-accent-text)",
                                }}
                              >
                                待把关
                              </span>
                            )}
                            <span className="collie-mono-meta inline-flex items-center gap-1 truncate max-w-[280px]">
                              <GitBranch
                                className="w-3 h-3 shrink-0"
                                strokeWidth={1.6}
                              />
                              <span className="truncate">
                                {mr.sourceBranch} → {mr.targetBranch}
                              </span>
                            </span>
                            <span className="collie-mono-meta">
                              · {formatRelativeTime(mr.updatedAt)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11.5px] font-medium leading-tight shrink-0"
                            style={{
                              background: reviewStage.hasReviewLabel
                                ? "var(--collie-glass-strong)"
                                : "var(--collie-glass-subtle)",
                              borderColor: reviewStage.hasReviewLabel
                                ? "var(--collie-border-strong)"
                                : "var(--collie-border)",
                              color: reviewStage.hasReviewLabel
                                ? "var(--collie-text-primary)"
                                : "var(--collie-text-muted)",
                            }}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: reviewStage.color }}
                            />
                            <span>{reviewStage.title}</span>
                          </span>
                          {mr.hasConflicts && (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium leading-none"
                              style={{
                                background: "var(--collie-danger-soft)",
                                color: "var(--collie-danger)",
                              }}
                            >
                              <AlertTriangle
                                className="w-3 h-3"
                                strokeWidth={1.6}
                              />
                              冲突
                            </span>
                          )}
                          <CiStatusDot status={mr.pipelineStatus} />
                          {project.role === "manager" ? (
                            <AssigneePill
                              assignees={
                                mr.assignees.length > 0
                                  ? mr.assignees
                                  : mr.author
                                    ? [mr.author]
                                    : []
                              }
                            />
                          ) : (
                            <UserAvatar user={mr.author} size="xs" />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function AssigneePill({
  assignees,
}: {
  assignees: IssueItem["assignees"];
}) {
  const primary = assignees[0] ?? null;
  if (!primary) {
    return (
      <span
        className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0"
        style={{
          background: "var(--collie-glass-subtle)",
          border: "1px dashed var(--collie-border-strong)",
          color: "var(--collie-text-muted)",
        }}
      >
        未指派
      </span>
    );
  }
  const extra = assignees.length - 1;
  return (
    <span
      className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-full text-[11.5px] font-medium shrink-0 max-w-[128px]"
      style={{
        background: "var(--collie-glass-subtle)",
        border: "1px solid var(--collie-border)",
        color: "var(--collie-text-primary)",
      }}
      title={assignees.map((a) => a.name).join("、")}
    >
      <UserAvatar user={primary} size="xs" />
      <span className="truncate">{primary.name}</span>
      {extra > 0 && (
        <span className="collie-mono-meta !text-[10px] shrink-0">+{extra}</span>
      )}
    </span>
  );
}

function EmptyOverviewState({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div
      className="rounded-2xl border py-14 px-6 text-center space-y-2.5"
      style={{
        background: "var(--collie-glass-strong)",
        borderColor: "var(--collie-border)",
      }}
    >
      <div
        className="w-10 h-10 rounded-xl mx-auto flex items-center justify-center"
        style={{
          background: "var(--collie-glass-subtle)",
          color: "var(--collie-text-muted)",
        }}
      >
        {icon}
      </div>
      <p
        className="text-[13.5px] font-semibold"
        style={{ color: "var(--collie-text-primary)" }}
      >
        {title}
      </p>
      <p
        className="text-[12.5px]"
        style={{ color: "var(--collie-text-muted)" }}
      >
        {description}
      </p>
    </div>
  );
}

function CiStatusDot({ status }: { status?: string | null }) {
  if (!status) return null;
  const map: Record<string, { color: string; label: string }> = {
    success: { color: "var(--collie-success)", label: "CI 通过" },
    running: { color: "var(--collie-accent)", label: "CI 运行中" },
    pending: { color: "var(--collie-warning)", label: "CI 等待中" },
    failed: { color: "var(--collie-danger)", label: "CI 失败" },
    canceled: { color: "var(--collie-text-muted)", label: "CI 已取消" },
  };
  const meta = map[status] ?? {
    color: "var(--collie-text-muted)",
    label: `CI ${status}`,
  };
  return (
    <span
      className="inline-flex items-center justify-center w-4 h-4"
      title={meta.label}
    >
      <span
        className="w-2 h-2 rounded-full"
        style={{ background: meta.color }}
      />
    </span>
  );
}
