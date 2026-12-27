import { Bot, CheckCircle2, MessageCircle } from "lucide-react";
import type { LabelInfo, LinkedThreadInfo, UserRef } from "../types/collie";
import { getContrastingTextColor } from "../utils/boardHelpers";

export function CollieMark({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M5.5 10.5L4 5.2C3.85 4.65 4.42 4.2 4.92 4.48L9.6 7.1C10.35 6.85 11.16 6.72 12 6.72C12.84 6.72 13.65 6.85 14.4 7.1L19.08 4.48C19.58 4.2 20.15 4.65 20 5.2L18.5 10.5C19.15 11.62 19.5 12.92 19.5 14.3C19.5 17.75 16.15 20 12 20C7.85 20 4.5 17.75 4.5 14.3C4.5 12.92 4.85 11.62 5.5 10.5Z"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <path
        d="M12 6.8V14.2M9.2 12.5H9.25M14.75 12.5H14.8M10.4 16.3C11.1 16.85 12.9 16.85 13.6 16.3"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function LabelChip({
  label,
  compact = false,
}: {
  label: LabelInfo;
  compact?: boolean;
}) {
  const bg = label.color || "#64748b";
  const fg = getContrastingTextColor(bg, label.textColor);
  return (
    <span
      className={`inline-flex items-center rounded-md font-medium leading-none truncate max-w-[132px] ${
        compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-1 text-[11px]"
      }`}
      style={{ backgroundColor: bg, color: fg }}
      title={label.name}
    >
      {label.name}
    </span>
  );
}

export function ThreadStatusBadge({
  thread,
  compact = false,
}: {
  thread: LinkedThreadInfo;
  compact?: boolean;
}) {
  if (thread.waitingForInput || thread.status === "waiting") {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md font-medium ${
          compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs"
        }`}
        style={{
          background: "var(--collie-warning-soft)",
          color: "var(--collie-warning)",
        }}
        title="T3 Code 会话等待你的回复"
      >
        <MessageCircle className="w-3 h-3 shrink-0" strokeWidth={1.8} />
        等回复
      </span>
    );
  }
  if (thread.status === "running") {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md font-medium ${
          compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs"
        }`}
        style={{
          background: "var(--collie-accent-soft)",
          color: "var(--collie-accent-text)",
        }}
        title="T3 Code 会话运行中"
      >
        <Bot className="w-3 h-3 shrink-0" strokeWidth={1.8} />
        运行中
      </span>
    );
  }
  if (thread.status === "completed") {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md font-medium ${
          compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs"
        }`}
        style={{
          background: "var(--collie-success-soft)",
          color: "var(--collie-success)",
        }}
        title="关联会话已完成"
      >
        <CheckCircle2 className="w-3 h-3 shrink-0" strokeWidth={1.8} />
        已完成
      </span>
    );
  }
  return null;
}

export function UserAvatar({
  user,
  size = "sm",
}: {
  user?: UserRef | null;
  size?: "xs" | "sm" | "md";
}) {
  const dim =
    size === "xs"
      ? "w-4 h-4 text-[9px]"
      : size === "md"
      ? "w-6 h-6 text-[11px]"
      : "w-5 h-5 text-[10px]";
  const initial = (user?.name || user?.username || "?").slice(0, 1).toUpperCase();

  if (user?.avatarUrl) {
    return (
      <img
        src={user.avatarUrl}
        alt={user.name}
        className={`${dim} rounded-full object-cover border shrink-0`}
        style={{ borderColor: "var(--collie-border)" }}
      />
    );
  }

  return (
    <span
      className={`${dim} inline-flex items-center justify-center rounded-full font-medium shrink-0`}
      style={{
        background: "var(--collie-accent-soft)",
        color: "var(--collie-accent-text)",
      }}
      title={user?.name ?? "未指派"}
    >
      {initial}
    </span>
  );
}
