import { describe, expect, it } from "vitest";
import type { MergeRequestItem, ProjectConfig } from "../types/collie";
import {
  classifyMrReviewStage,
  computeMrRequestReviewLabels,
  DEFAULT_MR_REVIEW_LABELS,
  getEffectiveMrReviewLabels,
  getMrReviewActionState,
  getMrReviewStageMeta,
  isMrQueuedForReview,
  resolveProjectReviewTriggerLabel,
} from "./mrReview";

function makeProject(overrides: Partial<ProjectConfig> = {}): ProjectConfig {
  return {
    id: "proj-1",
    accountId: "acc-1",
    remoteProjectId: 146,
    name: "BidMind",
    pathWithNamespace: "linxiuxing/bidmind",
    webUrl: "http://10.52.3.188/linxiuxing/bidmind",
    role: "manager",
    reviewLabelPrefix: "ai-review",
    reviewLabels: [...DEFAULT_MR_REVIEW_LABELS],
    reviewStageLabels: null,
    reviewBotHealthUrl: null,
    enabled: true,
    ...overrides,
  };
}

function makeMr(
  labelNames: string[],
  overrides: Partial<MergeRequestItem> = {}
): MergeRequestItem {
  return {
    id: 1,
    iid: 10,
    projectId: "proj-1",
    remoteProjectId: 146,
    projectName: "BidMind",
    title: "test mr",
    description: "",
    state: "opened",
    sourceBranch: "feat/a",
    targetBranch: "develop#1",
    assignees: [],
    reviewers: [],
    labels: labelNames.map((name) => ({ name, color: "#1F75CB" })),
    reviewLabels: [],
    hasConflicts: false,
    draft: false,
    userNotesCount: 0,
    webUrl: "",
    createdAt: "",
    updatedAt: "",
    hasMentionForMe: false,
    ...overrides,
  };
}

describe("mrReview domain helpers", () => {
  it("preserves running-over-pending priority when only pending is customized", () => {
    const project = makeProject({
      reviewStageLabels: {
        pending: ["ai-review::needed"],
        running: [],
        changesRequested: [],
        needsHuman: [],
        readyForHuman: [],
      },
    });
    const activeMr = makeMr(["ai-review::needed", "ai-review-running"]);
    expect(classifyMrReviewStage(activeMr, project)).toBe("running");
    expect(getMrReviewActionState(activeMr, project)).toEqual({
      kind: "running",
      label: "审核中",
      disabled: true,
    });
  });

  it("never picks a non-pending custom label as trigger when only readyForHuman is set", () => {
    const project = makeProject({
      reviewLabels: ["已通过"],
      reviewStageLabels: {
        pending: [],
        running: [],
        changesRequested: [],
        needsHuman: [],
        readyForHuman: ["已通过"],
      },
    });
    expect(resolveProjectReviewTriggerLabel(project)).toBe("ai-review::needed");
    const { trigger, nextLabels } = computeMrRequestReviewLabels(
      [
        { name: "backend", color: "#000" },
        { name: "已通过", color: "#0E8A16" },
      ],
      project
    );
    expect(trigger).toBe("ai-review::needed");
    expect(nextLabels.map((l) => l.name)).toEqual([
      "backend",
      "ai-review::needed",
    ]);
  });

  it("does not let unrelated business labels containing needed/paused interfere with review state", () => {
    const project = makeProject();
    const docsNeededMr = makeMr(["docs-needed", "qa-needed"]);
    expect(isMrQueuedForReview(docsNeededMr, project)).toBe(false);
    expect(getMrReviewStageMeta(docsNeededMr, project)).toMatchObject({
      key: "pending",
      title: "未触发审核",
      hasReviewLabel: false,
    });
    expect(getMrReviewActionState(docsNeededMr, project)).toEqual({
      kind: "request",
      label: "请求 AI 审核",
      disabled: false,
    });

    const runningWithUnrelatedPause = makeMr([
      "ai-review-running",
      "deploy-paused",
      "暂停发布",
    ]);
    expect(getMrReviewActionState(runningWithUnrelatedPause, project)).toEqual({
      kind: "running",
      label: "审核中",
      disabled: true,
    });
  });

  it("does not leak stale cached mr.reviewLabels when updated project config matches nothing", () => {
    const project = makeProject({
      reviewLabelPrefix: "",
      reviewLabels: [],
      reviewStageLabels: {
        pending: ["待评审"],
        running: ["评审中"],
        changesRequested: ["打回修改"],
        needsHuman: ["待拍板"],
        readyForHuman: ["已通过"],
      },
    });
    const mrWithStaleCache = makeMr(["前端"], {
      reviewLabels: [{ name: "ai-review::ready-for-human", color: "#0E8A16" }],
    });
    expect(getEffectiveMrReviewLabels(mrWithStaleCache, project)).toEqual([]);
    expect(classifyMrReviewStage(mrWithStaleCache, project)).toBe("pending");
    expect(getMrReviewStageMeta(mrWithStaleCache, project).title).toBe(
      "未触发审核"
    );
  });

  it("strips custom-prefix process labels and case-variant review labels in computeMrRequestReviewLabels", () => {
    const project = makeProject({
      reviewLabelPrefix: "qa",
      reviewLabels: [],
    });
    const { trigger, nextLabels } = computeMrRequestReviewLabels(
      [
        { name: "backend", color: "#111" },
        { name: "QA-Paused", color: "#E11D48" },
        { name: "QA::Changes-Requested", color: "#D73A4A" },
      ],
      project
    );
    expect(trigger).toBe("qa::needed");
    expect(nextLabels.map((l) => l.name)).toEqual(["backend", "qa::needed"]);
  });
});
