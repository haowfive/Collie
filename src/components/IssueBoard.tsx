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
  AtSign,
  Clock,
  GitPullRequest,
  MessageSquare,
  Play,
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
        project.role === "manager" &&
        milestoneFilter !== null &&
        issue.milestone?.id !== milestoneFilter
      ) {
        return false;
      }
      if (
        project.role === "manager" &&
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
    project.role,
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
    <div className="h-full flex flex-col min-h-0">
      {snapshot.offline && (
        <div
          className="mx-4 mt-3 rounded-xl px-3 py-2 border flex items-center gap-2 text-xs shrink-0"
          style={{
            background: "var(--collie-warning-soft)",
            borderColor: "rgba(217, 119, 6, 0.25)",
            color: "var(--collie-warning)",
          }}
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>
            暂不可用 · 当前展示上次缓存数据，拖拽写回已暂停
            {snapshot.errorMessage ? `（${snapshot.errorMessage}）` : ""}
          </span>
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveDrag(null)}
      >
        <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden collie-scroll p-3.5">
          <div className="h-full flex items-stretch gap-3 min-w-max">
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
            <div className="w-[272px] opacity-95 rotate-[0.8deg] pointer-events-none">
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
      className="glass-column w-[280px] rounded-2xl flex flex-col max-h-full transition-colors"
      style={{
        borderColor: isOver ? "var(--collie-accent)" : "var(--collie-border)",
        boxShadow: isOver ? "0 0 0 2px var(--collie-accent-soft)" : undefined,
      }}
    >
      {/* Column Header */}
      <div
        className="px-3 py-2.5 flex items-center justify-between gap-2 border-b shrink-0"
        style={{ borderColor: "var(--collie-border)" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: list.color || "#94a3b8" }}
          />
          <h3 className="text-xs font-semibold truncate">{list.title}</h3>
          {listTypeTag && (
            <span
              className="px-1 py-0.5 rounded text-[10px] shrink-0"
              style={{
                background: "var(--collie-glass-bg)",
                color: "var(--collie-text-muted)",
              }}
            >
              {listTypeTag}
            </span>
          )}
        </div>
        <span
          className="tabular-nums text-[11px] font-medium px-1.5 py-0.5 rounded-md shrink-0"
          style={{
            background: "var(--collie-glass-bg)",
            color: "var(--collie-text-muted)",
          }}
        >
          {cards.length}
        </span>
      </div>

      {/* Cards */}
      <div className="flex-1 min-h-0 overflow-y-auto collie-scroll p-2 space-y-2">
        {cards.length === 0 ? (
          <div
            className="py-6 text-center text-[11px] rounded-xl border border-dashed"
            style={{
              borderColor: "var(--collie-border)",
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

  return (
    <article
      className="glass-card rounded-xl p-2.5 cursor-pointer group space-y-2"
      style={{
        borderColor: isSelected ? "var(--collie-accent)" : undefined,
        boxShadow: isOverlay
          ? "var(--collie-shadow-lg)"
          : isSelected
          ? "0 0 0 2px var(--collie-accent-soft)"
          : undefined,
      }}
    >
      {/* Line 1: #iid + Title (2-line clamp) */}
      <div className="flex items-start gap-1.5">
        <span
          className="font-mono tabular-nums text-[11px] font-medium pt-0.5 shrink-0"
          style={{ color: "var(--collie-text-muted)" }}
        >
          #{issue.iid}
        </span>
        <h4 className="text-[12.5px] font-medium leading-snug line-clamp-2 flex-1">
          {issue.title}
        </h4>
      </div>

      {/* Line 2: Original non-column GitLab labels + compact status badges */}
      {(remainingLabels.length > 0 ||
        issue.linkedThread ||
        issue.hasMentionForMe ||
        missingTime) && (
        <div className="flex flex-wrap items-center gap-1">
          {remainingLabels.map((lbl) => (
            <LabelChip key={lbl.name} label={lbl} compact />
          ))}
          {issue.linkedThread && (
            <ThreadStatusBadge thread={issue.linkedThread} compact />
          )}
          {issue.hasMentionForMe && (
            <span
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium"
              style={{
                background: "var(--collie-danger-soft)",
                color: "var(--collie-danger)",
              }}
            >
              <AtSign className="w-2.5 h-2.5" strokeWidth={2} />我
            </span>
          )}
          {missingTime && (
            <span
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium"
              style={{
                background: "var(--collie-warning-soft)",
                color: "var(--collie-warning)",
              }}
            >
              <Clock className="w-2.5 h-2.5" strokeWidth={1.8} />
              缺工时
            </span>
          )}
        </div>
      )}

      {/* Line 3: Assignee + MR count + Comment count + hover quick action */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div
          className="flex items-center gap-2 min-w-0 text-[11px]"
          style={{ color: "var(--collie-text-muted)" }}
        >
          {firstAssignee ? (
            <span className="inline-flex items-center gap-1 min-w-0">
              <UserAvatar user={firstAssignee} size="xs" />
              <span className="truncate max-w-[72px]">{firstAssignee.name}</span>
              {issue.assignees.length > 1 && (
                <span className="tabular-nums">+{issue.assignees.length - 1}</span>
              )}
            </span>
          ) : (
            <span>未指派</span>
          )}
          {issue.mergeRequestsCount > 0 && (
            <span
              className="inline-flex items-center gap-0.5 tabular-nums shrink-0"
              title="关联 MR 数"
            >
              <GitPullRequest className="w-3 h-3" strokeWidth={1.75} />
              {issue.mergeRequestsCount}
            </span>
          )}
          {issue.userNotesCount > 0 && (
            <span
              className="inline-flex items-center gap-0.5 tabular-nums shrink-0"
              title="评论数"
            >
              <MessageSquare className="w-3 h-3" strokeWidth={1.75} />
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
            className="h-6 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
            style={{
              background: "var(--collie-accent-soft)",
              color: "var(--collie-accent-text)",
            }}
          >
            <Play className="w-2.5 h-2.5" strokeWidth={2} />
            {issue.linkedThread ? "继续会话" : "去处理"}
          </button>
        )}
      </div>
    </article>
  );
}
