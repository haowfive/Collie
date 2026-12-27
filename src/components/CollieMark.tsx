import { useEffect, useRef, useState } from "react";
import type { LabelInfo, LinkedThreadInfo, UserRef } from "../types/collie";
import collieBodyUrl from "../assets/collie-body.png";
import collieTailUrl from "../assets/collie-tail.png";

const maskStyle = (url: string) => ({
  backgroundColor: "currentColor",
  WebkitMaskImage: `url(${url})`,
  maskImage: `url(${url})`,
  WebkitMaskRepeat: "no-repeat",
  maskRepeat: "no-repeat",
  WebkitMaskPosition: "center",
  maskPosition: "center",
  WebkitMaskSize: "contain",
  maskSize: "contain",
});

export function CollieMark({
  className = "w-5 h-5",
  interactive = true,
}: {
  className?: string;
  interactive?: boolean;
}) {
  const [wagNonce, setWagNonce] = useState(0);
  const [wagging, setWagging] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const triggerWag = () => {
    if (!interactive) return;
    setWagging(true);
    setWagNonce((n) => n + 1);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setWagging(false);
    }, 680);
  };

  const layers = (
    <>
      <span
        aria-hidden="true"
        className="absolute inset-0 block"
        style={maskStyle(collieBodyUrl)}
      />
      <span
        key={wagNonce}
        aria-hidden="true"
        className={`absolute inset-0 block collie-tail-layer ${
          wagging ? "collie-animate-wag" : ""
        }`}
        style={maskStyle(collieTailUrl)}
      />
    </>
  );

  if (!interactive) {
    return (
      <span className={`relative inline-block shrink-0 ${className}`}>
        {layers}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        triggerWag();
      }}
      title="摸摸边牧"
      aria-label="Collie 边牧"
      className={`relative inline-flex items-center justify-center shrink-0 cursor-pointer select-none focus:outline-none ${className}`}
    >
      {layers}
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
