import type {
  LabelInfo,
  MergeRequestItem,
  MrReviewStageLabels,
  ProjectConfig,
} from "../types/collie";

export const DEFAULT_MR_REVIEW_LABELS: ReadonlyArray<string> = [
  "ai-review::needed",
  "ai-review-running",
  "ai-review-retrying",
  "ai-review-paused",
  "ai-review::changes-requested",
  "ai-review::needs-human",
  "ai-review::ready-for-human",
];

export const DEFAULT_MR_REVIEW_LABEL_COLORS: Readonly<Record<string, string>> =
  {
    "ai-review::needed": "#1F75CB",
    "ai-review-running": "#6366F1",
    "ai-review-retrying": "#F59E0B",
    "ai-review-paused": "#E11D48",
    "ai-review::changes-requested": "#D73A4A",
    "ai-review::needs-human": "#FBCA04",
    "ai-review::ready-for-human": "#0E8A16",
  };

export const DEFAULT_MR_REVIEW_STAGE_LABELS: Readonly<MrReviewStageLabels> = {
  pending: ["ai-review::needed"],
  running: ["ai-review-running", "ai-review-retrying", "ai-review-paused"],
  changesRequested: ["ai-review::changes-requested"],
  needsHuman: ["ai-review::needs-human"],
  readyForHuman: ["ai-review::ready-for-human"],
};

export type MrReviewColumnKey =
  | "pending"
  | "running"
  | "changes_requested"
  | "needs_human"
  | "ready_for_human";

export type MrReviewFilter =
  | "all"
  | "conflicts"
  | "ci_failed"
  | `stage:${MrReviewColumnKey}`
  | `label:${string}`;

export interface MrReviewBoardColumnMeta {
  key: MrReviewColumnKey;
  stageField: keyof MrReviewStageLabels;
  title: string;
  color: string;
  hint: string;
}

export const MR_REVIEW_BOARD_COLUMNS: ReadonlyArray<MrReviewBoardColumnMeta> = [
  {
    key: "pending",
    stageField: "pending",
    title: "待审核",
    color: "#1F75CB",
    hint: "触发入队 / 待审核",
  },
  {
    key: "running",
    stageField: "running",
    title: "审核中",
    color: "#6366F1",
    hint: "进行中 / 重试 / 暂停",
  },
  {
    key: "changes_requested",
    stageField: "changesRequested",
    title: "需修改",
    color: "#D73A4A",
    hint: "存在阻断问题需修改",
  },
  {
    key: "needs_human",
    stageField: "needsHuman",
    title: "待人工确认",
    color: "#FBCA04",
    hint: "需人工核实或决策",
  },
  {
    key: "ready_for_human",
    stageField: "readyForHuman",
    title: "可合并",
    color: "#0E8A16",
    hint: "审核通过可人工合并",
  },
];

function cleanLabelList(list?: ReadonlyArray<string> | null): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function getAllStageConfiguredLabels(
  stageLabels?: MrReviewStageLabels | null
): string[] {
  if (!stageLabels) return [];
  return cleanLabelList([
    ...(stageLabels.pending ?? []),
    ...(stageLabels.running ?? []),
    ...(stageLabels.changesRequested ?? []),
    ...(stageLabels.needsHuman ?? []),
    ...(stageLabels.readyForHuman ?? []),
  ]);
}

function getNonPendingStageLabelsLower(
  stageLabels?: MrReviewStageLabels | null
): Set<string> {
  if (!stageLabels) return new Set();
  return new Set(
    cleanLabelList([
      ...(stageLabels.running ?? []),
      ...(stageLabels.changesRequested ?? []),
      ...(stageLabels.needsHuman ?? []),
      ...(stageLabels.readyForHuman ?? []),
    ]).map((s) => s.toLowerCase())
  );
}

export function getEffectiveMrReviewLabels(
  mr: MergeRequestItem,
  project?: ProjectConfig | null
): LabelInfo[] {
  const stageSet = new Set(
    getAllStageConfiguredLabels(project?.reviewStageLabels).map((s) =>
      s.toLowerCase()
    )
  );
  const configuredSet = new Set(
    cleanLabelList(project?.reviewLabels).map((s) => s.toLowerCase())
  );
  const prefix = project?.reviewLabelPrefix?.trim().toLowerCase() ?? "";

  if (stageSet.size > 0 || configuredSet.size > 0 || prefix.length > 0) {
    if (mr.labels.length > 0) {
      return mr.labels.filter((l) => {
        const lower = l.name.trim().toLowerCase();
        return (
          stageSet.has(lower) ||
          configuredSet.has(lower) ||
          (prefix.length > 0 && lower.startsWith(prefix))
        );
      });
    }
  }

  return mr.reviewLabels;
}

export function resolveProjectReviewTriggerLabel(
  project?: ProjectConfig | null
): string {
  if (project) {
    const customPending = cleanLabelList(project.reviewStageLabels?.pending);
    if (customPending.length > 0) return customPending[0];

    const nonPending = getNonPendingStageLabelsLower(project.reviewStageLabels);
    const needed = cleanLabelList(project.reviewLabels).find(
      (l) => !nonPending.has(l.toLowerCase()) && l.toLowerCase().includes("needed")
    );
    if (needed) return needed;

    const prefix = project.reviewLabelPrefix.trim().replace(/::+$/, "");
    if (prefix) return `${prefix}::needed`;

    const firstSafe = cleanLabelList(project.reviewLabels).find(
      (l) => !nonPending.has(l.toLowerCase())
    );
    if (firstSafe) return firstSafe;
  }
  return "ai-review::needed";
}

function matchesLabelSet(
  mrLabelLowers: Set<string>,
  configured?: ReadonlyArray<string> | null
): boolean {
  const list = cleanLabelList(configured);
  return list.some((name) => mrLabelLowers.has(name.toLowerCase()));
}

function matchesDefaultRunning(reviewNames: string[]): boolean {
  return reviewNames.some(
    (n) =>
      n === "ai-review-running" ||
      n === "ai-review-retrying" ||
      n === "ai-review-paused" ||
      n.endsWith("-running") ||
      n.endsWith("-retrying") ||
      n.endsWith("-paused")
  );
}

function matchesDefaultPending(
  reviewNames: string[],
  triggerLower: string
): boolean {
  return reviewNames.some((n) => n === triggerLower || n.includes("needed"));
}

export function isMrQueuedForReview(
  mr: MergeRequestItem,
  project?: ProjectConfig | null
): boolean {
  const allNames = new Set(mr.labels.map((l) => l.name.trim().toLowerCase()));
  const customPending = cleanLabelList(project?.reviewStageLabels?.pending);
  if (customPending.length > 0) {
    return customPending.some((name) => allNames.has(name.toLowerCase()));
  }
  const reviewNames = getEffectiveMrReviewLabels(mr, project).map((l) =>
    l.name.trim().toLowerCase()
  );
  const triggerLower = resolveProjectReviewTriggerLabel(project).toLowerCase();
  return matchesDefaultPending(reviewNames, triggerLower);
}

/**
 * Evaluate stages strictly in priority order:
 * running -> pending -> changes_requested -> needs_human -> ready_for_human.
 * For each stage, use configured labels if non-empty, otherwise use that stage's
 * default review-label matcher so partial stage overrides preserve precedence.
 */
export function classifyMrReviewStage(
  mr: MergeRequestItem,
  project?: ProjectConfig | null
): MrReviewColumnKey {
  const allNames = new Set(mr.labels.map((l) => l.name.trim().toLowerCase()));
  const reviewNames = getEffectiveMrReviewLabels(mr, project).map((l) =>
    l.name.trim().toLowerCase()
  );
  const stages = project?.reviewStageLabels;
  const triggerLower = resolveProjectReviewTriggerLabel(project).toLowerCase();

  // 1. running
  const cfgRunning = cleanLabelList(stages?.running);
  if (cfgRunning.length > 0) {
    if (matchesLabelSet(allNames, cfgRunning)) return "running";
  } else if (matchesDefaultRunning(reviewNames)) {
    return "running";
  }

  // 2. pending
  const cfgPending = cleanLabelList(stages?.pending);
  if (cfgPending.length > 0) {
    if (matchesLabelSet(allNames, cfgPending)) return "pending";
  } else if (matchesDefaultPending(reviewNames, triggerLower)) {
    return "pending";
  }

  // 3. changes_requested
  const cfgChanges = cleanLabelList(stages?.changesRequested);
  if (cfgChanges.length > 0) {
    if (matchesLabelSet(allNames, cfgChanges)) return "changes_requested";
  } else if (reviewNames.some((n) => n.includes("changes-requested"))) {
    return "changes_requested";
  }

  // 4. needs_human
  const cfgNeedsHuman = cleanLabelList(stages?.needsHuman);
  if (cfgNeedsHuman.length > 0) {
    if (matchesLabelSet(allNames, cfgNeedsHuman)) return "needs_human";
  } else if (reviewNames.some((n) => n.includes("needs-human"))) {
    return "needs_human";
  }

  // 5. ready_for_human
  const cfgReady = cleanLabelList(stages?.readyForHuman);
  if (cfgReady.length > 0) {
    if (matchesLabelSet(allNames, cfgReady)) return "ready_for_human";
  } else if (reviewNames.some((n) => n.includes("ready-for-human"))) {
    return "ready_for_human";
  }

  return "pending";
}

export interface MrReviewStageSummary {
  key: MrReviewColumnKey;
  title: string;
  color: string;
  /** Whether the MR explicitly matched a review label (vs untriggered fallback into pending). */
  hasReviewLabel: boolean;
  queued: boolean;
}

export function getMrReviewStageMeta(
  mr: MergeRequestItem,
  project?: ProjectConfig | null
): MrReviewStageSummary {
  const key = classifyMrReviewStage(mr, project);
  const meta =
    MR_REVIEW_BOARD_COLUMNS.find((c) => c.key === key) ??
    MR_REVIEW_BOARD_COLUMNS[0];
  const queued = key === "pending" && isMrQueuedForReview(mr, project);
  const hasReviewLabel = key !== "pending" || queued;
  return {
    key,
    title: hasReviewLabel ? meta.title : "未触发审核",
    color: hasReviewLabel ? meta.color : "#94a3b8",
    hasReviewLabel,
    queued,
  };
}

export interface MrReviewActionState {
  kind: "request" | "rerun" | "queued" | "running";
  label: string;
  disabled: boolean;
}

export function getMrReviewActionState(
  mr: MergeRequestItem,
  project?: ProjectConfig | null
): MrReviewActionState {
  const stage = classifyMrReviewStage(mr, project);

  if (stage === "running") {
    const cfgRunning = new Set(
      cleanLabelList(project?.reviewStageLabels?.running).map((s) =>
        s.toLowerCase()
      )
    );
    const reviewNames = getEffectiveMrReviewLabels(mr, project).map((l) =>
      l.name.trim().toLowerCase()
    );
    const candidateNames =
      cfgRunning.size > 0
        ? mr.labels
            .map((l) => l.name.trim().toLowerCase())
            .filter((n) => cfgRunning.has(n))
        : reviewNames;
    const isPaused = candidateNames.some(
      (n) =>
        n === "ai-review-paused" ||
        n.endsWith("-paused") ||
        n.includes("暂停")
    );
    if (isPaused) {
      return { kind: "rerun", label: "重新审核", disabled: false };
    }
    return { kind: "running", label: "审核中", disabled: true };
  }

  if (stage === "pending") {
    if (isMrQueuedForReview(mr, project)) {
      return { kind: "queued", label: "已入队", disabled: true };
    }
    return { kind: "request", label: "请求 AI 审核", disabled: false };
  }

  return { kind: "rerun", label: "重新审核", disabled: false };
}

export function computeMrRequestReviewLabels(
  currentLabels: LabelInfo[],
  project: ProjectConfig
): { trigger: string; nextLabels: LabelInfo[] } {
  const trigger = resolveProjectReviewTriggerLabel(project);
  const triggerLower = trigger.toLowerCase();
  const prefix = project.reviewLabelPrefix
    .trim()
    .replace(/::+$/, "")
    .toLowerCase();
  const scopedPrefix = prefix ? `${prefix}::` : "ai-review::";

  const dropSet = new Set<string>([
    triggerLower,
    "ai-review-running",
    "ai-review-retrying",
    "ai-review-paused",
    "ai-review::changes-requested",
    "ai-review::needs-human",
    "ai-review::ready-for-human",
    ...cleanLabelList(project.reviewLabels).map((s) => s.toLowerCase()),
    ...getAllStageConfiguredLabels(project.reviewStageLabels).map((s) =>
      s.toLowerCase()
    ),
  ]);
  if (prefix && prefix !== "ai-review") {
    dropSet.add(`${prefix}-running`);
    dropSet.add(`${prefix}-retrying`);
    dropSet.add(`${prefix}-paused`);
  }

  const preserved = currentLabels.filter((l) => {
    const lower = l.name.trim().toLowerCase();
    return !dropSet.has(lower) && !lower.startsWith(scopedPrefix);
  });

  const existingTrigger = currentLabels.find(
    (l) => l.name.trim().toLowerCase() === triggerLower
  );
  const triggerLabel: LabelInfo = existingTrigger ?? {
    name: trigger,
    color: DEFAULT_MR_REVIEW_LABEL_COLORS[trigger] ?? "#1F75CB",
    textColor: "#ffffff",
  };

  return {
    trigger,
    nextLabels: [...preserved, triggerLabel],
  };
}
