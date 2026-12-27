import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, X } from "lucide-react";
import { api } from "../services/bridge";
import { useCollieStore } from "../stores/useCollieStore";
import type { IssueItem, TimeSuggestion } from "../types/collie";
import {
  isIssueAssignedToUser,
  isMissingActualTime,
} from "../utils/boardHelpers";

const BASE_DURATIONS = ["30m", "1h", "2h", "4h"];

export function MissingTimeModal() {
  const showMissingTime = useCollieStore((s) => s.showMissingTime);
  const settings = useCollieStore((s) => s.settings);
  const activeView = useCollieStore((s) => s.activeView);
  const activeProjectId = useCollieStore((s) => s.activeProjectId);
  const scopeFilter = useCollieStore((s) => s.scopeFilter);
  const snapshots = useCollieStore((s) => s.snapshots);

  const setShowMissingTime = useCollieStore((s) => s.setShowMissingTime);
  const logSpentTime = useCollieStore((s) => s.logSpentTime);
  const openDetail = useCollieStore((s) => s.openDetail);

  const [includeBacklog, setIncludeBacklog] = useState(false);
  const [suggestions, setSuggestions] = useState<Record<string, TimeSuggestion>>(
    {}
  );
  const [customOpenKey, setCustomOpenKey] = useState<string | null>(null);
  const [customValue, setCustomValue] = useState("");
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);
  const requestedKeysRef = useRef<Set<string>>(new Set());

  const missingIssues = useMemo(() => {
    if (!showMissingTime || !settings) return [];
    const accountsById = new Map(settings.accounts.map((a) => [a.id, a]));
    const projects =
      activeView === "project" && activeProjectId
        ? settings.projects.filter((p) => p.id === activeProjectId)
        : settings.projects.filter((p) => p.enabled);

    const list: IssueItem[] = [];
    for (const proj of projects) {
      const snap = snapshots[proj.id];
      if (!snap) continue;
      const acc = accountsById.get(proj.accountId);
      const limitToMine =
        activeView === "overview"
          ? proj.role === "participant" || scopeFilter === "mine"
          : scopeFilter === "mine";

      for (const issue of snap.issues) {
        if (issue.timeStats.totalTimeSpent > 0) continue;
        if (!includeBacklog && !isMissingActualTime(issue)) continue;
        if (
          limitToMine &&
          !isIssueAssignedToUser(issue, acc?.userId, acc?.username)
        ) {
          continue;
        }
        list.push(issue);
      }
    }
    return list;
  }, [
    showMissingTime,
    settings,
    activeView,
    activeProjectId,
    scopeFilter,
    snapshots,
    includeBacklog,
  ]);

  useEffect(() => {
    if (!showMissingTime) {
      requestedKeysRef.current.clear();
      return;
    }
    if (missingIssues.length === 0) return;
    let cancelled = false;

    for (const issue of missingIssues) {
      const key = `${issue.projectId}:${issue.iid}`;
      if (requestedKeysRef.current.has(key)) continue;
      requestedKeysRef.current.add(key);
      api
        .estimateIssueTime(issue.projectId, issue.iid)
        .then((res) => {
          if (!cancelled) {
            setSuggestions((prev) => ({ ...prev, [key]: res }));
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [showMissingTime, missingIssues]);

  if (!showMissingTime) return null;

  const handleLog = async (issue: IssueItem, duration: string) => {
    const clean = duration.trim();
    if (!clean) return;
    const key = `${issue.projectId}:${issue.iid}`;
    setSubmittingKey(key);
    try {
      await logSpentTime(issue.projectId, issue.iid, clean);
      setCustomOpenKey(null);
      setCustomValue("");
    } finally {
      setSubmittingKey(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
      style={{ background: "var(--collie-backdrop)" }}
      onClick={() => setShowMissingTime(false)}
    >
      <div
        className="glass-popover w-full max-w-2xl rounded-2xl overflow-hidden flex flex-col max-h-[84vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-6 py-5 border-b flex items-center justify-between gap-3"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <div className="flex items-center gap-2.5">
            <Clock
              className="w-4 h-4"
              strokeWidth={1.6}
              style={{ color: "var(--collie-warning)" }}
            />
            <h2 className="text-[16px] font-semibold tracking-[-0.01em]">
              缺工时 Issue
            </h2>
            <span className="collie-mono-meta">{missingIssues.length}</span>
          </div>

          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeBacklog}
                onChange={(e) => setIncludeBacklog(e.target.checked)}
                className="rounded accent-[var(--collie-accent)]"
              />
              <span style={{ color: "var(--collie-text-secondary)" }}>
                包含待办
              </span>
            </label>
            <button
              type="button"
              onClick={() => setShowMissingTime(false)}
              className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
              aria-label="关闭"
            >
              <X className="w-4 h-4" strokeWidth={1.6} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto collie-scroll px-6 py-4">
          {missingIssues.length === 0 ? (
            <div
              className="py-16 text-center text-[13.5px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              当前范围内已全部填报实际工时
            </div>
          ) : (
            <div
              className="divide-y"
              style={{ borderColor: "var(--collie-border)" }}
            >
              {missingIssues.map((issue) => {
                const key = `${issue.projectId}:${issue.iid}`;
                const suggestion = suggestions[key];
                const recommended = suggestion?.suggestedLabel;
                const isBusy = submittingKey === key;

                const pills =
                  recommended && !BASE_DURATIONS.includes(recommended)
                    ? ["30m", "1h", recommended, "2h", "4h"]
                    : BASE_DURATIONS;

                return (
                  <div
                    key={key}
                    className="py-4 space-y-2.5"
                    style={{ borderColor: "var(--collie-border)" }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setShowMissingTime(false);
                        openDetail({
                          kind: "issue",
                          projectId: issue.projectId,
                          iid: issue.iid,
                          todoId: issue.todoId,
                        });
                      }}
                      className="text-left w-full group space-y-1"
                    >
                      <div className="collie-mono-meta flex items-center gap-1.5">
                        <span>{issue.projectName}</span>
                        <span>·</span>
                        <span>#{issue.iid}</span>
                        <span>·</span>
                        <span>
                          {issue.state === "closed"
                            ? "Closed"
                            : issue.labels[0]?.name ?? "Opened"}
                        </span>
                      </div>
                      <div className="text-[14px] font-medium leading-[1.5] group-hover:underline">
                        {issue.title}
                      </div>
                    </button>

                    <div
                      className="text-[12.5px]"
                      style={{ color: "var(--collie-text-secondary)" }}
                    >
                      {suggestion
                        ? suggestion.basisSummary
                        : "正在估算活跃时长"}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {pills.map((dur) => {
                        const isRec = recommended === dur;
                        return (
                          <button
                            key={dur}
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleLog(issue, dur)}
                            className={`h-8 px-3 rounded-lg text-[13px] font-medium tabular-nums ${
                              isRec ? "glass-btn-primary" : "glass-pill"
                            }`}
                          >
                            {isRec ? `推荐 ${dur}` : dur}
                          </button>
                        );
                      })}

                      {customOpenKey === key ? (
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            type="text"
                            value={customValue}
                            onChange={(e) => setCustomValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                void handleLog(issue, customValue);
                              }
                            }}
                            placeholder="如 1h30m"
                            autoFocus
                            className="glass-input h-8 w-24 px-2.5 rounded-lg text-[13px] font-mono"
                          />
                          <button
                            type="button"
                            disabled={isBusy || !customValue.trim()}
                            onClick={() => void handleLog(issue, customValue)}
                            className="glass-btn-primary h-8 px-3 rounded-lg text-[13px] font-medium"
                          >
                            确定
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setCustomOpenKey(key);
                            setCustomValue("");
                          }}
                          className="collie-ghost h-8 px-3 rounded-lg text-[13px]"
                        >
                          自定义
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
