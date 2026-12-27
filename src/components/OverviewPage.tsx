import { useMemo } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  AtSign,
  Check,
  Clock,
  GitPullRequest,
  Kanban,
  Play,
  Settings,
  Sparkles,
  WifiOff,
} from "lucide-react";
import { api } from "../services/bridge";
import { useCollieStore } from "../stores/useCollieStore";
import type { IssueItem, MergeRequestItem, ProjectConfig } from "../types/collie";
import {
  findPrimaryListForIssue,
  formatRelativeTime,
  getEffectiveMrReviewLabels,
  isIssueAssignedToUser,
  isMissingActualTime,
  isMrRelevantToUser,
} from "../utils/boardHelpers";
import { CollieMark, LabelChip, ThreadStatusBadge, UserAvatar } from "./CollieMark";

export function OverviewPage() {
  const settings = useCollieStore((s) => s.settings);
  const overview = useCollieStore((s) => s.overview);
  const snapshots = useCollieStore((s) => s.snapshots);

  const selectProject = useCollieStore((s) => s.selectProject);
  const openDetail = useCollieStore((s) => s.openDetail);
  const openLaunchModal = useCollieStore((s) => s.openLaunchModal);
  const markTodoDone = useCollieStore((s) => s.markTodoDone);
  const setShowSettings = useCollieStore((s) => s.setShowSettings);
  const enableDemoMode = useCollieStore((s) => s.enableDemoMode);
  const showToast = useCollieStore((s) => s.showToast);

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

  // Group my open issues by project
  const myIssuesByProject = useMemo(() => {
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

      const mine = snap.issues
        .filter(
          (i) =>
            i.state === "opened" &&
            isIssueAssignedToUser(i, acc?.userId, acc?.username)
        )
        .map((issue) => {
          const list = board ? findPrimaryListForIssue(board, issue) : null;
          return {
            issue,
            columnTitle: list?.title ?? null,
            columnColor: list?.color ?? null,
          };
        });

      if (mine.length > 0) {
        groups.push({ project: proj, issues: mine });
      }
    }
    return groups;
  }, [enabledProjects, snapshots, accountsById]);

  // My MRs + Manager projects' open MRs needing attention
  const watchedMrs = useMemo(() => {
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
        const isMine = isMrRelevantToUser(mr, acc?.userId, acc?.username);
        if (isMine) {
          list.push({ mr, project: proj, reason: "mine" });
        } else if (proj.role === "manager") {
          list.push({ mr, project: proj, reason: "manager_review" });
        }
      }
    }
    return list.sort((a, b) => b.mr.updatedAt.localeCompare(a.mr.updatedAt));
  }, [enabledProjects, snapshots, accountsById]);

  const showOnboarding =
    Boolean(settings) &&
    (settings?.accounts.length ?? 0) === 0 &&
    !settings?.demoMode;

  if (showOnboarding) {
    return (
      <div className="h-full flex items-center justify-center p-6">
        <div className="glass-card max-w-md w-full rounded-2xl p-6 text-center">
          <div
            className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center mb-4"
            style={{
              background: "var(--collie-accent-soft)",
              color: "var(--collie-accent-text)",
            }}
          >
            <CollieMark className="w-7 h-7" />
          </div>
          <h1 className="text-base font-semibold">欢迎使用 Collie</h1>
          <p
            className="text-xs mt-2 leading-relaxed"
            style={{ color: "var(--collie-text-secondary)" }}
          >
            连接你的公司自建 GitLab，原样同步项目看板与 MR 审核状态，一键准备分支并直连 T3 Code 开展开发。
          </p>
          <div className="mt-5 flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="glass-btn-primary h-9 px-4 rounded-xl text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Settings className="w-3.5 h-3.5" strokeWidth={1.8} />
              配置 GitLab 账号
            </button>
            <button
              type="button"
              onClick={() => void enableDemoMode()}
              className="glass-pill h-9 px-4 rounded-xl text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.8} />
              一键开启演示模式体验
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto collie-scroll p-4 space-y-4">
      {/* Offline Account Banners */}
      {offlineAccounts.length > 0 && (
        <div className="space-y-2">
          {offlineAccounts.map((acc) => (
            <div
              key={acc.accountId}
              className="rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-3 text-xs"
              style={{
                background: "var(--collie-warning-soft)",
                borderColor: "rgba(217, 119, 6, 0.25)",
                color: "var(--collie-warning)",
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <WifiOff className="w-4 h-4 shrink-0" strokeWidth={1.8} />
                <span className="font-medium shrink-0">{acc.accountName}</span>
                <span>暂不可用 · 显示上次缓存</span>
                {acc.errorMessage && (
                  <span className="truncate opacity-80">
                    （{acc.errorMessage}）
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Section 1: @我 待回应 */}
      <section className="glass-panel rounded-2xl p-3.5">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2">
            <span
              className="w-2 h-2 rounded-full"
              style={{ background: "var(--collie-danger)" }}
            />
            <AtSign
              className="w-4 h-4"
              strokeWidth={1.8}
              style={{ color: "var(--collie-danger)" }}
            />
            <h2 className="text-[13px] font-semibold">@我 待回应</h2>
            <span
              className="tabular-nums text-xs px-1.5 py-0.5 rounded-md"
              style={{
                background: "var(--collie-glass-subtle)",
                color: "var(--collie-text-muted)",
              }}
            >
              {todos.length}
            </span>
          </div>
          {overview?.syncedAt && (
            <span
              className="text-[11px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              上次同步 {formatRelativeTime(overview.syncedAt)}
            </span>
          )}
        </div>

        {todos.length === 0 ? (
          <div
            className="py-5 text-center text-xs rounded-xl border border-dashed"
            style={{
              borderColor: "var(--collie-border)",
              color: "var(--collie-text-muted)",
            }}
          >
            暂无跨项目 @我 待回应事项
          </div>
        ) : (
          <div className="space-y-2">
            {todos.map((todo) => (
              <div
                key={todo.id}
                onClick={() => {
                  if (todo.projectId) {
                    openDetail({
                      kind:
                        todo.targetType === "MergeRequest" ? "mr" : "issue",
                      projectId: todo.projectId,
                      iid: todo.targetIid,
                      todoId: todo.id,
                    });
                  }
                }}
                className="glass-card rounded-xl px-3 py-2.5 flex items-start justify-between gap-3 cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span
                      className="font-medium"
                      style={{ color: "var(--collie-accent-text)" }}
                    >
                      {todo.projectName}
                    </span>
                    <span
                      className="font-mono tabular-nums"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      {todo.targetType === "MergeRequest" ? "!" : "#"}
                      {todo.targetIid}
                    </span>
                    <span
                      className="px-1.5 py-0.5 rounded text-[10px]"
                      style={{
                        background: "var(--collie-glass-subtle)",
                        color: "var(--collie-text-secondary)",
                      }}
                    >
                      {todo.actionName === "review_requested"
                        ? "请求审核"
                        : todo.actionName === "assigned"
                        ? "指派给我"
                        : "提及了我"}
                    </span>
                    <span style={{ color: "var(--collie-text-muted)" }}>
                      {formatRelativeTime(todo.createdAt)}
                    </span>
                  </div>
                  <div className="text-[13px] font-medium mt-0.5 truncate">
                    {todo.targetTitle}
                  </div>
                  <p
                    className="text-xs mt-0.5 line-clamp-1"
                    style={{ color: "var(--collie-text-secondary)" }}
                  >
                    {todo.author ? `${todo.author.name}：` : ""}
                    {todo.body}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void markTodoDone(todo.accountId, todo.id);
                  }}
                  className="glass-pill h-7 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 shrink-0"
                >
                  <Check className="w-3.5 h-3.5" strokeWidth={1.8} />
                  标为已读
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 2: 我的进行中 Issue */}
      <section className="glass-panel rounded-2xl p-3.5">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2">
            <Kanban
              className="w-4 h-4"
              strokeWidth={1.8}
              style={{ color: "var(--collie-accent)" }}
            />
            <h2 className="text-[13px] font-semibold">我的进行中 Issue</h2>
            <span
              className="tabular-nums text-xs px-1.5 py-0.5 rounded-md"
              style={{
                background: "var(--collie-glass-subtle)",
                color: "var(--collie-text-muted)",
              }}
            >
              {myIssuesByProject.reduce((sum, g) => sum + g.issues.length, 0)}
            </span>
          </div>
        </div>

        {myIssuesByProject.length === 0 ? (
          <div
            className="py-5 text-center text-xs rounded-xl border border-dashed"
            style={{
              borderColor: "var(--collie-border)",
              color: "var(--collie-text-muted)",
            }}
          >
            当前没有指派给你的未关闭 Issue
          </div>
        ) : (
          <div className="space-y-3">
            {myIssuesByProject.map(({ project, issues }) => (
              <div key={project.id} className="space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold">
                      {project.name}
                    </span>
                    <span
                      className="text-[11px] tabular-nums"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      {issues.length} 项
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => selectProject(project.id, "board")}
                    className="text-[11px] inline-flex items-center gap-0.5 transition-colors hover:underline"
                    style={{ color: "var(--collie-accent-text)" }}
                  >
                    进入看板
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>

                <div className="space-y-1.5">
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
                        className="glass-card rounded-xl px-3 py-2 flex items-center justify-between gap-3 cursor-pointer group"
                      >
                        <div className="min-w-0 flex items-center gap-2.5 flex-1">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              background: columnColor || "#64748b",
                            }}
                            title={columnTitle ?? "Open"}
                          />
                          <span
                            className="font-mono tabular-nums text-xs shrink-0"
                            style={{ color: "var(--collie-text-muted)" }}
                          >
                            #{issue.iid}
                          </span>
                          <span className="text-[13px] font-medium truncate">
                            {issue.title}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {columnTitle && (
                            <span
                              className="px-1.5 py-0.5 rounded text-[11px] font-medium"
                              style={{
                                background: "var(--collie-glass-subtle)",
                                color: "var(--collie-text-secondary)",
                              }}
                            >
                              {columnTitle}
                            </span>
                          )}
                          {issue.linkedThread && (
                            <ThreadStatusBadge
                              thread={issue.linkedThread}
                              compact
                            />
                          )}
                          {missingTime && (
                            <span
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium"
                              style={{
                                background: "var(--collie-warning-soft)",
                                color: "var(--collie-warning)",
                              }}
                            >
                              <Clock className="w-3 h-3" strokeWidth={1.8} />
                              缺工时
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (issue.linkedThread) {
                                if (
                                  issue.linkedThread.launcherId === "t3code"
                                ) {
                                  void api
                                    .openInT3Code(issue.linkedThread.repoPath)
                                    .then(() =>
                                      showToast("已在 T3 Code 中打开会话", "info")
                                    )
                                    .catch(() =>
                                      openDetail({
                                        kind: "issue",
                                        projectId: project.id,
                                        iid: issue.iid,
                                      })
                                    );
                                } else {
                                  openDetail({
                                    kind: "issue",
                                    projectId: project.id,
                                    iid: issue.iid,
                                  });
                                }
                              } else {
                                openLaunchModal({
                                  projectId: project.id,
                                  issueIid: issue.iid,
                                });
                              }
                            }}
                            className="glass-pill h-6 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 opacity-85 group-hover:opacity-100"
                            style={{ color: "var(--collie-accent-text)" }}
                          >
                            <Play className="w-2.5 h-2.5" strokeWidth={2} />
                            {issue.linkedThread ? "继续会话" : "去处理"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 3: MR / PR 关注 */}
      <section className="glass-panel rounded-2xl p-3.5">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2">
            <GitPullRequest
              className="w-4 h-4"
              strokeWidth={1.8}
              style={{ color: "var(--collie-accent)" }}
            />
            <h2 className="text-[13px] font-semibold">MR / PR 关注</h2>
            <span
              className="tabular-nums text-xs px-1.5 py-0.5 rounded-md"
              style={{
                background: "var(--collie-glass-subtle)",
                color: "var(--collie-text-muted)",
              }}
            >
              {watchedMrs.length}
            </span>
          </div>
        </div>

        {watchedMrs.length === 0 ? (
          <div
            className="py-5 text-center text-xs rounded-xl border border-dashed"
            style={{
              borderColor: "var(--collie-border)",
              color: "var(--collie-text-muted)",
            }}
          >
            暂无需要关注的 Open MR / PR
          </div>
        ) : (
          <div className="space-y-1.5">
            {watchedMrs.map(({ mr, project, reason }) => {
              const reviewLabels = getEffectiveMrReviewLabels(mr, project);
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
                  className="glass-card rounded-xl px-3 py-2 flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0 flex items-center gap-2 flex-1">
                    <span
                      className="text-[11px] font-medium shrink-0"
                      style={{ color: "var(--collie-accent-text)" }}
                    >
                      {project.name}
                    </span>
                    <span
                      className="font-mono tabular-nums text-xs shrink-0"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      !{mr.iid}
                    </span>
                    <span className="text-[13px] font-medium truncate">
                      {mr.title}
                    </span>
                    {reason === "manager_review" && (
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] shrink-0"
                        style={{
                          background: "var(--collie-accent-soft)",
                          color: "var(--collie-accent-text)",
                        }}
                      >
                        待把关
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {reviewLabels.map((lbl) => (
                      <LabelChip key={lbl.name} label={lbl} compact />
                    ))}
                    {mr.hasConflicts && (
                      <span
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px]"
                        style={{
                          background: "var(--collie-danger-soft)",
                          color: "var(--collie-danger)",
                        }}
                      >
                        <AlertTriangle className="w-3 h-3" strokeWidth={1.8} />
                        冲突
                      </span>
                    )}
                    <CiStatusDot status={mr.pipelineStatus} />
                    <UserAvatar user={mr.author} size="xs" />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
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
      className="inline-flex items-center gap-1 text-[11px]"
      style={{ color: meta.color }}
      title={meta.label}
    >
      <span
        className="w-2 h-2 rounded-full"
        style={{ background: meta.color }}
      />
    </span>
  );
}
