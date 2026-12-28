import { useEffect, useRef, useState } from "react";
import type { LabelInfo, UserRef } from "../types/collie";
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

function hexLuminance(hexColor: string): number | null {
  const clean = hexColor.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

export function LabelChip({
  label,
  compact = false,
  size,
}: {
  label: LabelInfo;
  compact?: boolean;
  size?: "xs" | "sm" | "md";
}) {
  const resolvedSize = size ?? (compact ? "sm" : "md");
  const baseColor = label.color?.trim() || "#64748b";
  const lum = hexLuminance(baseColor);
  const isVeryLight = lum !== null && lum > 0.72;
  const isVeryDark = lum !== null && lum < 0.28;

  const dotColor = isVeryLight
    ? `color-mix(in srgb, ${baseColor} 72%, #92400e)`
    : baseColor;
  const background = isVeryLight
    ? `color-mix(in srgb, ${baseColor} 22%, transparent)`
    : `color-mix(in srgb, ${baseColor} 13%, transparent)`;
  const borderColor = isVeryLight
    ? `color-mix(in srgb, ${baseColor} 48%, transparent)`
    : `color-mix(in srgb, ${baseColor} 30%, transparent)`;
  const textColor = isVeryLight
    ? `color-mix(in srgb, ${baseColor} 36%, var(--collie-text-primary))`
    : isVeryDark
      ? `color-mix(in srgb, ${baseColor} 70%, var(--collie-text-primary))`
      : `color-mix(in srgb, ${baseColor} 80%, var(--collie-text-primary))`;

  const sizeClass =
    resolvedSize === "xs"
      ? "gap-1 px-1.5 py-[3px] text-[10.5px] max-w-[136px]"
      : resolvedSize === "sm"
        ? "gap-1.5 px-2 py-1 text-[11.5px] max-w-[160px]"
        : "gap-1.5 px-2.5 py-1 text-[12px] max-w-[160px]";

  const dotClass =
    resolvedSize === "xs" ? "w-[5px] h-[5px]" : "w-1.5 h-1.5";

  return (
    <span
      className={`inline-flex items-center rounded-md font-medium leading-none truncate ${sizeClass}`}
      style={{
        background,
        border: `1px solid ${borderColor}`,
        color: textColor,
      }}
      title={label.name}
    >
      <span
        className={`${dotClass} rounded-full shrink-0`}
        style={{ backgroundColor: dotColor }}
      />
      <span className="truncate">{label.name}</span>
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
