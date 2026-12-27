import { useEffect, useMemo, useRef, useState } from "react";
import { GitPullRequest, Search, X } from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import { searchIssuesAndMrs } from "../utils/boardHelpers";

export function QuickSearchModal() {
  const open = useCollieStore((s) => s.showQuickSearch);
  const settings = useCollieStore((s) => s.settings);
  const snapshots = useCollieStore((s) => s.snapshots);
  const activeProjectId = useCollieStore((s) => s.activeProjectId);

  const setOpen = useCollieStore((s) => s.setShowQuickSearch);
  const openDetail = useCollieStore((s) => s.openDetail);
  const syncProject = useCollieStore((s) => s.syncProject);

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIndex(0);
    const t = setTimeout(() => inputRef.current?.focus(), 20);
    if (settings) {
      for (const p of settings.projects) {
        if (p.enabled && !snapshots[p.id]) {
          void syncProject(p.id, true);
        }
      }
    }
    return () => clearTimeout(t);
  }, [open]);

  const results = useMemo(() => {
    if (!open || !settings) return [];
    return searchIssuesAndMrs(query, settings.projects, snapshots, activeProjectId);
  }, [open, settings, snapshots, activeProjectId, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const choose = (index: number) => {
    const hit = results[index];
    if (!hit) return;
    setOpen(false);
    openDetail({
      kind: hit.kind,
      projectId: hit.projectId,
      iid: hit.iid,
      todoId: hit.todoId,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4"
      style={{ background: "var(--collie-backdrop)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        className="glass-popover w-full max-w-lg rounded-2xl overflow-hidden flex flex-col max-h-[70vh]"
        role="dialog"
        aria-label="搜索 Issue 或 MR"
      >
        <div
          className="px-4 h-12 flex items-center gap-2.5 border-b shrink-0"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <Search
            className="w-4 h-4 shrink-0"
            strokeWidth={1.6}
            style={{ color: "var(--collie-text-muted)" }}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIndex((i) =>
                  results.length === 0 ? 0 : (i + 1) % results.length
                );
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIndex((i) =>
                  results.length === 0
                    ? 0
                    : (i - 1 + results.length) % results.length
                );
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(selectedIndex);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setOpen(false);
              }
            }}
            placeholder="输入 Issue 号（如 142 / #142）、!MR号 或标题关键词"
            className="flex-1 bg-transparent text-[14px] focus:outline-none"
            style={{ color: "var(--collie-text-primary)" }}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="collie-ghost w-6 h-6 rounded-md flex items-center justify-center"
              aria-label="清空"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.6} />
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto collie-scroll p-2">
          {results.length === 0 ? (
            <div
              className="py-10 text-center text-[13.5px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              未找到匹配的 Issue 或 MR
            </div>
          ) : (
            <div className="space-y-0.5">
              {results.map((hit, idx) => {
                const active = idx === selectedIndex;
                return (
                  <button
                    key={`${hit.kind}-${hit.projectId}-${hit.iid}`}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => choose(idx)}
                    className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 text-left transition-colors"
                    style={{
                      background: active
                        ? "var(--collie-accent-soft)"
                        : "transparent",
                    }}
                  >
                    <div className="min-w-0 flex items-center gap-2.5 flex-1">
                      {hit.kind === "mr" ? (
                        <GitPullRequest
                          className="w-3.5 h-3.5 shrink-0"
                          strokeWidth={1.6}
                          style={{ color: "var(--collie-accent)" }}
                        />
                      ) : (
                        <span
                          className="w-[7px] h-[7px] rounded-full shrink-0"
                          style={{
                            background: hit.statusColor ?? "#64748b",
                          }}
                        />
                      )}
                      <span className="collie-mono-meta shrink-0">
                        {hit.kind === "mr" ? "!" : "#"}
                        {hit.iid}
                      </span>
                      <span
                        className="text-[13.5px] font-medium truncate"
                        style={{ color: "var(--collie-text-primary)" }}
                      >
                        {hit.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {hit.statusLabel && (
                        <span className="collie-mono-meta">
                          {hit.statusLabel}
                        </span>
                      )}
                      <span className="collie-mono-meta">{hit.projectName}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div
          className="px-4 h-9 border-t flex items-center justify-between gap-2 text-[11.5px] shrink-0"
          style={{
            borderColor: "var(--collie-border)",
            color: "var(--collie-text-muted)",
          }}
        >
          <span className="hidden sm:inline truncate">
            支持 #142 精准搜 Issue、!88 搜 MR 或关键词
          </span>
          <span className="collie-mono-meta shrink-0">↑↓ 切换 · ↵ 打开 · Esc 关闭</span>
        </div>
      </div>
    </div>
  );
}
