import { useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  GitPullRequest,
  MessageSquare,
  WifiOff,
} from "lucide-react";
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
  sortBoardIssues,
  UNASSIGNED_MEMBER_ID,
  type ClassifiedIssueCard,
} from "../utils/boardHelpers";
import { LabelChip, UserAvatar } from "./CollieMark";

interface IssueBoardProps {
  project: ProjectConfig;
  snapshot: ProjectSnapshot;
  board: BoardInfo;
}

interface CardDragPayload {
  type: "card";
  issueIid: number;
  issueId: number;
  fromListId: string;
  card: ClassifiedIssueCard;
}

interface ColumnDropPayload {
  type: "column";
  listId: string;
}

function cardSortableId(listId: string, issueIid: number): string {
  return `card:${listId}:${issueIid}`;
}

export function IssueBoard({ project, snapshot, board }: IssueBoardProps) {
  const settings = useCollieStore((s) => s.settings);
  const scopeFilter = useCollieStore((s) => s.scopeFilter);
  const milestoneFilter = useCollieStore((s) => s.milestoneFilter);
  const memberFilter = useCollieStore((s) => s.memberFilter);
  const boardSortMode = useCollieStore((s) => s.boardSortMode);
  const selectedItem = useCollieStore((s) => s.selectedItem);

  const moveIssue = useCollieStore((s) => s.moveIssue);
  const reorderIssue = useCollieStore((s) => s.reorderIssue);
  const syncProject = useCollieStore((s) => s.syncProject);
  const openDetail = useCollieStore((s) => s.openDetail);
  const showToast = useCollieStore((s) => s.showToast);

  const [activeDrag, setActiveDrag] = useState<CardDragPayload | null>(null);
  const [overListId, setOverListId] = useState<string | null>(null);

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
    const matched = snapshot.issues.filter((issue) => {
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
      if (memberFilter === UNASSIGNED_MEMBER_ID) {
        if (issue.assignees.length > 0) return false;
      } else if (
        memberFilter !== null &&
        !issue.assignees.some((a) => a.id === memberFilter)
      ) {
        return false;
      }
      return true;
    });
    return sortBoardIssues(matched, boardSortMode);
  }, [
    snapshot.issues,
    scopeFilter,
    account,
    milestoneFilter,
    memberFilter,
    boardSortMode,
  ]);

  const columns = useMemo(
    () => classifyIssuesIntoLists(board, filteredIssues),
    [board, filteredIssues]
  );

  const handleDragStart = (event: DragStartEvent) => {
    const payload = event.active.data.current as CardDragPayload | undefined;
    if (payload?.type === "card") {
      setActiveDrag(payload);
      setOverListId(payload.fromListId);
    }
  };

  const handleDragOver = (event: DragOverEvent) => {
    const overData = event.over?.data.current as
      | CardDragPayload
      | ColumnDropPayload
      | undefined;
    if (!overData) {
      setOverListId(null);
      return;
    }
    setOverListId(
      overData.type === "card" ? overData.fromListId : overData.listId
    );
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const payload = event.active.data.current as CardDragPayload | undefined;
    const overData = event.over?.data.current as
      | CardDragPayload
      | ColumnDropPayload
      | undefined;
    setActiveDrag(null);
    setOverListId(null);

    if (!payload || payload.type !== "card" || !overData || snapshot.offline) {
      return;
    }

    const targetListId =
      overData.type === "card" ? overData.fromListId : overData.listId;
    if (!targetListId) return;

    // Same-column reordering
    if (payload.fromListId === targetListId) {
      if (boardSortMode !== "board") {
        if (overData.type === "card" && overData.issueIid !== payload.issueIid) {
          showToast("当前为固定排序，切回「看板顺序」即可拖拽调整位置", "info");
        }
        return;
      }
      if (overData.type !== "card" || overData.issueIid === payload.issueIid) {
        return;
      }
      const col = columns.find((c) => c.list.id === targetListId);
      if (!col) return;
      const oldIndex = col.cards.findIndex(
        (c) => c.issue.iid === payload.issueIid
      );
      const newIndex = col.cards.findIndex(
        (c) => c.issue.iid === overData.issueIid
      );
      if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;

      const reordered = arrayMove(col.cards, oldIndex, newIndex);
      const moveAfterId = reordered[newIndex - 1]?.issue.id ?? null;
      const moveBeforeId = reordered[newIndex + 1]?.issue.id ?? null;
      void reorderIssue(project.id, payload.issueIid, moveAfterId, moveBeforeId);
      return;
    }

    // Cross-column move (+ optional landing position when dropped onto a card in board order)
    let position:
      | { moveAfterId: number | null; moveBeforeId: number | null }
      | undefined;
    if (boardSortMode === "board" && overData.type === "card") {
      const targetCol = columns.find((c) => c.list.id === targetListId);
      if (targetCol) {
        const targetCards = targetCol.cards.filter(
          (c) => c.issue.iid !== payload.issueIid
        );
        const overIndex = targetCards.findIndex(
          (c) => c.issue.iid === overData.issueIid
        );
        if (overIndex >= 0) {
          position = {
            moveAfterId: targetCards[overIndex - 1]?.issue.id ?? null,
            moveBeforeId: targetCards[overIndex]?.issue.id ?? null,
          };
        }
      }
    }

    void moveIssue(
      project.id,
      payload.issueIid,
      board.id,
      payload.fromListId,
      targetListId,
      position
    );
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
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={() => {
          setActiveDrag(null);
          setOverListId(null);
        }}
      >
        <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden collie-scroll p-6">
          <div className="h-full flex items-stretch gap-5 min-w-max">
            {columns.map(({ list, cards }) => (
              <BoardColumnView
                key={list.id}
                list={list}
                cards={cards}
                disabled={snapshot.offline}
                allowReorder={boardSortMode === "board"}
                isColumnHighlighted={
                  activeDrag !== null && overListId === list.id
                }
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
  allowReorder,
  isColumnHighlighted,
  selectedIssueIid,
  onSelectCard,
}: {
  list: BoardList;
  cards: ClassifiedIssueCard[];
  disabled: boolean;
  allowReorder: boolean;
  isColumnHighlighted: boolean;
  selectedIssueIid: number | null;
  onSelectCard: (issue: IssueItem) => void;
}) {
  const { isOver, setNodeRef } = useDroppable({
    id: `col:${list.id}`,
    disabled,
    data: {
      type: "column",
      listId: list.id,
    } satisfies ColumnDropPayload,
  });

  const highlighted = isOver || isColumnHighlighted;
  const sortableItems = useMemo(
    () => cards.map((c) => cardSortableId(list.id, c.issue.iid)),
    [cards, list.id]
  );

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
        borderColor: highlighted ? "var(--collie-accent)" : "transparent",
        boxShadow: highlighted
          ? "0 0 0 2px var(--collie-accent-soft)"
          : undefined,
      }}
    >
      {/* Clean Column Header */}
      <div className="px-1.5 pb-2.5 flex items-center justify-between gap-2 shrink-0">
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

      {/* Cards — extra inset padding prevents clipping top/side borders, hover lift & focus ring */}
      <div className="flex-1 min-h-0 overflow-y-auto collie-scroll space-y-2.5 -mx-1 px-1 pt-1.5 pb-2">
        <SortableContext
          items={sortableItems}
          strategy={verticalListSortingStrategy}
        >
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
              <SortableIssueCard
                key={`${list.id}:${card.issue.iid}`}
                card={card}
                disabled={disabled}
                animateSort={allowReorder}
                isSelected={selectedIssueIid === card.issue.iid}
                onSelect={() => onSelectCard(card.issue)}
              />
            ))
          )}
        </SortableContext>
      </div>
    </div>
  );
}

function SortableIssueCard({
  card,
  disabled,
  animateSort,
  isSelected,
  onSelect,
}: {
  card: ClassifiedIssueCard;
  disabled: boolean;
  animateSort: boolean;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: cardSortableId(card.listId, card.issue.iid),
    disabled,
    data: {
      type: "card",
      issueIid: card.issue.iid,
      issueId: card.issue.id,
      fromListId: card.listId,
      card,
    } satisfies CardDragPayload,
  });

  const style = animateSort
    ? {
        transform: CSS.Transform.toString(transform),
        transition,
      }
    : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      onClick={onSelect}
      className={isDragging ? "opacity-30" : ""}
    >
      <IssueCardContent
        issue={card.issue}
        remainingLabels={card.remainingLabels}
        isSelected={isSelected}
      />
    </div>
  );
}

function IssueCardContent({
  issue,
  remainingLabels,
  isSelected,
  isOverlay = false,
}: {
  issue: IssueItem;
  remainingLabels: LabelInfo[];
  isSelected: boolean;
  isOverlay?: boolean;
}) {
  const missingTime = isMissingActualTime(issue);
  const firstAssignee = issue.assignees[0] ?? null;
  const visibleLabels = remainingLabels.slice(0, 2);
  const hasLine2 =
    visibleLabels.length > 0 || issue.hasMentionForMe || missingTime;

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

      {/* Tier 3: 11.5px mono #iid + quiet avatar/counts */}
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
      </div>
    </article>
  );
}
