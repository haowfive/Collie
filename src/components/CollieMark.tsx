import { useEffect, useRef, useState } from "react";
import type { LabelInfo, LinkedThreadInfo, UserRef } from "../types/collie";
import collieMarkUrl from "../assets/collie-mark.png";

export function CollieMark({
  className = "w-5 h-5",
  interactive = true,
}: {
  className?: string;
  interactive?: boolean;
}) {
  const [playNonce, setPlayNonce] = useState(0);
  const [mode, setMode] = useState<"idle" | "hop" | "flip">("idle");
  const streakRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const triggerPlay = () => {
    if (!interactive) return;
    streakRef.current += 1;
    const nextMode = streakRef.current % 5 === 0 ? "flip" : "hop";
    setMode(nextMode);
    setPlayNonce((n) => n + 1);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setMode("idle");
    }, nextMode === "flip" ? 720 : 640);
  };

  const iconMask = (
    <span
      key={playNonce}
      aria-hidden="true"
      className={`block w-full h-full transition-transform duration-150 ${
        interactive ? "group-hover:scale-110 group-hover:-rotate-3" : ""
      } ${
        mode === "flip"
          ? "collie-animate-flip"
          : mode === "hop"
            ? "collie-animate-hop"
            : ""
      }`}
      style={{
        backgroundColor: "currentColor",
        WebkitMaskImage: `url(${collieMarkUrl})`,
        maskImage: `url(${collieMarkUrl})`,
        WebkitMaskRepeat: "no-repeat",
        maskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
        maskPosition: "center",
        WebkitMaskSize: "contain",
        maskSize: "contain",
      }}
    />
  );

  if (!interactive) {
    return (
      <span className={`inline-block shrink-0 ${className}`}>{iconMask}</span>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        triggerPlay();
      }}
      title="摸摸边牧"
      aria-label="Collie 边牧"
      className={`group relative inline-flex items-center justify-center shrink-0 cursor-pointer select-none focus:outline-none ${className}`}
    >
      {iconMask}
      {mode !== "idle" && (
        <svg
          key={`bark-${playNonce}`}
          viewBox="0 0 14 14"
          fill="none"
          aria-hidden="true"
          className="collie-animate-bark pointer-events-none absolute -top-1.5 -right-2.5 w-3.5 h-3.5"
        >
          <path
            d="M2.5 9.5L6.5 6.5M4.5 11.5L9.5 10.2M2 6L4.8 2.2"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      )}
    </button>
  );
}

export function LabelChip({
  label,
  compact = false,
}: {
  label: LabelInfo;
  compact?: boolean;
}) {
  const dotColor = label.color || "#64748b";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md font-medium leading-none truncate max-w-[140px] ${
        compact ? "px-1.5 py-1 text-[11.5px]" : "px-2 py-1 text-[12px]"
      }`}
      style={{
        background: "var(--collie-glass-subtle)",
        border: "1px solid var(--collie-border)",
        color: "var(--collie-text-secondary)",
      }}
      title={label.name}
    >
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{ backgroundColor: dotColor }}
      />
      <span className="truncate">{label.name}</span>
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
  let dotColor = "";
  let bg = "";
  let fg = "";
  let label = "";
  let title = "";

  if (thread.waitingForInput || thread.status === "waiting") {
    dotColor = "var(--collie-warning)";
    bg = "var(--collie-warning-soft)";
    fg = "var(--collie-warning)";
    label = "等回复";
    title = "T3 Code 会话等待回复";
  } else if (thread.status === "running") {
    dotColor = "var(--collie-accent)";
    bg = "var(--collie-accent-soft)";
    fg = "var(--collie-accent-text)";
    label = "运行中";
    title = "T3 Code 会话运行中";
  } else if (thread.status === "completed") {
    dotColor = "var(--collie-success)";
    bg = "var(--collie-success-soft)";
    fg = "var(--collie-success)";
    label = "已完成";
    title = "关联会话已完成";
  } else {
    return null;
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md font-medium leading-none shrink-0 ${
        compact ? "px-1.5 py-1 text-[11.5px]" : "px-2 py-1 text-[12px]"
      }`}
      style={{ background: bg, color: fg }}
      title={title}
    >
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{ backgroundColor: dotColor }}
      />
      {label}
    </span>
  );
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
      ? "w-4 h-4 text-[10px]"
      : size === "md"
      ? "w-6 h-6 text-[11.5px]"
      : "w-5 h-5 text-[11px]";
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
