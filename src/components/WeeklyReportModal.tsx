import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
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
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
      style={{ background: "var(--collie-backdrop)" }}
      onClick={() => setShowWeeklyReport(false)}
    >
      <div
        className="glass-popover w-full max-w-5xl rounded-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-6 py-5 border-b flex items-center justify-between gap-3"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">
            生成周报
          </h2>
          <button
            type="button"
            onClick={() => setShowWeeklyReport(false)}
            className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
            aria-label="关闭"
          >
            <X className="w-4 h-4" strokeWidth={1.6} />
          </button>
        </div>

        {/* 2-Column Body */}
        <div
          className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x overflow-hidden"
          style={{ borderColor: "var(--collie-border)" }}
        >
          {/* Left: Filters + Materials + Channel */}
          <div
            className="p-6 overflow-y-auto collie-scroll space-y-5 text-[13.5px]"
            style={{ borderColor: "var(--collie-border)" }}
          >
            {/* Date Range + Presets */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  className="text-[13px] font-medium"
                  style={{ color: "var(--collie-text-secondary)" }}
                >
                  时间范围
                </label>
                <div className="flex items-center gap-1">
                  {PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleApplyPreset(p.id)}
                      className="collie-ghost h-7 px-2 rounded-md text-[12px]"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="glass-input h-9 px-3 rounded-lg text-[13px] font-mono tabular-nums"
                />
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="glass-input h-9 px-3 rounded-lg text-[13px] font-mono tabular-nums"
                />
              </div>
            </div>

            {/* Perspective & Projects */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  className="text-[13px] font-medium"
                  style={{ color: "var(--collie-text-secondary)" }}
                >
                  视角与项目
                </label>
                <div
                  className="flex items-center p-0.5 rounded-lg"
                  style={{ background: "var(--collie-glass-subtle)" }}
                >
                  <button
                    type="button"
                    onClick={() => setPerspective("personal")}
                    className="h-7 px-2.5 rounded-md text-[12.5px] font-medium transition-colors"
                    style={{
                      background:
                        perspective === "personal"
                          ? "var(--collie-glass-strong)"
                          : "transparent",
                      color:
                        perspective === "personal"
                          ? "var(--collie-text-primary)"
                          : "var(--collie-text-secondary)",
                    }}
                  >
                    个人
                  </button>
                  <button
                    type="button"
                    onClick={() => setPerspective("manager")}
                    className="h-7 px-2.5 rounded-md text-[12.5px] font-medium transition-colors"
                    style={{
                      background:
                        perspective === "manager"
                          ? "var(--collie-glass-strong)"
                          : "transparent",
                      color:
                        perspective === "manager"
                          ? "var(--collie-text-primary)"
                          : "var(--collie-text-secondary)",
                    }}
                  >
                    项目视角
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
                      className="h-8 px-3 rounded-lg text-[13px] font-medium transition-colors"
                      style={{
                        background: active
                          ? "var(--collie-accent-soft)"
                          : "var(--collie-glass-subtle)",
                        color: active
                          ? "var(--collie-accent-text)"
                          : "var(--collie-text-secondary)",
                      }}
                    >
                      {proj.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Materials Checklist */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-baseline gap-2">
                  <label
                    className="text-[13px] font-medium"
                    style={{ color: "var(--collie-text-secondary)" }}
                  >
                    工作素材
                  </label>
                  <span className="collie-mono-meta">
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
                    className="text-[12.5px] hover:underline"
                    style={{ color: "var(--collie-accent-text)" }}
                  >
                    {selectedCount === materials.length ? "全不选" : "全选"}
                  </button>
                )}
              </div>

              <div
                className="rounded-xl max-h-48 overflow-y-auto collie-scroll p-2 space-y-0.5"
                style={{ background: "var(--collie-glass-subtle)" }}
              >
                {loadingMaterials ? (
                  <div
                    className="py-8 text-center text-[13px]"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    正在拉取时段内素材
                  </div>
                ) : materials.length === 0 ? (
                  <div
                    className="py-8 text-center text-[13px]"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    暂无匹配素材
                  </div>
                ) : (
                  materials.map((item) => (
                    <label
                      key={item.key}
                      className="flex items-start gap-2.5 p-2 rounded-lg cursor-pointer hover:bg-[var(--collie-glass-hover)] transition-colors"
                    >
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={() => toggleMaterial(item.key)}
                        className="mt-1 rounded accent-[var(--collie-accent)]"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-[13.5px] font-medium truncate">
                          {item.title}
                        </div>
                        <div className="collie-mono-meta flex items-center gap-1.5">
                          <span>{item.projectName}</span>
                          <span>·</span>
                          <span>
                            {item.kind === "mr" ? "!" : "#"}
                            {item.iid}
                          </span>
                          <span>·</span>
                          <span>{item.statusTag}</span>
                          {item.timeSpentHuman && (
                            <span className="ml-auto">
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

            {/* Extra Notes */}
            <div className="space-y-1.5">
              <label
                className="text-[13px] font-medium"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                补充事项（可选）
              </label>
              <textarea
                value={extraNotes}
                onChange={(e) => setExtraNotes(e.target.value)}
                rows={2}
                placeholder="会议、沟通或未记录在 GitLab 的事项"
                className="glass-input w-full rounded-xl px-3 py-2 text-[13.5px] leading-[1.55] resize-none"
              />
            </div>

            {/* Template + Dual Channel */}
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label
                  className="text-[13px] font-medium"
                  style={{ color: "var(--collie-text-secondary)" }}
                >
                  模板
                </label>
                <select
                  value={templateId}
                  onChange={(e) => {
                    setTemplateId(e.target.value);
                    const found = templates.find((t) => t.id === e.target.value);
                    if (found) setWriteToDingtalk(found.writeToDingtalk);
                  }}
                  className="glass-input w-full h-9 px-3 rounded-lg text-[13.5px]"
                >
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label
                  className="text-[13px] font-medium"
                  style={{ color: "var(--collie-text-secondary)" }}
                >
                  生成通道
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setChannel("t3code")}
                    className="p-3 rounded-xl border text-left transition-colors"
                    style={{
                      background:
                        channel === "t3code"
                          ? "var(--collie-accent-soft)"
                          : "var(--collie-glass-subtle)",
                      borderColor:
                        channel === "t3code"
                          ? "var(--collie-accent)"
                          : "transparent",
                    }}
                  >
                    <div className="font-medium text-[13.5px]">T3 Code</div>
                    <div
                      className="text-[12px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      支持钉钉 MCP 写回
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setChannel("generic")}
                    className="p-3 rounded-xl border text-left transition-colors"
                    style={{
                      background:
                        channel === "generic"
                          ? "var(--collie-accent-soft)"
                          : "var(--collie-glass-subtle)",
                      borderColor:
                        channel === "generic"
                          ? "var(--collie-accent)"
                          : "transparent",
                    }}
                  >
                    <div className="font-medium text-[13.5px]">通用接口</div>
                    <div
                      className="text-[12px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      直接生成 Markdown
                    </div>
                  </button>
                </div>

                {channel === "t3code" && (
                  <label
                    className="inline-flex items-center gap-2 pt-1 text-[13px] cursor-pointer select-none"
                    style={{ color: "var(--collie-text-secondary)" }}
                  >
                    <input
                      type="checkbox"
                      checked={writeToDingtalk}
                      onChange={(e) => setWriteToDingtalk(e.target.checked)}
                      className="rounded accent-[var(--collie-accent)]"
                    />
                    <span>草稿确认后在 T3 Code 中写入钉钉</span>
                  </label>
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={generating || selectedProjectIds.length === 0}
              onClick={() => void handleGenerate()}
              className="glass-btn-primary w-full h-10 rounded-xl text-[14px] font-medium inline-flex items-center justify-center gap-2"
            >
              {generating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.6} />
                  正在生成
                </>
              ) : (
                "生成周报草稿"
              )}
            </button>
          </div>

          {/* Right: Editable Markdown Output + Preview + Copy */}
          <div
            className="p-6 flex flex-col min-h-0 space-y-3"
            style={{ borderColor: "var(--collie-border)" }}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="text-[13.5px] font-semibold"
                style={{ color: "var(--collie-text-secondary)" }}
              >
                周报成稿
              </span>
              <div className="flex items-center gap-1.5">
                {editableContent && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPreviewMode((v) => !v)}
                      className="collie-ghost h-8 px-2.5 rounded-lg text-[13px]"
                    >
                      {previewMode ? "编辑" : "预览"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="collie-ghost h-8 px-2.5 rounded-lg text-[13px] inline-flex items-center gap-1.5"
                    >
                      {copied ? (
                        <Check className="w-3.5 h-3.5" strokeWidth={1.6} />
                      ) : (
                        <Copy className="w-3.5 h-3.5" strokeWidth={1.6} />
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
                    className="glass-btn-primary h-8 px-3 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} />
                    打开 T3 会话
                  </button>
                )}
              </div>
            </div>

            {!editableContent ? (
              <div
                className="flex-1 rounded-xl flex items-center justify-center p-8 text-center text-[13.5px]"
                style={{
                  background: "var(--collie-glass-subtle)",
                  color: "var(--collie-text-muted)",
                }}
              >
                选择时间与素材后，点击左侧生成周报草稿
              </div>
            ) : previewMode ? (
              <div
                className="flex-1 min-h-0 overflow-y-auto collie-scroll rounded-xl p-5 collie-markdown select-text"
                style={{ background: "var(--collie-glass-subtle)" }}
              >
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {editableContent}
                </ReactMarkdown>
              </div>
            ) : (
              <textarea
                value={editableContent}
                onChange={(e) => setEditableContent(e.target.value)}
                className="glass-input flex-1 min-h-[280px] w-full rounded-xl p-4 font-mono text-[13px] leading-[1.65] resize-none select-text"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
