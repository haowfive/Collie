import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import type { LabelInfo, MrReviewStageLabels } from "../../types/collie";
import {
  DEFAULT_MR_REVIEW_STAGE_LABELS,
  getAllStageConfiguredLabels,
  MR_REVIEW_BOARD_COLUMNS,
} from "../../utils/mrReview";

interface ReviewStageLabelsEditorProps {
  stageLabels: MrReviewStageLabels | null;
  projectLabels: LabelInfo[];
  onChange: (next: MrReviewStageLabels | null) => void;
  onResetDefault: () => void;
}

export function ReviewStageLabelsEditor({
  stageLabels,
  projectLabels,
  onChange,
  onResetDefault,
}: ReviewStageLabelsEditorProps) {
  const [pickerField, setPickerField] = useState<
    keyof MrReviewStageLabels | null
  >(null);
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pickerField) return;
    const onOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerField(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setPickerField(null);
      }
    };
    document.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [pickerField]);

  const current: MrReviewStageLabels = {
    pending: stageLabels?.pending ?? [],
    running: stageLabels?.running ?? [],
    changesRequested: stageLabels?.changesRequested ?? [],
    needsHuman: stageLabels?.needsHuman ?? [],
    readyForHuman: stageLabels?.readyForHuman ?? [],
  };

  const hasAnyCustom = getAllStageConfiguredLabels(stageLabels).length > 0;

  const updateField = (
    field: keyof MrReviewStageLabels,
    values: string[]
  ) => {
    const cleaned = Array.from(
      new Set(values.map((s) => s.trim()).filter(Boolean))
    );
    const next: MrReviewStageLabels = { ...current, [field]: cleaned };
    const isEmpty = getAllStageConfiguredLabels(next).length === 0;
    onChange(isEmpty ? null : next);
  };

  const toggleProjectLabel = (
    field: keyof MrReviewStageLabels,
    labelName: string
  ) => {
    const list = current[field];
    const exists = list.some(
      (n) => n.toLowerCase() === labelName.toLowerCase()
    );
    const next = exists
      ? list.filter((n) => n.toLowerCase() !== labelName.toLowerCase())
      : [...list, labelName];
    updateField(field, next);
  };

  return (
    <div
      className="rounded-xl p-3 space-y-2.5"
      style={{ background: "var(--collie-glass-subtle)" }}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <div
            className="text-[12px] font-medium"
            style={{ color: "var(--collie-text-secondary)" }}
          >
            MR 审核状态列映射（留空默认识别 ai-review 协议）
          </div>
          <div
            className="text-[11px] mt-0.5"
            style={{ color: "var(--collie-text-muted)" }}
          >
            支持任意英文/中文标签，逗号分隔；「待审核」首项将作为「请求 AI 审核」触发标签
          </div>
        </div>
        {hasAnyCustom && (
          <button
            type="button"
            onClick={onResetDefault}
            className="text-[11.5px] shrink-0 hover:underline"
            style={{ color: "var(--collie-text-muted)" }}
          >
            恢复默认
          </button>
        )}
      </div>

      <div className="space-y-2">
        {MR_REVIEW_BOARD_COLUMNS.map((col) => {
          const field = col.stageField;
          const values = current[field];
          const defaultPlaceholder =
            DEFAULT_MR_REVIEW_STAGE_LABELS[field].join(", ");
          const pickerOpen = pickerField === field;

          return (
            <div
              key={col.key}
              className="grid grid-cols-1 sm:grid-cols-[120px_1fr] items-center gap-2"
            >
              <div className="inline-flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: col.color }}
                />
                <span
                  className="text-[12px] font-medium truncate"
                  style={{ color: "var(--collie-text-primary)" }}
                >
                  {col.title}
                </span>
              </div>

              <div className="flex items-center gap-1.5 min-w-0">
                <StageLabelsRowInput
                  values={values}
                  placeholder={`默认：${defaultPlaceholder}`}
                  onCommit={(nextVals) => updateField(field, nextVals)}
                />

                {projectLabels.length > 0 && (
                  <div
                    className="relative shrink-0"
                    ref={pickerOpen ? pickerRef : undefined}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setPickerField(pickerOpen ? null : field)
                      }
                      className="glass-pill h-8 px-2.5 rounded-lg text-[11.5px] font-medium inline-flex items-center gap-1 shrink-0"
                      title="从当前项目 GitLab 标签勾选"
                    >
                      <span>选标签</span>
                      <ChevronDown className="w-3 h-3" strokeWidth={1.6} />
                    </button>

                    {pickerOpen && (
                      <div
                        data-collie-menu-open="true"
                        className="glass-popover absolute right-0 top-9 w-60 rounded-xl p-1.5 z-50"
                      >
                        <div className="max-h-56 overflow-y-auto collie-scroll space-y-0.5">
                          {projectLabels.map((lbl) => {
                            const checked = values.some(
                              (v) =>
                                v.toLowerCase() === lbl.name.toLowerCase()
                            );
                            return (
                              <button
                                key={lbl.name}
                                type="button"
                                onClick={() =>
                                  toggleProjectLabel(field, lbl.name)
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-[12px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                                style={{
                                  background: checked
                                    ? "var(--collie-accent-soft)"
                                    : "transparent",
                                  color: checked
                                    ? "var(--collie-accent-text)"
                                    : "var(--collie-text-primary)",
                                }}
                              >
                                <span className="inline-flex items-center gap-2 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: lbl.color }}
                                  />
                                  <span className="truncate font-medium">
                                    {lbl.name}
                                  </span>
                                </span>
                                {checked && (
                                  <Check
                                    className="w-3.5 h-3.5 shrink-0"
                                    strokeWidth={1.8}
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function StageLabelsRowInput({
  values,
  placeholder,
  onCommit,
}: {
  values: string[];
  placeholder: string;
  onCommit: (next: string[]) => void;
}) {
  const joined = values.join(", ");
  const [text, setText] = useState(joined);

  useEffect(() => {
    setText((prev) => {
      const prevNorm = prev
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .join(", ");
      return prevNorm === joined ? prev : joined;
    });
  }, [joined]);

  return (
    <input
      type="text"
      value={text}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        onCommit(
          raw
            .split(/[,，]/)
            .map((s) => s.trim())
            .filter(Boolean)
        );
      }}
      placeholder={placeholder}
      className="glass-input flex-1 min-w-0 h-8 px-2.5 rounded-lg text-[12px] font-mono"
    />
  );
}
