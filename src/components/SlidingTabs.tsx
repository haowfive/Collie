import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export interface SlidingSegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  title?: string;
  disabled?: boolean;
}

interface SlidingSegmentedProps<T extends string> {
  options: ReadonlyArray<SlidingSegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: "xs" | "sm" | "md";
  fullWidth?: boolean;
  className?: string;
}

export function SlidingSegmented<T extends string>({
  options,
  value,
  onChange,
  size = "sm",
  fullWidth = false,
  className = "",
}: SlidingSegmentedProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const hasMeasuredRef = useRef(false);
  const [thumb, setThumb] = useState<{
    left: number;
    width: number;
    ready: boolean;
    animated: boolean;
  }>({ left: 0, width: 0, ready: false, animated: false });

  const measure = useCallback(
    (animate: boolean) => {
      const container = containerRef.current;
      const activeEl = itemRefs.current.get(value);
      if (!container || !activeEl) return;
      const left = activeEl.offsetLeft;
      const width = activeEl.offsetWidth;
      if (width <= 0) return;
      const shouldAnimate = animate && hasMeasuredRef.current;
      hasMeasuredRef.current = true;
      setThumb((prev) => {
        if (prev.ready && prev.left === left && prev.width === width) {
          return prev;
        }
        return {
          left,
          width,
          ready: true,
          animated: shouldAnimate,
        };
      });
    },
    [value]
  );

  const measureRef = useRef(measure);
  measureRef.current = measure;

  useLayoutEffect(() => {
    measure(true);
  }, [measure, options.length]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let initial = true;
    const ro = new ResizeObserver(() => {
      if (initial) {
        initial = false;
        return;
      }
      measureRef.current(false);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const sizeClass =
    size === "xs"
      ? "h-6 px-2 text-[11.5px] rounded-[6px]"
      : size === "md"
        ? "h-8 px-3 text-[13px] rounded-[8px]"
        : "h-7 px-2.5 text-[12.5px] rounded-[7px]";

  const trackClass =
    size === "xs"
      ? "p-[2px] rounded-[8px]"
      : size === "md"
        ? "p-[3px] rounded-[11px]"
        : "p-[3px] rounded-[10px]";

  const thumbRadius =
    size === "xs"
      ? "rounded-[6px] top-[2px] bottom-[2px]"
      : size === "md"
        ? "rounded-[8px] top-[3px] bottom-[3px]"
        : "rounded-[7px] top-[3px] bottom-[3px]";

  return (
    <div
      ref={containerRef}
      role="tablist"
      className={`relative ${fullWidth ? "flex w-full" : "inline-flex"} items-center select-none border ${trackClass} ${className}`}
      style={{
        background: "var(--collie-glass-hover)",
        borderColor: "var(--collie-border-strong)",
      }}
    >
      {thumb.ready && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute left-0 border ${thumbRadius}`}
          style={{
            width: `${thumb.width}px`,
            transform: `translate3d(${thumb.left}px, 0, 0)`,
            background: "var(--collie-glass-strong)",
            borderColor: "var(--collie-border-strong)",
            boxShadow:
              "0 1px 3px rgba(15, 23, 42, 0.08), 0 1px 1px rgba(15, 23, 42, 0.04)",
            transition: thumb.animated
              ? "transform 260ms cubic-bezier(0.22, 1, 0.36, 1), width 260ms cubic-bezier(0.22, 1, 0.36, 1)"
              : "none",
            willChange: "transform, width",
          }}
        />
      )}

      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(node) => {
              if (node) itemRefs.current.set(opt.value, node);
              else itemRefs.current.delete(opt.value);
            }}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={opt.disabled}
            title={opt.title}
            onClick={() => {
              if (!opt.disabled && opt.value !== value) {
                onChange(opt.value);
              }
            }}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 font-medium whitespace-nowrap transition-colors duration-150 ${
              fullWidth ? "flex-1" : ""
            } ${sizeClass} disabled:opacity-40 disabled:cursor-not-allowed`}
            style={{
              color: active
                ? "var(--collie-text-primary)"
                : "var(--collie-text-secondary)",
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export interface SlidingUnderlineTabItem<T extends string> {
  value: T;
  content: ReactNode;
  className?: string;
}

interface SlidingUnderlineTabsProps<T extends string> {
  items: ReadonlyArray<SlidingUnderlineTabItem<T>>;
  value: T;
  onChange: (value: T) => void;
  insetX?: number;
  className?: string;
}

export function SlidingUnderlineTabs<T extends string>({
  items,
  value,
  onChange,
  insetX = 0,
  className = "",
}: SlidingUnderlineTabsProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const hasMeasuredRef = useRef(false);
  const [bar, setBar] = useState<{
    left: number;
    width: number;
    ready: boolean;
    animated: boolean;
  }>({ left: 0, width: 0, ready: false, animated: false });

  const measure = useCallback(
    (animate: boolean) => {
      const activeEl = itemRefs.current.get(value);
      if (!activeEl) return;
      const rawWidth = activeEl.offsetWidth;
      if (rawWidth <= 0) return;
      const width = Math.max(12, rawWidth - insetX * 2);
      const left = activeEl.offsetLeft + insetX;
      const shouldAnimate = animate && hasMeasuredRef.current;
      hasMeasuredRef.current = true;
      setBar((prev) => {
        if (prev.ready && prev.left === left && prev.width === width) {
          return prev;
        }
        return {
          left,
          width,
          ready: true,
          animated: shouldAnimate,
        };
      });
    },
    [value, insetX]
  );

  const measureRef = useRef(measure);
  measureRef.current = measure;

  useLayoutEffect(() => {
    measure(true);
  }, [measure, items.length]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let initial = true;
    const ro = new ResizeObserver(() => {
      if (initial) {
        initial = false;
        return;
      }
      measureRef.current(false);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={containerRef}
      role="tablist"
      className={`relative flex items-stretch ${className}`}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            ref={(node) => {
              if (node) itemRefs.current.set(item.value, node);
              else itemRefs.current.delete(item.value);
            }}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.value)}
            className={`relative whitespace-nowrap shrink-0 transition-colors duration-150 ${item.className ?? ""}`}
            style={{
              color: active
                ? "var(--collie-text-primary)"
                : "var(--collie-text-secondary)",
            }}
          >
            {item.content}
          </button>
        );
      })}
      {bar.ready && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-full"
          style={{
            width: `${bar.width}px`,
            transform: `translate3d(${bar.left}px, 0, 0)`,
            background: "var(--collie-accent)",
            transition: bar.animated
              ? "transform 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1)"
              : "none",
            willChange: "transform, width",
          }}
        />
      )}
    </div>
  );
}

interface SlidingSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}

export function SlidingSwitch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
}: SlidingSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className="relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full border transition-colors duration-200 disabled:opacity-45 disabled:cursor-not-allowed"
      style={{
        background: checked
          ? "var(--collie-accent)"
          : "var(--collie-border-strong)",
        borderColor: checked ? "var(--collie-accent)" : "transparent",
      }}
    >
      <span
        aria-hidden="true"
        className="inline-block h-[16px] w-[16px] rounded-full bg-white shadow-sm"
        style={{
          transform: checked
            ? "translate3d(18px, 0, 0)"
            : "translate3d(2px, 0, 0)",
          transition: "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      />
    </button>
  );
}
