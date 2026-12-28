import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, GitPullRequest, Search, UserX, X } from "lucide-react";
import { useCollieStore } from "../stores/useCollieStore";
import { searchIssuesAndMrs, type QuickSearchHit } from "../utils/boardHelpers";

export function QuickSearchModal() {
  const open = useCollieStore((s) => s.showQuickSearch);
  const settings = useCollieStore((s) => s.settings);
  const snapshots = useCollieStore((s) => s.snapshots);
  const activeView = useCollieStore((s) => s.activeView);
  const activeProjectId = useCollieStore((s) => s.activeProjectId);

  const setOpen = useCollieStore((s) => s.setShowQuickSearch);
  const openDetail = useCollieStore((s) => s.openDetail);
  const syncProject = useCollieStore((s) => s.syncProject);

  const enabledProjects = useMemo(
    () => (settings?.projects ?? []).filter((p) => p.enabled),
    [settings]
  );

  const [query, setQuery] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null
  );
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setUnassignedOnly(false);
    setSelectedIndex(0);
    const initialPid =
      activeView === "project" && activeProjectId
        ? activeProjectId
        : enabledProjects[0]?.id ?? null;
    setSelectedProjectId(initialPid);
    const t = setTimeout(() => inputRef.current?.focus(), 20);
    if (initialPid && !snapshots[initialPid]) {
      void syncProject(initialPid, true);
    }
    return () => clearTimeout(t);
  }, [open, activeView, activeProjectId, enabledProjects]);

  useEffect(() => {
    if (!open || !selectedProjectId) return;
    if (!snapshots[selectedProjectId]) {
      void syncProject(selectedProjectId, true);
    }
  }, [open, selectedProjectId]);

  const activeSearchProject = useMemo(
    () => enabledProjects.find((p) => p.id === selectedProjectId) ?? null,
    [enabledProjects, selectedProjectId]
  );

  const unassignedInProjectCount = useMemo(() => {
    if (!selectedProjectId) return 0;
    const snap = snapshots[selectedProjectId];
    if (!snap) return 0;
    return snap.issues.filter(
      (i) => i.state === "opened" && i.assignees.length === 0
    ).length;
  }, [snapshots, selectedProjectId]);

  const cachedResults = useMemo(() => {
    if (!open || !settings || !selectedProjectId) return [];
    return searchIssuesAndMrs(
      query,
      settings.projects,
      snapshots,
      selectedProjectId,
      selectedProjectId,
      { unassignedOnly }
    );
  }, [open, settings, snapshots, selectedProjectId, query, unassignedOnly]);

  // Allow jumping directly to any #iid / !iid in the selected project even if older than the cached 100 items.
  const directLookupHit = useMemo<QuickSearchHit | null>(() => {
    if (!activeSearchProject || unassignedOnly) return null;
    const trimmed = query.trim();
    const match = trimmed.match(/^([#!])?(\d+)$/);
    if (!match) return null;
    const prefix = match[1];
    const iid = Number(match[2]);
    if (!Number.isFinite(iid) || iid <= 0) return null;
    const kind: "issue" | "mr" = prefix === "!" ? "mr" : "issue";
    const alreadyInList = cachedResults.some(
      (h) =>
        h.kind === kind &&
        h.projectId === activeSearchProject.id &&
        h.iid === iid
    );
    if (alreadyInList) return null;
    return {
      kind,
      projectId: activeSearchProject.id,
      projectName: activeSearchProject.name,
      iid,
      title: `从 GitLab 按号拉取 ${kind === "mr" ? "MR !" : "Issue #"}${iid}`,
      state: "opened",
      statusLabel: "按号直达",
      statusColor: "#4f46e5",
      todoId: null,
      score: 0,
    };
  }, [activeSearchProject, query, cachedResults]);

  const results = useMemo(
    () => (directLookupHit ? [...cachedResults, directLookupHit] : cachedResults),
    [cachedResults, directLookupHit]
  );

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, selectedProjectId, unassignedOnly]);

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
      projectName: hit.projectName,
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
        className="glass-popover w-full max-w-lg rounded-2xl overflow-hidden flex flex-col max-h-[72vh]"
        role="dialog"
        aria-label="按项目搜索 Issue 或 MR"
      >
        {/* Per-Project Tabs + Unassigned Toggle */}
        {enabledProjects.length > 0 && (
          <div
            className="px-3 py-2 border-b flex items-center justify-between gap-2 shrink-0"
            style={{
              borderColor: "var(--collie-border)",
              background: "var(--collie-glass-subtle)",
            }}
          >
            <div className="flex items-center gap-1.5 overflow-x-auto collie-scroll min-w-0">
              {enabledProjects.map((proj) => {
                const active = proj.id === selectedProjectId;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => {
                      setSelectedProjectId(proj.id);
                      inputRef.current?.focus();
                    }}
                    className="h-7 px-2.5 rounded-lg text-[12.5px] font-medium shrink-0 transition-colors"
                    style={{
                      background: active
                        ? "var(--collie-glass-strong)"
                        : "transparent",
                      color: active
                        ? "var(--collie-accent-text)"
                        : "var(--collie-text-secondary)",
                      boxShadow: active ? "var(--collie-shadow-sm)" : "none",
                    }}
                  >
                    {proj.name}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                setUnassignedOnly((v) => !v);
                inputRef.current?.focus();
              }}
              className="h-7 px-2.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors"
              style={{
                background: unassignedOnly
                  ? "var(--collie-accent-soft)"
                  : "var(--collie-glass-strong)",
                color: unassignedOnly
                  ? "var(--collie-accent-text)"
                  : "var(--collie-text-secondary)",
                border: unassignedOnly
                  ? "1px solid color-mix(in srgb, var(--collie-accent) 35%, transparent)"
                  : "1px solid var(--collie-border)",
              }}
              title="仅筛选未指派人的 Issue"
            >
              <UserX className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>未指派</span>
              <span className="collie-mono-meta">{unassignedInProjectCount}</span>
            </button>
          </div>
        )}

        {/* Search Input */}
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
            placeholder={
              activeSearchProject
                ? unassignedOnly
                  ? `在「${activeSearchProject.name}」的未指派 Issue 中搜索编号或关键词`
                  : `在「${activeSearchProject.name}」内搜索 Issue 号（如 142 / #142）、!MR号 或关键词`
                : "输入 Issue 号、!MR号 或标题关键词"
            }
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
          {!activeSearchProject ? (
            <div
              className="py-10 text-center text-[13.5px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              尚未配置启用的项目
            </div>
          ) : results.length === 0 ? (
            <div
              className="py-10 text-center text-[13.5px]"
              style={{ color: "var(--collie-text-muted)" }}
            >
              在「{activeSearchProject.name}」中未找到匹配的 Issue 或 MR
            </div>
          ) : (
            <div className="space-y-0.5">
              {results.map((hit, idx) => {
                const active = idx === selectedIndex;
                const isDirect = hit === directLookupHit;
                return (
                  <button
                    key={`${hit.kind}-${hit.projectId}-${hit.iid}-${isDirect ? "direct" : "cache"}`}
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
                      {isDirect ? (
                        <ArrowRight
                          className="w-3.5 h-3.5 shrink-0"
                          strokeWidth={1.6}
                          style={{ color: "var(--collie-accent)" }}
                        />
                      ) : hit.kind === "mr" ? (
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
            按项目独立检索 · 输入 #号 或 !MR号 支持直达远端拉取
          </span>
          <span className="collie-mono-meta shrink-0">↑↓ 切换 · ↵ 打开 · Esc 关闭</span>
        </div>
      </div>
    </div>
  );
}
