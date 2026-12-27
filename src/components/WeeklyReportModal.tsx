import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Check,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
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
  type WeeklyPreset,
} from "../utils/boardHelpers";

const PRESETS: Array<{ id: WeeklyPreset; label: string }> = [
  { id: "last_7_days", label: "近 7 天" },
  { id: "this_week", label: "本周" },
  { id: "last_week", label: "上周" },
  { id: "last_14_days", label: "近 14 天" },
];

export function WeeklyReportModal() {
  const showWeeklyReport = useCollieStore((s) => s.showWeeklyReport);
  const settings = useCollieStore((s) => s.settings);
  const setShowWeeklyReport = useCollieStore((s) => s.setShowWeeklyReport);
  const saveSettings = useCollieStore((s) => s.saveSettings);
  const showToast = useCollieStore((s) => s.showToast);

  const enabledProjects = useMemo(
    () => (settings?.projects ?? []).filter((p) => p.enabled),
    [settings]
  );

  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [perspective, setPerspective] = useState<"personal" | "manager">(
    "personal"
  );
  const [materials, setMaterials] = useState<WeeklyMaterialItem[]>([]);
  const [loadingMaterials, setLoadingMaterials] = useState(false);
  const [extraNotes, setExtraNotes] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [channel, setChannel] = useState<"t3code" | "generic">("t3code");
  const [writeToDingtalk, setWriteToDingtalk] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<WeeklyReportResult | null>(null);
  const [editableContent, setEditableContent] = useState("");
  const [previewMode, setPreviewMode] = useState(false);
  const [copied, setCopied] = useState(false);

  // Initialize defaults when modal opens
  useEffect(() => {
    if (!showWeeklyReport || !settings) return;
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
    setChannel(settings.ai.defaultWeeklyChannel || "t3code");

    const firstTpl = settings.weeklyReport.templates[0];
    if (firstTpl) {
      setTemplateId(firstTpl.id);
      setWriteToDingtalk(firstTpl.writeToDingtalk);
    }
    setResult(null);
    setEditableContent("");
    setPreviewMode(false);
  }, [showWeeklyReport, settings, enabledProjects]);

  // Auto-load weekly materials when range/projects/perspective change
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
      .collectWeeklyMaterials(selectedProjectIds, startDate, endDate, perspective)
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
  }, [showWeeklyReport, selectedProjectIds, startDate, endDate, perspective]);

  if (!showWeeklyReport || !settings) return null;

  const templates = settings.weeklyReport.templates;
  const activeTemplate =
    templates.find((t) => t.id === templateId) ?? templates[0] ?? null;

  const toggleProject = (pid: string) => {
    setSelectedProjectIds((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid]
    );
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
      // Persist last selected projects
      void saveSettings(
        {
          ...settings,
          weeklyReport: {
            ...settings.weeklyReport,
            lastProjectIds: selectedProjectIds,
          },
        },
        false
      );

      const res = await api.generateWeeklyReport({
        startDate,
        endDate,
        perspective,
        channel,
        templateContent: activeTemplate?.content ?? "",
        items: materials,
        extraNotes: extraNotes.trim(),
        writeToDingtalk: channel === "t3code" && writeToDingtalk,
      });
      setResult(res);
      setEditableContent(res.content);
      showToast("周报草稿已生成", "success");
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
      showToast("已复制周报 Markdown", "success");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast("复制失败，请手动选中复制", "error");
    }
  };

  const selectedCount = materials.filter((m) => m.selected).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "var(--collie-backdrop)" }}
      onClick={() => setShowWeeklyReport(false)}
    >
      <div
        className="glass-popover w-full max-w-4xl rounded-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-3"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <div className="flex items-center gap-2">
            <FileText
              className="w-4 h-4"
              strokeWidth={1.8}
              style={{ color: "var(--collie-accent)" }}
            />
            <h2 className="text-sm font-semibold">周报生成器</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowWeeklyReport(false)}
            className="glass-pill w-7 h-7 rounded-lg flex items-center justify-center"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 2-Column Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x overflow-hidden" style={{ borderColor: "var(--collie-border)" }}>
          {/* Left: Filters + Materials + Channel */}
          <div className="p-4 overflow-y-auto collie-scroll space-y-3.5 text-xs">
            {/* Date Range + Presets */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  className="font-medium"
                  style={{ color: "var(--collie-text-secondary)" }}
                >
                  时间范围（默认自动倒推）
                </label>
                <div className="flex items-center gap-1">
                  {PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleApplyPreset(p.id)}
                      className="glass-pill h-6 px-2 rounded-md text-[11px]"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="glass-input h-8 px-2.5 rounded-lg text-xs tabular-nums"
                />
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="glass-input h-8 px-2.5 rounded-lg text-xs tabular-nums"
                />
              </div>
            </div>

            {/* Perspective & Projects */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label
                  className="font-medium"
                  style={{ color: "var(--collie-text-secondary)" }}
                >
                  周报视角与项目范围
                </label>
                <div
                  className="flex items-center p-0.5 rounded-lg border"
                  style={{
                    background: "var(--collie-glass-subtle)",
                    borderColor: "var(--collie-border)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setPerspective("personal")}
                    className="h-6 px-2 rounded-md text-[11px] font-medium"
                    style={{
                      background:
                        perspective === "personal"
                          ? "var(--collie-glass-strong)"
                          : "transparent",
                    }}
                  >
                    个人周报
                  </button>
                  <button
                    type="button"
                    onClick={() => setPerspective("manager")}
                    className="h-6 px-2 rounded-md text-[11px] font-medium"
                    style={{
                      background:
                        perspective === "manager"
                          ? "var(--collie-glass-strong)"
                          : "transparent",
                    }}
                  >
                    管理者项目周报
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {enabledProjects.map((proj) => {
                  const active = selectedProjectIds.includes(proj.id);
                  return (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => toggleProject(proj.id)}
                      className="h-7 px-2.5 rounded-lg text-xs font-medium border transition-colors"
                      style={{
                        background: active
                          ? "var(--collie-accent-soft)"
                          : "var(--collie-glass-bg)",
                        color: active
                          ? "var(--collie-accent-text)"
                          : "var(--collie-text-secondary)",
                        borderColor: active
                          ? "var(--collie-accent)"
                          : "var(--collie-border)",
                      }}
                    >
                      {proj.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Fetched Materials Checklist */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  className="font-medium"
                  style={{ color: "var(--collie-text-secondary)" }}
                >
                  工作素材清单（已选 {selectedCount}/{materials.length}）
                </label>
                {materials.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const allSelected = selectedCount === materials.length;
                      setMaterials((prev) =>
                        prev.map((m) => ({ ...m, selected: !allSelected }))
                      );
                    }}
                    className="text-[11px] hover:underline"
                    style={{ color: "var(--collie-accent-text)" }}
                  >
                    {selectedCount === materials.length ? "全不选" : "全选"}
                  </button>
                )}
              </div>

              <div
                className="rounded-xl border max-h-44 overflow-y-auto collie-scroll p-1.5 space-y-1"
                style={{
                  background: "var(--collie-glass-subtle)",
                  borderColor: "var(--collie-border)",
                }}
              >
                {loadingMaterials ? (
                  <div
                    className="py-6 text-center"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    正在拉取时段内 Issue 与 MR...
                  </div>
                ) : materials.length === 0 ? (
                  <div
                    className="py-6 text-center"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    该时段内暂无匹配素材
                  </div>
                ) : (
                  materials.map((item) => (
                    <label
                      key={item.key}
                      className="flex items-start gap-2 p-1.5 rounded-lg cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                    >
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={() => toggleMaterial(item.key)}
                        className="mt-0.5 rounded accent-[var(--collie-accent)]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span style={{ color: "var(--collie-accent-text)" }}>
                            {item.projectName}
                          </span>
                          <span
                            className="font-mono tabular-nums"
                            style={{ color: "var(--collie-text-muted)" }}
                          >
                            {item.kind === "mr" ? "!" : "#"}
                            {item.iid}
                          </span>
                          <span
                            className="px-1 rounded text-[10px]"
                            style={{
                              background: "var(--collie-glass-bg)",
                              color: "var(--collie-text-muted)",
                            }}
                          >
                            {item.statusTag}
                          </span>
                          {item.timeSpentHuman && (
                            <span
                              className="tabular-nums ml-auto"
                              style={{ color: "var(--collie-text-muted)" }}
                            >
                              {item.timeSpentHuman}
                            </span>
                          )}
                        </div>
                        <div className="truncate">{item.title}</div>
                      </div>
                    </label>
                  ))
                )}
              </div>
            </div>

            {/* Extra Notes */}
            <div className="space-y-1">
              <label
                className="font-medium"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                补充事项（线下沟通 / 会议 / 临时支援）
              </label>
              <textarea
                value={extraNotes}
                onChange={(e) => setExtraNotes(e.target.value)}
                rows={2}
                placeholder="可选，填写不在 GitLab 里的本周事项..."
                className="glass-input w-full rounded-xl px-2.5 py-2 text-xs resize-none"
              />
            </div>

            {/* Template + Dual Channel */}
            <div className="grid grid-cols-1 gap-2.5">
              <div className="space-y-1">
                <label
                  className="font-medium"
                  style={{ color: "var(--collie-text-secondary)" }}
                >
                  周报模板
                </label>
                <select
                  value={templateId}
                  onChange={(e) => {
                    setTemplateId(e.target.value);
                    const found = templates.find((t) => t.id === e.target.value);
                    if (found) setWriteToDingtalk(found.writeToDingtalk);
                  }}
                  className="glass-input w-full h-8 px-2.5 rounded-lg text-xs"
                >
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  className="font-medium"
                  style={{ color: "var(--collie-text-secondary)" }}
                >
                  AI 生成通道
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setChannel("t3code")}
                    className="p-2 rounded-xl border text-left transition-colors"
                    style={{
                      background:
                        channel === "t3code"
                          ? "var(--collie-accent-soft)"
                          : "var(--collie-glass-subtle)",
                      borderColor:
                        channel === "t3code"
                          ? "var(--collie-accent)"
                          : "var(--collie-border)",
                    }}
                  >
                    <div className="font-medium">通道 1：T3 Code</div>
                    <div
                      className="text-[10.5px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      可复用钉钉 MCP 写回
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setChannel("generic")}
                    className="p-2 rounded-xl border text-left transition-colors"
                    style={{
                      background:
                        channel === "generic"
                          ? "var(--collie-accent-soft)"
                          : "var(--collie-glass-subtle)",
                      borderColor:
                        channel === "generic"
                          ? "var(--collie-accent)"
                          : "var(--collie-border)",
                    }}
                  >
                    <div className="font-medium">通道 2：通用连接</div>
                    <div
                      className="text-[10.5px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      弹窗直出 Markdown
                    </div>
                  </button>
                </div>

                {channel === "t3code" && (
                  <label className="inline-flex items-center gap-2 pt-0.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={writeToDingtalk}
                      onChange={(e) => setWriteToDingtalk(e.target.checked)}
                      className="rounded accent-[var(--collie-accent)]"
                    />
                    <span>在 T3 Code 会话中准备写入钉钉（确认草稿后通过钉钉 MCP 提交）</span>
                  </label>
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={generating || selectedProjectIds.length === 0}
              onClick={() => void handleGenerate()}
              className="glass-btn-primary w-full h-9 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5"
            >
              {generating ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  正在生成周报...
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  生成周报草稿
                </>
              )}
            </button>
          </div>

          {/* Right: Editable Markdown Output + Preview + Copy + T3 Link */}
          <div
            className="p-4 flex flex-col min-h-0 space-y-2.5"
            style={{ borderColor: "var(--collie-border)" }}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="text-xs font-semibold"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                周报成稿（可现场微调）
              </span>
              <div className="flex items-center gap-1.5">
                {editableContent && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPreviewMode((v) => !v)}
                      className="glass-pill h-7 px-2.5 rounded-lg text-xs"
                    >
                      {previewMode ? "编辑原文" : "预览渲染"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="glass-pill h-7 px-2.5 rounded-lg text-xs inline-flex items-center gap-1"
                    >
                      {copied ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copied ? "已复制" : "复制"}
                    </button>
                  </>
                )}
                {result?.threadLink && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetPath =
                        settings.ai.t3WeeklyProjectPath ||
                        enabledProjects[0]?.localRepoPath;
                      if (targetPath) {
                        void api.openInT3Code(targetPath);
                      } else if (result.threadLink) {
                        void api.openExternalUrl(result.threadLink);
                      }
                    }}
                    className="glass-btn-primary h-7 px-2.5 rounded-lg text-xs inline-flex items-center gap-1"
                  >
                    <ExternalLink className="w-3 h-3" />
                    打开 T3 会话
                  </button>
                )}
              </div>
            </div>

            {!editableContent ? (
              <div
                className="flex-1 rounded-xl border border-dashed flex items-center justify-center p-6 text-center text-xs"
                style={{
                  borderColor: "var(--collie-border)",
                  color: "var(--collie-text-muted)",
                }}
              >
                选择时间区间与素材后，点击左侧「生成周报草稿」
              </div>
            ) : previewMode ? (
              <div
                className="flex-1 min-h-0 overflow-y-auto collie-scroll rounded-xl border p-3.5 collie-markdown select-text"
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
                className="glass-input flex-1 min-h-[260px] w-full rounded-xl p-3 font-mono text-xs leading-relaxed resize-none select-text"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
