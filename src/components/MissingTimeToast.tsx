import { useState } from "react";
import { Clock, X } from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";

export function MissingTimeToast() {
  const bubble = useCollieStore((s) => s.missingTimeBubble);
  const logSpentTime = useCollieStore((s) => s.logSpentTime);
  const dismiss = useCollieStore((s) => s.dismissMissingTimeBubble);

  const [submitting, setSubmitting] = useState(false);

  if (!bubble) return null;

  const primaryDuration = bubble.suggestion?.suggestedLabel || "1.5h";
  const secondaryDuration = primaryDuration === "2h" ? "1h" : "2h";

  const handleLog = async (duration: string) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await logSpentTime(bubble.projectId, bubble.issueIid, duration);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed right-5 bottom-5 z-50 w-[340px] glass-popover rounded-2xl p-5 space-y-3"
      role="status"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <span
            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
            style={{
              background: "var(--collie-warning-soft)",
              color: "var(--collie-warning)",
            }}
          >
            <Clock className="w-4 h-4" strokeWidth={1.6} />
          </span>
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13.5px] font-semibold">
              已移入「{bubble.targetListTitle}」，尚未记工时
            </div>
            <div
              className="text-[12.5px] truncate"
              style={{ color: "var(--collie-text-secondary)" }}
            >
              <span className="collie-mono-meta mr-1.5">
                #{bubble.issueIid}
              </span>
              {bubble.issueTitle}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={dismiss}
          className="collie-ghost w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
          aria-label="关闭"
        >
          <X className="w-3.5 h-3.5" strokeWidth={1.6} />
        </button>
      </div>

      <div
        className="text-[12.5px] leading-[1.5]"
        style={{ color: "var(--collie-text-secondary)" }}
      >
        {bubble.loadingSuggestion
          ? "正在估算活跃时长"
          : bubble.suggestion
          ? bubble.suggestion.basisSummary
          : "一键补录本次工时"}
      </div>

      <div className="flex items-center gap-2 pt-0.5">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleLog(primaryDuration)}
          className="glass-btn-primary h-8 px-3.5 rounded-lg text-[13px] font-medium tabular-nums"
        >
          记 {primaryDuration}
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleLog(secondaryDuration)}
          className="glass-pill h-8 px-3 rounded-lg text-[13px] font-medium tabular-nums"
        >
          {secondaryDuration}
        </button>
        <button
          type="button"
          onClick={dismiss}
          className="collie-ghost h-8 px-3 rounded-lg text-[13px] ml-auto"
        >
          稍后
        </button>
      </div>
    </div>
  );
}
