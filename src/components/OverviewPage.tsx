import { useMemo } from "react";
import { AlertTriangle, ArrowUpRight, WifiOff } from "lucide-react";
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

  const myIssuesTotal = useMemo(
    () => myIssuesByProject.reduce((sum, g) => sum + g.issues.length, 0),
    [myIssuesByProject]
  );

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
      <div className="h-full flex items-center justify-center px-8 py-12">
        <div className="max-w-md w-full text-center space-y-5">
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
              className="text-[14px] leading-[1.6]"
              style={{ color: "var(--collie-text-secondary)" }}
            >
              原样同步项目看板与 MR 审核状态，一键切分支并直连 T3 Code 开发。
            </p>
          </div>
          <div className="pt-1 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="glass-btn-primary h-10 px-5 rounded-xl text-[14px] font-medium"
            >
              配置 GitLab 账号
            </button>
            <button
              type="button"
              onClick={() => void enableDemoMode()}
              className="glass-pill h-10 px-5 rounded-xl text-[14px] font-medium"
            >
              开启演示模式
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto collie-scroll">
      <div className="max-w-5xl mx-auto px-8 py-7 space-y-8">
        {/* Offline Account Banners */}
        {offlineAccounts.length > 0 && (
          <div className="space-y-2">
            {offlineAccounts.map((acc) => (
              <div
                key={acc.accountId}
                className="rounded-xl px-4 py-3 flex items-center gap-2.5 text-[13.5px]"
                style={{
                  background: "var(--collie-warning-soft)",
                  color: "var(--collie-warning)",
                }}
              >
                <WifiOff className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                <span className="font-medium shrink-0">{acc.accountName}</span>
                <span>暂不可用，当前显示上次缓存</span>
                {acc.errorMessage && (
                  <span className="truncate opacity-80">
                    （{acc.errorMessage}）
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Top 3 Open KPI Figures */}
        <div
          className="grid grid-cols-3 gap-6 pb-7 border-b"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <div className="space-y-1">
            <div
              className="text-[13px] flex items-center gap-2"
              style={{ color: "var(--collie-text-secondary)" }}
            >
              <span>待回应</span>
              {todos.length > 0 && (
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ background: "var(--collie-danger)" }}
                />
              )}
            </div>
            <div className="text-[28px] font-semibold leading-none tabular-nums tracking-[-0.02em]">
              {todos.length}
            </div>
          </div>

          <div className="space-y-1">
            <div
              className="text-[13px]"
              style={{ color: "var(--collie-text-secondary)" }}
            >
              我的进行中
            </div>
            <div className="text-[28px] font-semibold leading-none tabular-nums tracking-[-0.02em]">
              {myIssuesTotal}
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span
                className="text-[13px]"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                关注 MR
              </span>
              {overview?.syncedAt && (
                <span className="collie-mono-meta">
                  同步于 {formatRelativeTime(overview.syncedAt)}
                </span>
              )}
            </div>
            <div className="text-[28px] font-semibold leading-none tabular-nums tracking-[-0.02em]">
              {watchedMrs.length}
            </div>
          </div>
        </div>

        {/* Section 1: 待回应 */}
        <section>
          <div className="flex items-baseline gap-2.5 mb-3">
            <h2 className="text-[16px] font-semibold tracking-[-0.01em]">
              待回应
            </h2>
            <span className="collie-mono-meta">{todos.length}</span>
          </div>

          {todos.length === 0 ? (
            <div
              className="py-6 text-[13.5px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              暂无待回应消息
            </div>
          ) : (
            <div
              className="divide-y"
              style={{ borderColor: "var(--collie-border)" }}
            >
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
                  className="py-3.5 px-3 -mx-3 rounded-xl flex items-start justify-between gap-4 cursor-pointer group transition-colors hover:bg-[var(--collie-glass-subtle)]"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="collie-mono-meta shrink-0">
                        {todo.targetType === "MergeRequest" ? "!" : "#"}
                        {todo.targetIid}
                      </span>
                      <span className="text-[14px] font-medium leading-[1.55] truncate">
                        {todo.targetTitle}
                      </span>
                    </div>
                    <p
                      className="text-[13.5px] leading-[1.55] line-clamp-1"
                      style={{ color: "var(--collie-text-secondary)" }}
                    >
                      {todo.author ? `${todo.author.name}：` : ""}
                      {todo.body}
                    </p>
                    <div className="collie-mono-meta">
                      {todo.projectName} ·{" "}
                      {todo.actionName === "review_requested"
                        ? "请求审核"
                        : todo.actionName === "assigned"
                        ? "指派给我"
                        : "提及"}
                      {" · "}
                      {formatRelativeTime(todo.createdAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void markTodoDone(todo.accountId, todo.id);
                    }}
                    className="collie-ghost h-8 px-3 rounded-lg text-[13px] font-medium shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                  >
                    已读
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Section 2: 我的进行中 */}
        <section>
          <div className="flex items-baseline gap-2.5 mb-4">
            <h2 className="text-[16px] font-semibold tracking-[-0.01em]">
              我的进行中
            </h2>
            <span className="collie-mono-meta">{myIssuesTotal}</span>
          </div>

          {myIssuesByProject.length === 0 ? (
            <div
              className="py-6 text-[13.5px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              当前没有指派给你的未关闭 Issue
            </div>
          ) : (
            <div className="space-y-6">
              {myIssuesByProject.map(({ project, issues }) => (
                <div key={project.id}>
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-baseline gap-2">
                      <span
                        className="text-[13.5px] font-semibold"
                        style={{ color: "var(--collie-text-secondary)" }}
                      >
                        {project.name}
                      </span>
                      <span className="collie-mono-meta">{issues.length}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => selectProject(project.id, "board")}
                      className="text-[13px] font-medium inline-flex items-center gap-0.5 hover:underline transition-colors"
                      style={{ color: "var(--collie-accent-text)" }}
                    >
                      进入看板
                      <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.6} />
                    </button>
                  </div>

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
                          className="py-3.5 px-3 -mx-3 rounded-xl flex items-center justify-between gap-4 cursor-pointer group transition-colors hover:bg-[var(--collie-glass-subtle)]"
                          style={{ borderColor: "var(--collie-border)" }}
                        >
                          <div className="min-w-0 flex items-center gap-2.5 flex-1">
                            <span
                              className="w-[7px] h-[7px] rounded-full shrink-0"
                              style={{ background: columnColor || "#64748b" }}
                              title={columnTitle ?? "Open"}
                            />
                            <span className="collie-mono-meta shrink-0">
                              #{issue.iid}
                            </span>
                            <span className="text-[14px] font-medium leading-[1.55] truncate">
                              {issue.title}
                            </span>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            {columnTitle && (
                              <span className="collie-mono-meta">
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
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11.5px] font-medium leading-none"
                                style={{
                                  background: "var(--collie-warning-soft)",
                                  color: "var(--collie-warning)",
                                }}
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full"
                                  style={{ background: "var(--collie-warning)" }}
                                />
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
                              className="h-7 px-2.5 rounded-lg text-[12.5px] font-medium opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                              style={{
                                background: "var(--collie-accent-soft)",
                                color: "var(--collie-accent-text)",
                              }}
                            >
                              {issue.linkedThread ? "继续" : "处理"}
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

        {/* Section 3: 关注 MR */}
        <section>
          <div className="flex items-baseline gap-2.5 mb-3">
            <h2 className="text-[16px] font-semibold tracking-[-0.01em]">
              关注 MR
            </h2>
            <span className="collie-mono-meta">{watchedMrs.length}</span>
          </div>

          {watchedMrs.length === 0 ? (
            <div
              className="py-6 text-[13.5px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              暂无需要关注的 Open MR
            </div>
          ) : (
            <div
              className="divide-y"
              style={{ borderColor: "var(--collie-border)" }}
            >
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
                    className="py-3.5 px-3 -mx-3 rounded-xl flex items-center justify-between gap-4 cursor-pointer transition-colors hover:bg-[var(--collie-glass-subtle)]"
                    style={{ borderColor: "var(--collie-border)" }}
                  >
                    <div className="min-w-0 flex items-center gap-2.5 flex-1">
                      <span className="collie-mono-meta shrink-0">
                        !{mr.iid}
                      </span>
                      <span className="text-[14px] font-medium leading-[1.55] truncate">
                        {mr.title}
                      </span>
                      <span className="collie-mono-meta shrink-0">
                        {project.name}
                      </span>
                      {reason === "manager_review" && (
                        <span
                          className="px-1.5 py-0.5 rounded-md text-[11.5px] font-medium leading-none shrink-0"
                          style={{
                            background: "var(--collie-accent-soft)",
                            color: "var(--collie-accent-text)",
                          }}
                        >
                          待把关
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {reviewLabels.slice(0, 2).map((lbl) => (
                        <LabelChip key={lbl.name} label={lbl} compact />
                      ))}
                      {mr.hasConflicts && (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11.5px] font-medium leading-none"
                          style={{
                            background: "var(--collie-danger-soft)",
                            color: "var(--collie-danger)",
                          }}
                        >
                          <AlertTriangle className="w-3 h-3" strokeWidth={1.6} />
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
