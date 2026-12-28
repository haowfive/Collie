import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Sparkles,
  WifiOff,
  XCircle,
} from "lucide-react";
import { api } from "../../services/bridge";
import type { ReviewBotHealthStatus } from "../../types/collie";
import type {
  MrReviewActionState,
  MrReviewStageSummary,
} from "../../utils/mrReview";

export function useReviewBotHealth(healthUrl: string) {
  const [status, setStatus] = useState<ReviewBotHealthStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const reqSeqRef = useRef(0);
  const inFlightUrlRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    if (!healthUrl) {
      reqSeqRef.current += 1;
      inFlightUrlRef.current = null;
      setStatus(null);
      setLoading(false);
      return;
    }
    if (inFlightUrlRef.current === healthUrl) return;
    const seq = ++reqSeqRef.current;
    inFlightUrlRef.current = healthUrl;
    setLoading(true);
    try {
      const next = await api.checkReviewBotHealth(healthUrl);
      if (reqSeqRef.current === seq) {
        setStatus(next);
      }
    } catch {
      if (reqSeqRef.current === seq) {
        setStatus({
          reachable: false,
          ok: false,
          mode: null,
          offline: true,
          activeCount: 0,
          queuedCount: 0,
          currentJobs: [],
          error: "无法连接审核服务",
        });
      }
    } finally {
      if (reqSeqRef.current === seq) {
        inFlightUrlRef.current = null;
        setLoading(false);
      }
    }
  }, [healthUrl]);

  useEffect(() => {
    reqSeqRef.current += 1;
    inFlightUrlRef.current = null;
    setStatus(null);
    if (!healthUrl) {
      setLoading(false);
      return;
    }
    void refresh();
  }, [healthUrl, refresh]);

  useEffect(() => {
    if (!healthUrl || !status?.reachable || status.activeCount <= 0) {
      return;
    }
    const timer = setInterval(() => {
      void refresh();
    }, 15_000);
    return () => clearInterval(timer);
  }, [healthUrl, status?.reachable, status?.activeCount, refresh]);

  return { status, loading, refresh };
}

export function MrReviewStageBadge({
  stage,
  size = "sm",
}: {
  stage: MrReviewStageSummary;
  size?: "xs" | "sm";
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border font-medium leading-tight shrink-0 ${
        size === "xs" ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-[11.5px]"
      }`}
      style={{
        background: stage.hasReviewLabel
          ? "var(--collie-glass-strong)"
          : "var(--collie-glass-subtle)",
        borderColor: stage.hasReviewLabel
          ? "var(--collie-border-strong)"
          : "var(--collie-border)",
        color: stage.hasReviewLabel
          ? "var(--collie-text-primary)"
          : "var(--collie-text-muted)",
      }}
      title={`当前审核阶段：${stage.title}`}
    >
      <span
        className={`rounded-full shrink-0 ${
          size === "xs" ? "w-1.5 h-1.5" : "w-2 h-2"
        }`}
        style={{ backgroundColor: stage.color }}
      />
      <span>{stage.title}</span>
    </span>
  );
}

export function RequestReviewButton({
  action,
  loading,
  offline,
  size = "sm",
  onClick,
}: {
  action: MrReviewActionState;
  loading: boolean;
  offline: boolean;
  size?: "xs" | "sm" | "md";
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const isDisabled = offline || loading || action.disabled;
  const sizeClass =
    size === "xs"
      ? "h-6 px-2 text-[11.5px] gap-1"
      : size === "md"
        ? "h-8 px-3 text-[12.5px] gap-1.5"
        : "h-7 px-2.5 text-[12.5px] gap-1";
  const iconClass = size === "md" ? "w-3.5 h-3.5" : "w-3 h-3";

  return (
    <button
      type="button"
      disabled={isDisabled}
      onClick={onClick}
      className={`${sizeClass} rounded-lg font-sans font-medium inline-flex items-center border transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0 hover:bg-[var(--collie-glass-hover)]`}
      style={{
        background: "var(--collie-glass-strong)",
        borderColor: "var(--collie-border-strong)",
        color:
          action.kind === "running"
            ? "var(--collie-accent-text)"
            : "var(--collie-text-primary)",
      }}
      title={
        offline
          ? "当前离线，无法更新 MR 标签"
          : action.kind === "running"
            ? "AI 审核正在进行中"
            : action.kind === "queued"
              ? "已带有触发标签，等待审核服务拉取"
              : "通过标准 GitLab API 打上审核触发标签"
      }
    >
      {loading || action.kind === "running" ? (
        <Loader2 className={`${iconClass} animate-spin`} strokeWidth={1.7} />
      ) : (
        <Sparkles className={iconClass} strokeWidth={1.7} />
      )}
      <span>{loading ? "标记中" : action.label}</span>
    </button>
  );
}

export function ReviewBotHealthBadge({
  healthUrl,
  status,
  loading,
  onRefresh,
}: {
  healthUrl: string;
  status: ReviewBotHealthStatus | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  const isReachable = Boolean(status?.reachable && status?.ok);
  const isActive = isReachable && (status?.activeCount ?? 0) > 0;
  const isIntranetOffline = isReachable && Boolean(status?.offline);

  let dotColor = "#94a3b8";
  let textColor = "var(--collie-text-muted)";
  let bg = "var(--collie-glass-subtle)";
  let label = loading && !status ? "检查审核服务" : "审核服务离线";

  if (isActive) {
    dotColor = "#6366F1";
    textColor = "var(--collie-accent-text)";
    bg = "var(--collie-accent-soft)";
    label = `审核中 (${status!.activeCount})`;
  } else if (isIntranetOffline) {
    dotColor = "#F59E0B";
    textColor = "var(--collie-warning)";
    bg = "var(--collie-warning-soft)";
    label = "内网离线";
  } else if (isReachable) {
    dotColor = "#0E8A16";
    textColor = "var(--collie-success)";
    bg = "var(--collie-success-soft)";
    label = "审核在线";
  }

  const jobSummary =
    status?.currentJobs && status.currentJobs.length > 0
      ? ` · 当前任务: ${status.currentJobs
          .map((j) => `${j.project || ""} !${j.mrIid}`.trim())
          .join(", ")}`
      : "";
  const tooltip = status?.reachable
    ? `${healthUrl} · mode=${status.mode || "unknown"} · 队列=${status.queuedCount}${jobSummary}（点击刷新）`
    : `${healthUrl} · ${status?.error || "不可达"}（点击重试）`;

  return (
    <button
      type="button"
      onClick={onRefresh}
      disabled={loading}
      title={tooltip}
      className="h-7 px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 transition-opacity hover:opacity-85 shrink-0"
      style={{
        background: bg,
        borderColor: "var(--collie-border)",
        color: textColor,
      }}
    >
      {isActive ? (
        <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.8} />
      ) : (
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: dotColor }}
        />
      )}
      <span>{label}</span>
      {isReachable && status?.mode === "dry-run" && (
        <span className="collie-mono-meta opacity-75">dry-run</span>
      )}
      {isReachable && (status?.queuedCount ?? 0) > 0 && (
        <span className="collie-mono-meta">+{status!.queuedCount}</span>
      )}
      <RefreshCw
        className={`w-3 h-3 opacity-60 ${loading ? "animate-spin" : ""}`}
        strokeWidth={1.6}
      />
    </button>
  );
}

export function MrOfflineBanner({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      className="rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-[13px]"
      style={{
        background: "var(--collie-warning-soft)",
        color: "var(--collie-warning)",
      }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <WifiOff className="w-4 h-4 shrink-0" strokeWidth={1.6} />
        <span className="truncate">暂不可用，当前显示上次缓存的 MR 列表</span>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="h-7 px-2.5 rounded-lg text-[12.5px] font-medium shrink-0 transition-opacity hover:opacity-80"
        style={{
          background: "var(--collie-glass-strong)",
          color: "var(--collie-text-primary)",
        }}
      >
        重试
      </button>
    </div>
  );
}

export function MrCiStatusBadge({
  status,
  compact = false,
}: {
  status?: string | null;
  compact?: boolean;
}) {
  if (!status) return null;
  if (status === "success") {
    return (
      <span
        className="inline-flex items-center gap-1 font-sans text-[11.5px]"
        style={{ color: "var(--collie-success)" }}
        title="CI 通过"
      >
        <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.6} />
        {!compact && "通过"}
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span
        className="inline-flex items-center gap-1 font-sans text-[11.5px] font-medium"
        style={{ color: "var(--collie-danger)" }}
        title="CI 失败"
      >
        <XCircle className="w-3.5 h-3.5" strokeWidth={1.6} />
        {!compact && "失败"}
      </span>
    );
  }
  if (status === "running") {
    return (
      <span
        className="inline-flex items-center gap-1 font-sans text-[11.5px]"
        style={{ color: "var(--collie-accent-text)" }}
        title="CI 运行中"
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.6} />
        {!compact && "运行中"}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 font-sans text-[11.5px]"
      style={{ color: "var(--collie-warning)" }}
      title={`CI: ${status}`}
    >
      <Clock className="w-3.5 h-3.5" strokeWidth={1.6} />
      {!compact && status}
    </span>
  );
}
