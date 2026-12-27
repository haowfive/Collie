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
      className="fixed right-4 bottom-4 z-50 w-80 glass-popover rounded-2xl p-3.5 space-y-2.5"
      role="status"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <span
            className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
            style={{
              background: "var(--collie-warning-soft)",
              color: "var(--collie-warning)",
            }}
          >
            <Clock className="w-3.5 h-3.5" strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-semibold">
              已移入「{bubble.targetListTitle}」，尚未记工时
            </div>
            <div
              className="text-[11px] truncate mt-0.5"
              style={{ color: "var(--collie-text-secondary)" }}
            >
              #{bubble.issueIid} {bubble.issueTitle}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={dismiss}
          className="glass-pill w-6 h-6 rounded-md flex items-center justify-center shrink-0"
          aria-label="关闭"
        >
          <X className="w-3 h-3" />
        </button>
      </div>

      <div
        className="text-[11px]"
        style={{ color: "var(--collie-text-muted)" }}
      >
        {bubble.loadingSuggestion
          ? "正在分析 T3 会话与 Git 提交活跃时长..."
          : bubble.suggestion
          ? `参考：${bubble.suggestion.basisSummary}`
          : "点击下方快捷胶囊 1 秒补录实际工时"}
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleLog(primaryDuration)}
          className="glass-btn-primary h-7 px-3 rounded-lg text-xs font-medium tabular-nums"
        >
          记 {primaryDuration}
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleLog(secondaryDuration)}
          className="glass-pill h-7 px-2.5 rounded-lg text-xs font-medium tabular-nums"
        >
          {secondaryDuration}
        </button>
        <button
          type="button"
          onClick={dismiss}
          className="glass-pill h-7 px-2.5 rounded-lg text-xs ml-auto"
        >
          稍后
        </button>
      </div>
    </div>
  );
}
