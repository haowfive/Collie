import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Check,
  ChevronDown,
  Copy,
  FileText,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../services/bridge";
import { useCollieStore } from "../stores/useCollieStore";
import type {
  WeeklyMaterialItem,
  WeeklyReportResult,
} from "../types/collie";
import {
  computeDefaultWeeklyRange,
  computeWeeklyPresetRange,
  getDefaultWeeklyStatusKeys,
  getProjectWeeklyStatusOptions,
  type WeeklyPreset,
  type WeeklyStatusOption,
} from "../utils/boardHelpers";
import { SlidingSegmented } from "./SlidingTabs";

const PRESETS: ReadonlyArray<{ value: WeeklyPreset; label: string }> = [
  { value: "last_7_days", label: "近 7 天" },
  { value: "this_week", label: "本周" },
  { value: "last_week", label: "上周" },
  { value: "last_14_days", label: "近 14 天" },
];

export function WeeklyReportModal() {
  const showWeeklyReport = useCollieStore((s) => s.showWeeklyReport);
  const settings = useCollieStore((s) => s.settings);
  const snapshots = useCollieStore((s) => s.snapshots);
  const setShowWeeklyReport = useCollieStore((s) => s.setShowWeeklyReport);
  const setShowSettings = useCollieStore((s) => s.setShowSettings);
  const saveSettings = useCollieStore((s) => s.saveSettings);
  const showToast = useCollieStore((s) => s.showToast);

  const enabledProjects = useMemo(
    () => (settings?.projects ?? []).filter((p) => p.enabled),
    [settings]
  );

  const projectStatusOptionsMap = useMemo(() => {
    const map: Record<string, WeeklyStatusOption[]> = {};
    for (const proj of enabledProjects) {
      map[proj.id] = getProjectWeeklyStatusOptions(proj, snapshots[proj.id]);
    }
    return map;
  }, [enabledProjects, snapshots]);

  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [projectStatusFilters, setProjectStatusFilters] = useState<
    Record<string, string[]>
  >({});
  const [perspective, setPerspective] = useState<"personal" | "manager">(
    "personal"
  );
  const [materials, setMaterials] = useState<WeeklyMaterialItem[]>([]);
  const [loadingMaterials, setLoadingMaterials] = useState(false);
  const [extraNotes, setExtraNotes] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<WeeklyReportResult | null>(null);
  const [editableContent, setEditableContent] = useState("");
  const [outputView, setOutputView] = useState<"edit" | "preview">("edit");
  const [copied, setCopied] = useState(false);
  const wasOpenRef = useRef(false);
  const templateMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (showWeeklyReport && settings && !wasOpenRef.current) {
      wasOpenRef.current = true;
      const range = computeDefaultWeeklyRange(
        settings.weeklyReport.defaultMode,
        settings.weeklyReport.lookbackDays
      );
      setStartDate(range.startDate);
      setEndDate(range.endDate);

      const enabledIds = enabledProjects.map((p) => p.id);
      const remembered = settings.weeklyReport.lastProjectIds.filter((id) =>
        enabledIds.includes(id)
      );
      setSelectedProjectIds(remembered.length > 0 ? remembered : enabledIds);

      const savedFilters = settings.weeklyReport.projectStatusFilters ?? {};
      const nextFilters: Record<string, string[]> = {};
      for (const proj of enabledProjects) {
        const opts = getProjectWeeklyStatusOptions(proj, snapshots[proj.id]);
        const validKeys = new Set(opts.map((o) => o.key));
        const restored = (savedFilters[proj.id] ?? []).filter((k) =>
          validKeys.has(k)
        );
        nextFilters[proj.id] =
          restored.length > 0
            ? restored
            : getDefaultWeeklyStatusKeys(opts, "active_and_done");
      }
      setProjectStatusFilters(nextFilters);

      const firstTpl = settings.weeklyReport.templates[0];
      if (firstTpl) {
        setTemplateId(firstTpl.id);
      }
      setTemplateMenuOpen(false);
      setResult(null);
      setEditableContent("");
      setOutputView("edit");
    } else if (!showWeeklyReport) {
      wasOpenRef.current = false;
      setTemplateMenuOpen(false);
    }
  }, [showWeeklyReport, settings, enabledProjects, snapshots]);

  useEffect(() => {
    if (!templateMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (
        templateMenuRef.current &&
        !templateMenuRef.current.contains(e.target as Node)
      ) {
        setTemplateMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setTemplateMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [templateMenuOpen]);

  const activeStatusFilters = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const pid of selectedProjectIds) {
      const opts = projectStatusOptionsMap[pid] ?? [];
      const cur = projectStatusFilters[pid];
      out[pid] =
        cur && cur.length > 0
          ? cur
          : getDefaultWeeklyStatusKeys(opts, "active_and_done");
    }
    return out;
  }, [selectedProjectIds, projectStatusFilters, projectStatusOptionsMap]);

  const activePreset = useMemo<WeeklyPreset | "custom">(() => {
    for (const p of PRESETS) {
      const r = computeWeeklyPresetRange(p.value);
      if (r.startDate === startDate && r.endDate === endDate) {
        return p.value;
      }
    }
    return "custom";
  }, [startDate, endDate]);

  useEffect(() => {
    if (
      !showWeeklyReport ||
      !startDate ||
      !endDate ||
      selectedProjectIds.length === 0
    ) {
      setMaterials([]);
      return;
    }
    let cancelled = false;
    setLoadingMaterials(true);
    api
      .collectWeeklyMaterials(
        selectedProjectIds,
        startDate,
        endDate,
        perspective,
        activeStatusFilters
      )
      .then((items) => {
        if (!cancelled) setMaterials(items);
      })
      .catch(() => {
        if (!cancelled) setMaterials([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingMaterials(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    showWeeklyReport,
    selectedProjectIds,
    startDate,
    endDate,
    perspective,
    activeStatusFilters,
  ]);

  if (!showWeeklyReport || !settings) return null;

  const templates = settings.weeklyReport.templates;
  const activeTemplate =
    templates.find((t) => t.id === templateId) ?? templates[0] ?? null;

  const toggleProject = (pid: string) => {
    setSelectedProjectIds((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid]
    );
  };

  const toggleProjectStatus = (pid: string, statusKey: string) => {
    const opts = projectStatusOptionsMap[pid] ?? [];
    const current =
      projectStatusFilters[pid] && projectStatusFilters[pid].length > 0
        ? projectStatusFilters[pid]
        : getDefaultWeeklyStatusKeys(opts, "active_and_done");
    const isSelected = current.includes(statusKey);
    if (isSelected && current.length <= 1) {
      showToast("每个项目至少保留一个流程标签", "info");
      return;
    }
    const next = isSelected
      ? current.filter((k) => k !== statusKey)
      : [...current, statusKey];
    setProjectStatusFilters((prev) => ({ ...prev, [pid]: next }));
  };

  const applyProjectStatusPreset = (
    pid: string,
    mode: "done_only" | "active_and_done"
  ) => {
    const opts = projectStatusOptionsMap[pid] ?? [];
    setProjectStatusFilters((prev) => ({
      ...prev,
      [pid]: getDefaultWeeklyStatusKeys(opts, mode),
    }));
  };

  const toggleMaterial = (key: string) => {
    setMaterials((prev) =>
      prev.map((m) => (m.key === key ? { ...m, selected: !m.selected } : m))
    );
  };

  const handleApplyPreset = (preset: WeeklyPreset) => {
    const r = computeWeeklyPresetRange(preset);
    setStartDate(r.startDate);
    setEndDate(r.endDate);
  };

  const handleGenerate = async () => {
    if (generating || selectedProjectIds.length === 0) return;
    setGenerating(true);
    try {
      void saveSettings(
        {
          ...settings,
          weeklyReport: {
            ...settings.weeklyReport,
            lastProjectIds: selectedProjectIds,
            projectStatusFilters: {
              ...(settings.weeklyReport.projectStatusFilters ?? {}),
              ...projectStatusFilters,
            },
          },
        },
        false
      );

      const res = await api.generateWeeklyReport({
        startDate,
        endDate,
        perspective,
        templateContent: activeTemplate?.content ?? "",
        items: materials,
        extraNotes: extraNotes.trim(),
      });
      setResult(res);
      setEditableContent(res.content);
      if (res.fallbackNotice) {
        showToast(res.fallbackNotice, "info");
      } else {
        showToast(
          res.mode === "codex"
            ? "Codex 周报草稿已生成"
            : res.mode === "ai"
              ? "AI 周报草稿已生成"
              : "本地周报草稿已整理完成",
          "success"
        );
      }
    } catch (err) {
      showToast(
        `生成周报失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(editableContent);
      setCopied(true);
      showToast("已复制周报正文", "success");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast("复制失败，请手动选中复制", "error");
    }
  };

  const selectedCount = materials.filter((m) => m.selected).length;

  const engineBadge = (() => {
    if (settings.ai.provider === "codex") {
      const m = settings.ai.codexModel?.trim();
      return {
        dot: m ? "var(--collie-success)" : "var(--collie-warning)",
        label: m ? `Codex · ${m.split("/").pop()}` : "Codex · 未选模型",
      };
    }
    if (settings.ai.genericBaseUrl.trim()) {
      const m = settings.ai.genericModel.trim();
      return {
        dot: m ? "var(--collie-success)" : "var(--collie-warning)",
        label: m ? `AI · ${m.split("/").pop()}` : "AI · 未选模型",
      };
    }
    return {
      dot: "var(--collie-text-muted)",
      label: "本地模板整理",
    };
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-5"
      style={{ background: "var(--collie-backdrop)" }}
      onClick={() => setShowWeeklyReport(false)}
    >
      <div
        className="glass-popover collie-modal-enter w-full max-w-[1060px] h-[86vh] rounded-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-6 h-14 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-[16px] font-semibold tracking-[-0.01em] shrink-0">
              生成周报
            </h2>
            {startDate && endDate && (
              <span
                className="px-2.5 py-1 rounded-lg collie-mono-meta shrink-0"
                style={{ background: "var(--collie-glass-subtle)" }}
              >
                {startDate} ~ {endDate}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowWeeklyReport(false);
                setShowSettings(true, "ai");
              }}
              className="collie-ghost h-8 px-2.5 rounded-lg inline-flex items-center gap-2 text-[12.5px] font-medium max-w-[260px]"
              title="点击前往设置调整 AI 引擎或模型"
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ background: engineBadge.dot }}
              />
              <span
                className="truncate"
                style={{ color: "var(--collie-text-primary)" }}
              >
                {engineBadge.label}
              </span>
              <SlidersHorizontal
                className="w-3.5 h-3.5 shrink-0 opacity-60"
                strokeWidth={1.6}
              />
            </button>

            <button
              type="button"
              onClick={() => setShowWeeklyReport(false)}
              className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
              aria-label="关闭"
            >
              <X className="w-4 h-4" strokeWidth={1.6} />
            </button>
          </div>
        </div>

        {/* 2-Column Workspace */}
        <div
          className="flex-1 min-h-0 flex flex-col md:flex-row divide-y md:divide-y-0 md:divide-x overflow-hidden"
          style={{ borderColor: "var(--collie-border)" }}
        >
          {/* Left Column: Config + Materials + Sticky Generate Footer */}
          <div
            className="w-full md:w-[47%] min-h-0 flex flex-col overflow-hidden"
            style={{ borderColor: "var(--collie-border)" }}
          >
            <div className="flex-1 min-h-0 overflow-y-auto collie-scroll px-5 py-4 space-y-4 text-[13px]">
              {/* Card 1: Date Range */}
              <div
                className="rounded-xl p-3.5 space-y-2.5"
                style={{ background: "var(--collie-glass-subtle)" }}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span
                    className="text-[12.5px] font-semibold"
                    style={{ color: "var(--collie-text-secondary)" }}
                  >
                    时间范围
                  </span>
                  {activePreset !== "custom" ? (
                    <SlidingSegmented
                      value={activePreset}
                      onChange={handleApplyPreset}
                      size="xs"
                      options={PRESETS}
                    />
                  ) : (
                    <div className="flex items-center gap-1">
                      {PRESETS.map((p) => (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => handleApplyPreset(p.value)}
                          className="collie-ghost h-6 px-2 rounded-md text-[11.5px] font-medium"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="glass-input h-8 px-2.5 rounded-lg text-[12.5px] font-mono tabular-nums"
                  />
                  <span
                    className="text-[12px]"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    至
                  </span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="glass-input h-8 px-2.5 rounded-lg text-[12.5px] font-mono tabular-nums"
                  />
                </div>
              </div>

              {/* Card 2: Perspective, Projects & Workflow Labels */}
              <div
                className="rounded-xl p-3.5 space-y-3"
                style={{ background: "var(--collie-glass-subtle)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-[12.5px] font-semibold"
                    style={{ color: "var(--collie-text-secondary)" }}
                  >
                    项目与流程标签
                  </span>
                  <SlidingSegmented
                    value={perspective}
                    onChange={setPerspective}
                    size="xs"
                    options={[
                      { value: "personal", label: "仅指派给我" },
                      { value: "manager", label: "项目全员" },
                    ]}
                  />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {enabledProjects.map((proj) => {
                    const active = selectedProjectIds.includes(proj.id);
                    return (
                      <button
                        key={proj.id}
                        type="button"
                        onClick={() => toggleProject(proj.id)}
                        className="h-7 px-2.5 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5 border transition-all duration-150"
                        style={{
                          background: active
                            ? "var(--collie-accent-soft)"
                            : "var(--collie-glass-strong)",
                          borderColor: active
                            ? "var(--collie-accent)"
                            : "var(--collie-border-strong)",
                          color: active
                            ? "var(--collie-accent-text)"
                            : "var(--collie-text-secondary)",
                        }}
                      >
                        <span>{proj.name}</span>
                        {active && <Check className="w-3 h-3" strokeWidth={2} />}
                      </button>
                    );
                  })}
                </div>

                {selectedProjectIds.length > 0 && (
                  <div
                    className="pt-2.5 border-t divide-y space-y-2.5"
                    style={{ borderColor: "var(--collie-border)" }}
                  >
                    {enabledProjects
                      .filter((p) => selectedProjectIds.includes(p.id))
                      .map((proj, idx) => {
                        const opts = projectStatusOptionsMap[proj.id] ?? [];
                        const activeKeys = activeStatusFilters[proj.id] ?? [];
                        const doneOnlyKeys = getDefaultWeeklyStatusKeys(
                          opts,
                          "done_only"
                        );
                        const activeAndDoneKeys = getDefaultWeeklyStatusKeys(
                          opts,
                          "active_and_done"
                        );
                        const isDoneOnly =
                          activeKeys.length === doneOnlyKeys.length &&
                          doneOnlyKeys.every((k) => activeKeys.includes(k));
                        const isActiveAndDone =
                          activeKeys.length === activeAndDoneKeys.length &&
                          activeAndDoneKeys.every((k) => activeKeys.includes(k));

                        return (
                          <div
                            key={proj.id}
                            className={`space-y-1.5 ${idx > 0 ? "pt-2.5" : ""}`}
                            style={{ borderColor: "var(--collie-border)" }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[12px] font-semibold truncate">
                                {proj.name}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0 text-[11.5px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    applyProjectStatusPreset(
                                      proj.id,
                                      "done_only"
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded transition-colors hover:bg-[var(--collie-glass-hover)]"
                                  style={{
                                    color: isDoneOnly
                                      ? "var(--collie-accent-text)"
                                      : "var(--collie-text-muted)",
                                    fontWeight: isDoneOnly ? 600 : 400,
                                  }}
                                >
                                  仅完成
                                </button>
                                <span
                                  style={{ color: "var(--collie-border-strong)" }}
                                >
                                  ·
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    applyProjectStatusPreset(
                                      proj.id,
                                      "active_and_done"
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded transition-colors hover:bg-[var(--collie-glass-hover)]"
                                  style={{
                                    color: isActiveAndDone
                                      ? "var(--collie-accent-text)"
                                      : "var(--collie-text-muted)",
                                    fontWeight: isActiveAndDone ? 600 : 400,
                                  }}
                                >
                                  含进行中
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              {opts.map((opt) => {
                                const selected = activeKeys.includes(opt.key);
                                return (
                                  <button
                                    key={opt.key}
                                    type="button"
                                    onClick={() =>
                                      toggleProjectStatus(proj.id, opt.key)
                                    }
                                    className="h-6 px-2 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1.5 border transition-all duration-150"
                                    style={{
                                      background: selected
                                        ? opt.isDone
                                          ? "var(--collie-success-soft)"
                                          : "var(--collie-accent-soft)"
                                        : "var(--collie-glass-strong)",
                                      borderColor: selected
                                        ? opt.isDone
                                          ? "var(--collie-success)"
                                          : "var(--collie-accent)"
                                        : "var(--collie-border)",
                                      color: selected
                                        ? opt.isDone
                                          ? "var(--collie-success)"
                                          : "var(--collie-accent-text)"
                                        : "var(--collie-text-muted)",
                                    }}
                                  >
                                    <span
                                      className="w-1.5 h-1.5 rounded-full shrink-0"
                                      style={{ backgroundColor: opt.color }}
                                    />
                                    <span>{opt.label}</span>
                                    {selected && (
                                      <Check
                                        className="w-3 h-3 shrink-0"
                                        strokeWidth={2}
                                      />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>

              {/* Card 3: Materials Checklist */}
              <div
                className="rounded-xl border overflow-hidden"
                style={{
                  borderColor: "var(--collie-border)",
                  background: "var(--collie-glass-strong)",
                }}
              >
                <div
                  className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2"
                  style={{
                    borderColor: "var(--collie-border)",
                    background: "var(--collie-glass-subtle)",
                  }}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="text-[12.5px] font-semibold"
                      style={{ color: "var(--collie-text-secondary)" }}
                    >
                      工作素材
                    </span>
                    <span
                      className="px-1.5 py-0.5 rounded-md collie-mono-meta"
                      style={{
                        background: "var(--collie-glass-strong)",
                        color: "var(--collie-text-secondary)",
                      }}
                    >
                      {selectedCount}/{materials.length}
                    </span>
                  </div>
                  {materials.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected = selectedCount === materials.length;
                        setMaterials((prev) =>
                          prev.map((m) => ({ ...m, selected: !allSelected }))
                        );
                      }}
                      className="text-[12px] font-medium hover:underline"
                      style={{ color: "var(--collie-accent-text)" }}
                    >
                      {selectedCount === materials.length ? "全不选" : "全选"}
                    </button>
                  )}
                </div>

                <div className="max-h-52 overflow-y-auto collie-scroll divide-y" style={{ borderColor: "var(--collie-border)" }}>
                  {loadingMaterials ? (
                    <div
                      className="py-8 flex items-center justify-center gap-2 text-[12.5px]"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.6} />
                      <span>正在拉取时段内 Issue</span>
                    </div>
                  ) : materials.length === 0 ? (
                    <div
                      className="py-8 text-center text-[12.5px]"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      当前筛选条件下暂无匹配 Issue
                    </div>
                  ) : (
                    materials.map((item) => (
                      <label
                        key={item.key}
                        className="flex items-start gap-2.5 px-3.5 py-2.5 cursor-pointer hover:bg-[var(--collie-glass-subtle)] transition-colors"
                        style={{ borderColor: "var(--collie-border)" }}
                      >
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={() => toggleMaterial(item.key)}
                          className="mt-1 rounded accent-[var(--collie-accent)]"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-[13px] font-medium leading-[1.45] line-clamp-1">
                            {item.title}
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="collie-mono-meta">
                              {item.projectName} #{item.iid}
                            </span>
                            <span
                              className="px-1.5 py-0.5 rounded text-[11px] font-medium leading-none"
                              style={{
                                background: item.isCompleted
                                  ? "var(--collie-success-soft)"
                                  : "var(--collie-accent-soft)",
                                color: item.isCompleted
                                  ? "var(--collie-success)"
                                  : "var(--collie-accent-text)",
                              }}
                            >
                              {item.statusTag}
                            </span>
                            {item.timeSpentHuman && (
                              <span className="collie-mono-meta ml-auto">
                                {item.timeSpentHuman}
                              </span>
                            )}
                          </div>
                        </div>
                      </label>
                    ))
                  )}
                </div>
              </div>

              {/* Card 4: Extra Notes */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    className="text-[12.5px] font-semibold"
                    style={{ color: "var(--collie-text-secondary)" }}
                  >
                    补充事项
                  </label>
                  <span
                    className="text-[11.5px]"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    将归入「其他：」
                  </span>
                </div>
                <textarea
                  value={extraNotes}
                  onChange={(e) => setExtraNotes(e.target.value)}
                  rows={2}
                  placeholder="如签报、会议、沟通等未记录在 GitLab 的事项"
                  className="glass-input w-full rounded-xl px-3 py-2 text-[13px] leading-[1.55] resize-none"
                />
              </div>
            </div>

            {/* Sticky Bottom Bar: Template Picker + Generate CTA */}
            <div
              className="px-5 py-3.5 border-t flex items-center gap-2.5 shrink-0"
              style={{
                borderColor: "var(--collie-border)",
                background: "var(--collie-shell-bg)",
              }}
            >
              <div className="relative w-44 shrink-0" ref={templateMenuRef}>
                <button
                  type="button"
                  onClick={() => setTemplateMenuOpen((v) => !v)}
                  className="collie-ghost w-full h-9 px-2.5 rounded-xl border flex items-center justify-between gap-1.5 text-left text-[12.5px] font-medium"
                  style={{
                    borderColor: "var(--collie-border-strong)",
                    background: "var(--collie-input-bg)",
                    color: "var(--collie-text-primary)",
                  }}
                  title={activeTemplate?.name ?? "选择模板"}
                  aria-label="选择周报模板"
                >
                  <span className="truncate">
                    {activeTemplate?.name ?? "默认模板"}
                  </span>
                  <ChevronDown
                    className="w-3.5 h-3.5 shrink-0"
                    strokeWidth={1.6}
                    style={{ color: "var(--collie-text-muted)" }}
                  />
                </button>

                {templateMenuOpen && (
                  <div
                    data-collie-menu-open="true"
                    className="glass-popover absolute left-0 bottom-11 w-60 rounded-xl p-1.5 z-50 space-y-0.5"
                  >
                    {templates.map((tpl) => {
                      const isSelected = activeTemplate?.id === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => {
                            setTemplateId(tpl.id);
                            setTemplateMenuOpen(false);
                          }}
                          className="w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left text-[13px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                          style={{
                            background: isSelected
                              ? "var(--collie-accent-soft)"
                              : "transparent",
                            color: isSelected
                              ? "var(--collie-accent-text)"
                              : "var(--collie-text-primary)",
                          }}
                        >
                          <span className="truncate font-medium">
                            {tpl.name}
                          </span>
                          {isSelected && (
                            <Check
                              className="w-4 h-4 shrink-0"
                              strokeWidth={1.6}
                              style={{ color: "var(--collie-accent)" }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={generating || selectedProjectIds.length === 0}
                onClick={() => void handleGenerate()}
                className="glass-btn-primary flex-1 h-9 rounded-xl text-[13.5px] font-medium inline-flex items-center justify-center gap-2"
              >
                {generating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.6} />
                    正在生成
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" strokeWidth={1.6} />
                    生成周报草稿
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Right Column: Editable Markdown Output + Preview + Copy */}
          <div
            className="flex-1 min-h-0 flex flex-col overflow-hidden"
            style={{ borderColor: "var(--collie-border)" }}
          >
            <div
              className="px-5 h-12 border-b flex items-center justify-between gap-2 shrink-0"
              style={{ borderColor: "var(--collie-border)" }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="text-[13.5px] font-semibold shrink-0"
                  style={{ color: "var(--collie-text-primary)" }}
                >
                  周报成稿
                </span>
                {result && (
                  <span
                    className="px-2 py-0.5 rounded-md text-[11.5px] font-medium shrink-0"
                    style={{
                      background:
                        result.mode === "local"
                          ? "var(--collie-glass-subtle)"
                          : "var(--collie-accent-soft)",
                      color:
                        result.mode === "local"
                          ? "var(--collie-text-muted)"
                          : "var(--collie-accent-text)",
                    }}
                  >
                    {result.mode === "codex"
                      ? "Codex 生成"
                      : result.mode === "ai"
                        ? "AI 生成"
                        : "本地整理"}
                  </span>
                )}
                {editableContent && (
                  <span className="collie-mono-meta shrink-0">
                    {editableContent.length} 字
                  </span>
                )}
              </div>

              {editableContent && (
                <div className="flex items-center gap-2 shrink-0">
                  <SlidingSegmented
                    value={outputView}
                    onChange={setOutputView}
                    size="xs"
                    options={[
                      { value: "edit", label: "编辑" },
                      { value: "preview", label: "预览" },
                    ]}
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="glass-pill h-7 px-2.5 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5"
                    style={
                      copied
                        ? {
                            borderColor: "var(--collie-success)",
                            color: "var(--collie-success)",
                            background: "var(--collie-success-soft)",
                          }
                        : undefined
                    }
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5" strokeWidth={1.8} />
                    ) : (
                      <Copy className="w-3.5 h-3.5" strokeWidth={1.6} />
                    )}
                    {copied ? "已复制" : "复制"}
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 min-h-0 p-5 flex flex-col gap-3 overflow-hidden">
              {result?.fallbackNotice && (
                <div
                  className="rounded-xl px-3.5 py-2 text-[12.5px] leading-[1.45] shrink-0"
                  style={{
                    background: "var(--collie-warning-soft)",
                    color: "var(--collie-warning)",
                  }}
                >
                  {result.fallbackNotice}
                </div>
              )}

              {!editableContent ? (
                <div
                  className="flex-1 rounded-xl border border-dashed flex flex-col items-center justify-center gap-2.5 p-8 text-center"
                  style={{
                    borderColor: "var(--collie-border-strong)",
                    background: "var(--collie-glass-subtle)",
                    color: "var(--collie-text-muted)",
                  }}
                >
                  <FileText className="w-6 h-6 opacity-45" strokeWidth={1.5} />
                  <p className="text-[13px]">
                    确认左侧时间、流程标签与素材后，点击「生成周报草稿」
                  </p>
                </div>
              ) : outputView === "preview" ? (
                <div
                  className="flex-1 min-h-0 overflow-y-auto collie-scroll rounded-xl p-5 collie-markdown select-text border"
                  style={{
                    background: "var(--collie-glass-subtle)",
                    borderColor: "var(--collie-border)",
                  }}
                >
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {editableContent}
                  </ReactMarkdown>
                </div>
              ) : (
                <textarea
                  value={editableContent}
                  onChange={(e) => setEditableContent(e.target.value)}
                  className="glass-input flex-1 min-h-0 w-full rounded-xl p-4 font-mono text-[13px] leading-[1.65] resize-none select-text"
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
