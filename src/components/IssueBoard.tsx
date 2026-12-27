import { useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  GitPullRequest,
  MessageSquare,
  WifiOff,
} from "lucide-react";
import { api } from "../services/bridge";
import { useCollieStore } from "../stores/useCollieStore";
import type {
  BoardInfo,
  BoardList,
  IssueItem,
  LabelInfo,
  ProjectConfig,
  ProjectSnapshot,
} from "../types/collie";
import {
  classifyIssuesIntoLists,
  isIssueAssignedToUser,
  isMissingActualTime,
  type ClassifiedIssueCard,
} from "../utils/boardHelpers";
import { LabelChip, ThreadStatusBadge, UserAvatar } from "./CollieMark";

interface IssueBoardProps {
  project: ProjectConfig;
  snapshot: ProjectSnapshot;
  board: BoardInfo;
}

interface DragPayload {
  issueIid: number;
  fromListId: string;
  card: ClassifiedIssueCard;
}

export function IssueBoard({ project, snapshot, board }: IssueBoardProps) {
  const settings = useCollieStore((s) => s.settings);
  const scopeFilter = useCollieStore((s) => s.scopeFilter);
  const milestoneFilter = useCollieStore((s) => s.milestoneFilter);
  const memberFilter = useCollieStore((s) => s.memberFilter);
  const selectedItem = useCollieStore((s) => s.selectedItem);

  const moveIssue = useCollieStore((s) => s.moveIssue);
  const syncProject = useCollieStore((s) => s.syncProject);
  const openDetail = useCollieStore((s) => s.openDetail);
  const openLaunchModal = useCollieStore((s) => s.openLaunchModal);
  const showToast = useCollieStore((s) => s.showToast);

  const [activeDrag, setActiveDrag] = useState<DragPayload | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  const account = useMemo(
    () => settings?.accounts.find((a) => a.id === project.accountId) ?? null,
    [settings, project.accountId]
  );

  const filteredIssues = useMemo(() => {
    return snapshot.issues.filter((issue) => {
      if (
        scopeFilter === "mine" &&
        !isIssueAssignedToUser(issue, account?.userId, account?.username)
      ) {
        return false;
      }
      if (
        milestoneFilter !== null &&
        issue.milestone?.id !== milestoneFilter
      ) {
        return false;
      }
      if (
        memberFilter !== null &&
        !issue.assignees.some((a) => a.id === memberFilter)
      ) {
        return false;
      }
      return true;
    });
  }, [
    snapshot.issues,
    scopeFilter,
    account,
    milestoneFilter,
    memberFilter,
  ]);

  const columns = useMemo(
    () => classifyIssuesIntoLists(board, filteredIssues),
    [board, filteredIssues]
  );

  const handleDragStart = (event: DragStartEvent) => {
    const payload = event.active.data.current as DragPayload | undefined;
    if (payload) {
      setActiveDrag(payload);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const payload = event.active.data.current as DragPayload | undefined;
    const targetListId = event.over?.id ? String(event.over.id) : null;
    setActiveDrag(null);

    if (!payload || !targetListId || snapshot.offline) return;
    if (payload.fromListId === targetListId) return;

    void moveIssue(
      project.id,
      payload.issueIid,
      board.id,
      payload.fromListId,
      targetListId
    );
  };

  const handleQuickAction = (issue: IssueItem, fromListId: string) => {
    if (issue.linkedThread) {
      if (issue.linkedThread.launcherId === "t3code") {
        void api
          .openInT3Code(issue.linkedThread.repoPath)
          .then(() => showToast("已在 T3 Code 中打开会话", "info"))
          .catch(() =>
            openDetail({
              kind: "issue",
              projectId: project.id,
              iid: issue.iid,
              todoId: issue.todoId,
            })
          );
      } else {
        openDetail({
          kind: "issue",
          projectId: project.id,
          iid: issue.iid,
          todoId: issue.todoId,
        });
      }
      return;
    }

    openLaunchModal({
      projectId: project.id,
      issueIid: issue.iid,
      boardId: board.id,
      fromListId,
    });
  };

  return (
    <div
      className="h-full flex flex-col min-h-0"
      style={{ background: "var(--collie-shell-bg)" }}
    >
      {snapshot.offline && (
        <div
          className="mx-6 mt-4 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-[13px] shrink-0"
          style={{
            background: "var(--collie-warning-soft)",
            color: "var(--collie-warning)",
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <WifiOff className="w-4 h-4 shrink-0" strokeWidth={1.6} />
            <span className="truncate">
              暂不可用，当前显示上次缓存，拖拽写回已暂停
              {snapshot.errorMessage ? `（${snapshot.errorMessage}）` : ""}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void syncProject(project.id, true)}
            className="h-7 px-2.5 rounded-lg text-[12.5px] font-medium shrink-0 transition-opacity hover:opacity-80"
            style={{
              background: "var(--collie-glass-strong)",
              color: "var(--collie-text-primary)",
            }}
          >
            重试
          </button>
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveDrag(null)}
      >
        <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden collie-scroll p-6">
          <div className="h-full flex items-stretch gap-5 min-w-max">
            {columns.map(({ list, cards }) => (
              <BoardColumnView
                key={list.id}
                list={list}
                cards={cards}
                disabled={snapshot.offline}
                selectedIssueIid={
                  selectedItem?.kind === "issue" &&
                  selectedItem.projectId === project.id
                    ? selectedItem.iid
                    : null
                }
                onSelectCard={(issue) =>
                  openDetail({
                    kind: "issue",
                    projectId: project.id,
                    iid: issue.iid,
                    todoId: issue.todoId,
                  })
                }
                onQuickAction={handleQuickAction}
              />
            ))}
          </div>
        </div>

        <DragOverlay dropAnimation={null}>
          {activeDrag ? (
            <div className="w-[280px] opacity-95 pointer-events-none">
              <IssueCardContent
                issue={activeDrag.card.issue}
                remainingLabels={activeDrag.card.remainingLabels}
                isSelected={false}
                isOverlay
              />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

function BoardColumnView({
  list,
  cards,
  disabled,
  selectedIssueIid,
  onSelectCard,
  onQuickAction,
}: {
  list: BoardList;
  cards: ClassifiedIssueCard[];
  disabled: boolean;
  selectedIssueIid: number | null;
  onSelectCard: (issue: IssueItem) => void;
  onQuickAction: (issue: IssueItem, listId: string) => void;
}) {
  const { isOver, setNodeRef } = useDroppable({
    id: list.id,
    disabled,
  });

  const listTypeTag =
    list.listType === "milestone"
      ? "迭代"
      : list.listType === "assignee"
      ? "成员"
      : null;

  return (
    <div
      ref={setNodeRef}
      className="glass-column w-[308px] rounded-2xl p-3.5 flex flex-col max-h-full transition-colors"
      style={{
        borderColor: isOver ? "var(--collie-accent)" : "transparent",
        boxShadow: isOver ? "0 0 0 2px var(--collie-accent-soft)" : undefined,
      }}
    >
      {/* Clean Column Header */}
      <div className="px-1.5 pb-3 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-[7px] h-[7px] rounded-full shrink-0"
            style={{ backgroundColor: list.color || "#94a3b8" }}
          />
          <h3 className="text-[14px] font-semibold truncate">{list.title}</h3>
          {listTypeTag && (
            <span className="collie-mono-meta shrink-0">{listTypeTag}</span>
          )}
        </div>
        <span className="collie-mono-meta shrink-0">{cards.length}</span>
      </div>

      {/* Cards */}
      <div className="flex-1 min-h-0 overflow-y-auto collie-scroll space-y-2.5 pr-0.5">
        {cards.length === 0 ? (
          <div
            className="py-10 text-center text-[12.5px] rounded-xl border border-dashed"
            style={{
              borderColor: "var(--collie-border-strong)",
              color: "var(--collie-text-muted)",
            }}
          >
            拖入此列
          </div>
        ) : (
          cards.map((card) => (
            <DraggableIssueCard
              key={`${list.id}:${card.issue.iid}`}
              card={card}
              disabled={disabled}
              isSelected={selectedIssueIid === card.issue.iid}
              onSelect={() => onSelectCard(card.issue)}
              onQuickAction={() => onQuickAction(card.issue, list.id)}
            />
          ))
        )}
      </div>
    </div>
  );
}

function DraggableIssueCard({
  card,
  disabled,
  isSelected,
  onSelect,
  onQuickAction,
}: {
  card: ClassifiedIssueCard;
  disabled: boolean;
  isSelected: boolean;
  onSelect: () => void;
  onQuickAction: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `card:${card.listId}:${card.issue.iid}`,
    disabled,
    data: {
      issueIid: card.issue.iid,
      fromListId: card.listId,
      card,
    } satisfies DragPayload,
  });

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={onSelect}
      className={isDragging ? "opacity-35" : ""}
    >
      <IssueCardContent
        issue={card.issue}
        remainingLabels={card.remainingLabels}
        isSelected={isSelected}
        onQuickAction={onQuickAction}
      />
    </div>
  );
}

function IssueCardContent({
  issue,
  remainingLabels,
  isSelected,
  isOverlay = false,
  onQuickAction,
}: {
  issue: IssueItem;
  remainingLabels: LabelInfo[];
  isSelected: boolean;
  isOverlay?: boolean;
  onQuickAction?: () => void;
}) {
  const missingTime = isMissingActualTime(issue);
  const firstAssignee = issue.assignees[0] ?? null;
  const visibleLabels = remainingLabels.slice(0, 2);
  const hasLine2 =
    visibleLabels.length > 0 ||
    Boolean(issue.linkedThread) ||
    issue.hasMentionForMe ||
    missingTime;

  return (
    <article
      className="glass-card rounded-xl p-4 cursor-pointer group space-y-2.5 hover:-translate-y-0.5 hover:border-[var(--collie-accent)]/40"
      style={{
        borderColor: isSelected ? "var(--collie-accent)" : undefined,
        boxShadow: isOverlay
          ? "var(--collie-shadow-lg)"
          : isSelected
          ? "0 0 0 2px var(--collie-accent-soft)"
          : undefined,
      }}
    >
      {/* Tier 1: Calm 14px Issue Title */}
      <h4 className="text-[14px] font-medium leading-[1.55] line-clamp-2">
        {issue.title}
      </h4>

      {/* Tier 2: Up to 2 dot-tinted labels + quiet status signals */}
      {hasLine2 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {visibleLabels.map((lbl) => (
            <LabelChip key={lbl.name} label={lbl} compact />
          ))}
          {issue.linkedThread && (
            <ThreadStatusBadge thread={issue.linkedThread} compact />
          )}
          {issue.hasMentionForMe && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11.5px] font-medium leading-none"
              style={{
                background: "var(--collie-danger-soft)",
                color: "var(--collie-danger)",
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ background: "var(--collie-danger)" }}
              />
              @我
            </span>
          )}
          {missingTime && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11.5px] font-medium leading-none"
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
        </div>
      )}

      {/* Tier 3: 11.5px mono #iid + quiet avatar/counts + hover-revealed action */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="collie-mono-meta shrink-0">#{issue.iid}</span>
          {firstAssignee && (
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <UserAvatar user={firstAssignee} size="xs" />
              <span
                className="text-[12px] truncate max-w-[76px]"
                style={{ color: "var(--collie-text-muted)" }}
              >
                {firstAssignee.name}
              </span>
              {issue.assignees.length > 1 && (
                <span className="collie-mono-meta">
                  +{issue.assignees.length - 1}
                </span>
              )}
            </span>
          )}
          {issue.mergeRequestsCount > 0 && (
            <span
              className="collie-mono-meta inline-flex items-center gap-0.5 shrink-0"
              title="关联 MR 数"
            >
              <GitPullRequest className="w-3 h-3" strokeWidth={1.6} />
              {issue.mergeRequestsCount}
            </span>
          )}
          {issue.userNotesCount > 0 && (
            <span
              className="collie-mono-meta inline-flex items-center gap-0.5 shrink-0"
              title="评论数"
            >
              <MessageSquare className="w-3 h-3" strokeWidth={1.6} />
              {issue.userNotesCount}
            </span>
          )}
        </div>

        {onQuickAction && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onQuickAction();
            }}
            className="h-7 px-2.5 rounded-lg text-[12.5px] font-medium opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
            style={{
              background: "var(--collie-accent-soft)",
              color: "var(--collie-accent-text)",
            }}
          >
            {issue.linkedThread ? "继续" : "处理"}
          </button>
        )}
      </div>
    </article>
  );
}
