import { AlertTriangle } from "lucide-react";
import type { SelectedItem } from "../../stores/useCollieStore";
import type { MergeRequestItem, ProjectConfig } from "../../types/collie";
import {
  getMrReviewActionState,
  type MrReviewBoardColumnMeta,
  type MrReviewStageSummary,
} from "../../utils/mrReview";
import { UserAvatar } from "../CollieMark";
import {
  MrCiStatusBadge,
  MrReviewStageBadge,
  RequestReviewButton,
} from "./MrReviewControls";

export interface MrReviewBoardColumnData {
  meta: MrReviewBoardColumnMeta;
  items: Array<{
    mr: MergeRequestItem;
    stage: MrReviewStageSummary;
  }>;
}

interface MrReviewBoardProps {
  project: ProjectConfig;
  columns: MrReviewBoardColumnData[];
  selectedItem: SelectedItem | null;
  offline: boolean;
  requestingReviewKeys: Record<string, boolean>;
  onOpenDetail: (item: SelectedItem) => void;
  onRequestReview: (mrIid: number) => void;
}

export function MrReviewBoard({
  project,
  columns,
  selectedItem,
  offline,
  requestingReviewKeys,
  onOpenDetail,
  onRequestReview,
}: MrReviewBoardProps) {
  return (
    <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden collie-scroll px-6 py-4">
      <div className="h-full flex items-stretch gap-3.5 min-w-max">
        {columns.map(({ meta, items }) => (
          <section
            key={meta.key}
            className="w-[292px] shrink-0 h-full flex flex-col rounded-xl border"
            style={{
              background: "var(--collie-glass-subtle)",
              borderColor: "var(--collie-border)",
            }}
          >
            <div
              className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
              style={{ borderColor: "var(--collie-border)" }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: meta.color }}
                />
                <span className="text-[13px] font-semibold truncate">
                  {meta.title}
                </span>
              </div>
              <span className="collie-mono-meta shrink-0">{items.length}</span>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto collie-scroll p-2.5 space-y-2.5">
              {items.length === 0 ? (
                <div
                  className="py-10 text-center text-[12px]"
                  style={{ color: "var(--collie-text-muted)" }}
                >
                  暂无 MR
                </div>
              ) : (
                items.map(({ mr, stage }) => {
                  const isSelected =
                    selectedItem?.kind === "mr" &&
                    selectedItem.projectId === project.id &&
                    selectedItem.iid === mr.iid;
                  const action = getMrReviewActionState(mr, project);
                  const isRequesting = Boolean(
                    requestingReviewKeys[`${project.id}:${mr.iid}`]
                  );

                  return (
                    <div
                      key={mr.id}
                      onClick={() =>
                        onOpenDetail({
                          kind: "mr",
                          projectId: project.id,
                          iid: mr.iid,
                          todoId: mr.todoId,
                        })
                      }
                      className="rounded-xl border p-3 cursor-pointer transition-colors space-y-2.5"
                      style={{
                        background: isSelected
                          ? "var(--collie-accent-soft)"
                          : "var(--collie-glass-strong)",
                        borderColor: isSelected
                          ? "var(--collie-accent)"
                          : "var(--collie-border)",
                        boxShadow: "var(--collie-shadow-xs)",
                      }}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[13px] font-medium leading-[1.45] line-clamp-2">
                            {mr.title}
                          </span>
                          {mr.hasMentionForMe && (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium leading-none shrink-0"
                              style={{
                                background: "var(--collie-danger-soft)",
                                color: "var(--collie-danger)",
                              }}
                            >
                              @我
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          <MrReviewStageBadge stage={stage} />
                          {mr.draft && (
                            <span className="collie-mono-meta px-1.5 py-0.5 rounded bg-[var(--collie-glass-subtle)]">
                              Draft
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="collie-mono-meta truncate">
                        !{mr.iid} · {mr.sourceBranch} → {mr.targetBranch}
                      </div>

                      <div
                        className="flex items-center justify-between gap-2 pt-1 border-t"
                        style={{ borderColor: "var(--collie-border)" }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {mr.author && (
                            <span
                              className="inline-flex items-center gap-1.5 min-w-0 text-[12px]"
                              style={{ color: "var(--collie-text-secondary)" }}
                            >
                              <UserAvatar user={mr.author} size="xs" />
                              <span className="truncate max-w-[78px]">
                                {mr.author.name}
                              </span>
                            </span>
                          )}
                          <MrCiStatusBadge
                            status={mr.pipelineStatus}
                            compact
                          />
                          {mr.hasConflicts && (
                            <span
                              className="inline-flex items-center text-[11px]"
                              style={{ color: "var(--collie-danger)" }}
                              title="存在分支冲突"
                            >
                              <AlertTriangle
                                className="w-3.5 h-3.5"
                                strokeWidth={1.6}
                              />
                            </span>
                          )}
                        </div>

                        <RequestReviewButton
                          action={action}
                          loading={isRequesting}
                          offline={offline}
                          size="xs"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRequestReview(mr.iid);
                          }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
