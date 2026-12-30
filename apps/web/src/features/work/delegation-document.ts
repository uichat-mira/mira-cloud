import { demoKeys } from "./demo-storage";
import {
  deadlineFromText,
  intervalFromText,
  nightPlan,
  overnight,
  revisionNote,
} from "./overnight-plan";
import { z } from "zod";
import {
  delegationScenarios,
  delegationSummary,
  type DelegationScenario,
  type DelegationScenarioId,
  type DelegationStage,
} from "./delegation-fixtures";

export const MAX_DOCUMENT_LENGTH = 20_000;

// One prototype document owns both editable prose and every JSON UI bound field.
// The renderer receives a projection; it is not a second source of business truth.
const configSchema = z.record(z.string(), z.union([z.string(), z.boolean()]));
const snapshotSchema = z.object({
  markdown: z.string(),
  config: configSchema,
  revision: z.number().int().nonnegative(),
});
const stageSchema = snapshotSchema.extend({
  accepted: snapshotSchema.nullable(),
  history: z.array(snapshotSchema),
  // Superseded draft revisions are not accepted snapshots. Keep them distinct
  // so old-version annotations can be read without inventing a new anchor.
  reviewHistory: z.array(snapshotSchema).optional(),
});
const commentAnchorSchema = z.object({
  from: z.number().int().nonnegative(),
  to: z.number().int().positive(),
  version: z.object({
    stage: z.number().int().min(0).max(2),
    revision: z.number().int().nonnegative(),
  }),
  status: z.enum(["active", "lost"]),
});

const commentSchema = z.object({
  id: z.number().int().nonnegative(),
  stage: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  excerpt: z.string(),
  // Absent for stage-wide notes created before or without a text selection.
  anchor: commentAnchorSchema.optional(),
  text: z.string(),
  status: z.enum(["open", "suggested", "resolved", "abandoned"]),
  suggestedReason: z.string().max(600).optional(),
});
const draftSchema = z.object({
  schemaVersion: z.literal(1),
  scenarioId: z.enum(["radar", "journey", "venture", "custom", "overnight"]),
  intent: z.string().max(500),
  stages: z.tuple([stageSchema, stageSchema, stageSchema]),
  acceptedCount: z.number().int().min(0).max(3),
  editingHistorical: z.union([z.literal(0), z.literal(1), z.literal(2)]).nullable(),
  comments: z.array(commentSchema),
  pendingComment: z
    .object({
      stage: commentSchema.shape.stage,
      text: z.string(),
      anchor: commentAnchorSchema.extend({ id: z.string(), excerpt: z.string() }).nullable(),
    })
    .optional(),
  jobId: z.string().min(1).optional(),
  detailedReview: z.literal(true).optional(),
  historicalCommentBackup: z.array(commentSchema).nullable().optional(),
});

export type ReviewComment = z.infer<typeof commentSchema>;
export type DocumentSnapshot = z.infer<typeof snapshotSchema>;
export type StageDocument = z.infer<typeof stageSchema>;
export type DelegationDraft = z.infer<typeof draftSchema>;

export const DRAFT_STORAGE_KEY = demoKeys.draft;
const AGREEMENT_HEADER = "## 当前约定";

function buildMarkdown(description: string, agreement: string): string {
  return `${description.trim()}\n\n${AGREEMENT_HEADER}\n\n${agreement}\n`;
}

function extractAgreements(markdown: string): string[] {
  const sections = [...markdown.matchAll(/(?:^|\n)## 当前约定\s*\n+/g)];
  if (sections.length !== 1) return [];
  const only = sections[0];
  if (!only) return [];
  return [markdown.slice((only.index ?? 0) + only[0].length).trim()];
}

export function isAgreementConsistent(draft: DelegationDraft, stage: DelegationStage): boolean {
  const record = draft.stages[stage];
  const expected = delegationSummary(draft.scenarioId, stage, record.config);
  if (draft.scenarioId === "overnight") {
    // Without language understanding only template prose and its known local
    // revisions can be certified. Never guess which conflicting text to run.
    const description = stage === 0 ? overnight.text : overnight.sections[stage].description;
    const prose = record.markdown
      .split(AGREEMENT_HEADER)[0]
      ?.trim()
      .split(/\n\s*\n/);
    if (!prose || prose[0] !== description || prose.slice(1).some((line) => line !== revisionNote))
      return false;
  }
  const found = extractAgreements(record.markdown);
  return found.length === 1 && found[0] === expected;
}

function updateAgreement(markdown: string, agreement: string): string {
  const count = (markdown.match(/(?:^|\n)## 当前约定\s*\n/g) ?? []).length;
  if (count !== 1) return markdown;
  return markdown.replace(
    /(^|\n)## 当前约定\s*\n+[^\n]*/m,
    (_match, prefix: string) => `${prefix}${AGREEMENT_HEADER}\n\n${agreement}`,
  );
}

export function createDelegationDraft(
  scenarioId: DelegationScenarioId = "radar",
  intentOverride?: string,
): DelegationDraft {
  const scenario = delegationScenarios[scenarioId];
  const config = { ...scenario.initialConfig };
  const normalizedIntent = (intentOverride?.trim() || scenario.intent).slice(0, 500);
  if (scenarioId === "custom" || scenarioId === "overnight") {
    const interval = intervalFromText(normalizedIntent, scenarioId === "overnight");
    if (scenarioId === "overnight") {
      const deadline = deadlineFromText(normalizedIntent);
      if (deadline) config["deadline"] = deadline;
    }
    config["frequency"] =
      interval && (scenarioId === "custom" || interval !== "weekly") ? interval : "pending";
  }
  const makeStage = (stage: DelegationStage): StageDocument => ({
    markdown: buildMarkdown(
      stage === 0 && scenarioId === "custom"
        ? `你交代的目标：\n\n${normalizedIntent
            .split(/\r?\n/)
            .map((line) => `> ${line}`)
            .join("\n")}\n\n先确认这件事的范围与关键前提；资料、权限和执行条件仍需逐步核实。`
        : stage === 0
          ? scenario.text
          : scenario.sections[stage].description,
      delegationSummary(scenarioId, stage, config),
    ),
    config: { ...config },
    revision: 0,
    accepted: null,
    history: [],
    reviewHistory: [],
  });
  const stages: DelegationDraft["stages"] = [makeStage(0), makeStage(1), makeStage(2)];
  return {
    schemaVersion: 1,
    scenarioId,
    intent: normalizedIntent,
    stages,
    acceptedCount: 0,
    editingHistorical: null,
    comments: [],
    historicalCommentBackup: null,
  };
}

export function parseDelegationDraft(raw: string | null): DelegationDraft | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = draftSchema.safeParse(parsed);
    if (!result.success) return null;
    const draft = result.data;
    // Refuse inconsistent revision metadata from tampered/stale session data.
    if (
      draft.comments.some(
        (item) =>
          item.anchor !== undefined &&
          (item.anchor.version.stage !== item.stage ||
            item.anchor.from >= item.anchor.to ||
            item.anchor.to > 50000 ||
            item.anchor.version.revision > draft.stages[item.stage].revision),
      ) ||
      draft.stages.some(
        (entry, i) =>
          (i < draft.acceptedCount && entry.accepted === null) ||
          entry.history.length > 60 ||
          (entry.reviewHistory?.length ?? 0) > 60 ||
          entry.reviewHistory?.some(
            (item) => item.revision > entry.revision || item.markdown.length > MAX_DOCUMENT_LENGTH,
          ) ||
          entry.markdown.length > MAX_DOCUMENT_LENGTH,
      )
    )
      return null;
    return draft;
  } catch {
    return null;
  }
}

function reviewHistoryBeforeMutation(
  draft: DelegationDraft,
  stage: DelegationStage,
): DocumentSnapshot[] {
  const current = draft.stages[stage];
  const referenced = draft.comments.some(
    (comment) => comment.stage === stage && comment.anchor?.version.revision === current.revision,
  );
  const history = current.reviewHistory ?? [];
  if (!referenced || history.some((snapshot) => snapshot.revision === current.revision)) {
    return history;
  }
  return [
    ...history,
    {
      markdown: current.markdown,
      config: { ...current.config },
      revision: current.revision,
    },
  ].slice(-60);
}

export function changeDocumentMarkdown(
  draft: DelegationDraft,
  stage: DelegationStage,
  markdown: string,
): DelegationDraft {
  const current = draft.stages[stage];
  if (markdown === current.markdown || markdown.length > MAX_DOCUMENT_LENGTH) return draft;
  if (stage < draft.acceptedCount && draft.editingHistorical !== stage) return draft;
  const stages = [...draft.stages] as DelegationDraft["stages"];
  stages[stage] = {
    ...current,
    markdown,
    revision: current.revision + 1,
    reviewHistory: reviewHistoryBeforeMutation(draft, stage),
  };
  return { ...draft, stages };
}

export function changeDocumentConfig(
  draft: DelegationDraft,
  stage: DelegationStage,
  field: string,
  value: unknown,
): DelegationDraft {
  if (stage < draft.acceptedCount && draft.editingHistorical !== stage) return draft;
  const scenario: DelegationScenario = delegationScenarios[draft.scenarioId];
  const descriptor = scenario.sections[stage].fields.find((item) => item.id === field);
  if (!descriptor) return draft;
  const valid =
    descriptor.kind === "toggle"
      ? typeof value === "boolean"
      : typeof value === "string" && descriptor.options.some((option) => option.value === value);
  if (!valid || (typeof value !== "string" && typeof value !== "boolean")) return draft;
  const current = draft.stages[stage];
  if (current.config[field] === value) return draft;
  const config = { ...current.config, [field]: value };
  const agreement = delegationSummary(draft.scenarioId, stage, config);
  // Never overwrite an intentionally edited/conflicting agreement silently.
  const markdown = isAgreementConsistent(draft, stage)
    ? updateAgreement(current.markdown, agreement)
    : current.markdown;
  const stages = [...draft.stages] as DelegationDraft["stages"];
  stages[stage] = {
    ...current,
    config,
    markdown,
    revision: current.revision + 1,
    reviewHistory: reviewHistoryBeforeMutation(draft, stage),
  };
  return { ...draft, stages };
}

export function alignDocumentAgreement(
  draft: DelegationDraft,
  stage: DelegationStage,
): DelegationDraft {
  const current = draft.stages[stage];
  if (stage < draft.acceptedCount && draft.editingHistorical !== stage) return draft;
  const expected = delegationSummary(draft.scenarioId, stage, current.config);
  if (draft.scenarioId === "overnight") {
    const description = stage === 0 ? overnight.text : overnight.sections[stage].description;
    return changeDocumentMarkdown(draft, stage, buildMarkdown(description, expected));
  }
  const firstHeader = current.markdown.indexOf(AGREEMENT_HEADER);
  // Explicit reconciliation discards text after the agreement heading.
  const prose = (
    firstHeader < 0 ? current.markdown : current.markdown.slice(0, firstHeader)
  ).trimEnd();
  return changeDocumentMarkdown(draft, stage, buildMarkdown(prose, expected));
}

function matchesAcceptedStage({ accepted, revision, markdown, config }: StageDocument) {
  return (
    accepted !== null &&
    accepted.revision === revision &&
    accepted.markdown === markdown &&
    Object.keys(accepted.config).length === Object.keys(config).length &&
    Object.entries(config).every(([key, value]) => accepted.config[key] === value)
  );
}

// Both forms hand off the exact document the user reviewed, including every
// accepted field. An unsent comment is still work in progress.
export function hasAcceptedAgreement(draft: DelegationDraft) {
  return (
    draft.acceptedCount === draft.stages.length &&
    draft.editingHistorical === null &&
    !draft.pendingComment &&
    !draft.comments.some((item) => item.status === "open" || item.status === "suggested") &&
    ([0, 1, 2] as const).every((i) => matchesAcceptedStage(draft.stages[i]) && stageReady(draft, i))
  );
}

export function stageReady(draft: DelegationDraft, stage: DelegationStage) {
  if (!isAgreementConsistent(draft, stage)) return false;
  if (stage === 1 && draft.stages[1].config["frequency"] === "pending") return false;
  if (draft.scenarioId !== "overnight") return true;
  if (stage === 1 && draft.stages[1].config["deadline"] === "pending") return false;
  if (stage !== 2) return true;
  if (draft.stages[1].config["deadline"] !== draft.stages[2].config["deadline"]) return false;
  return (
    nightPlan(draft) !== null &&
    ([0, 1] as const).every(
      (i) => matchesAcceptedStage(draft.stages[i]) && isAgreementConsistent(draft, i),
    ) &&
    !draft.comments.some((item) => item.status === "open" || item.status === "suggested")
  );
}

export function acceptDocumentStage(
  draft: DelegationDraft,
  stage: DelegationStage,
): DelegationDraft {
  // Acceptance is a domain invariant; a caller must not bypass the UI guard.
  if (
    draft.pendingComment ||
    stage !== draft.acceptedCount ||
    draft.editingHistorical !== null ||
    draft.comments.some(
      (comment) =>
        comment.stage === stage && (comment.status === "open" || comment.status === "suggested"),
    ) ||
    !stageReady(draft, stage)
  ) {
    return draft;
  }
  const stages = [...draft.stages] as DelegationDraft["stages"];
  const current = stages[stage];
  const accepted: DocumentSnapshot = {
    markdown: current.markdown,
    config: { ...current.config },
    revision: current.revision,
  };
  stages[stage] = { ...current, accepted, history: [...current.history, accepted] };
  if (stage < 2) {
    const next = (stage + 1) as DelegationStage;
    const nextCurrent = stages[next];
    const config = { ...current.config, ...nextCurrent.config };
    // Only fields from the accepted stage should flow into the next-stage config.
    for (const field of delegationScenarios[draft.scenarioId].sections[stage].fields) {
      config[field.id] = current.config[field.id]!;
    }
    const updatedAgreement = delegationSummary(draft.scenarioId, next, config);
    // A user-authored disagreement in a later stage must never be silently repaired.
    const nextWasConsistent = isAgreementConsistent(draft, next);
    stages[next] = {
      ...nextCurrent,
      config,
      markdown: nextWasConsistent
        ? updateAgreement(nextCurrent.markdown, updatedAgreement)
        : nextCurrent.markdown,
    };
  }
  return { ...draft, acceptedCount: stage + 1, stages };
}

export function beginHistoricalEdit(
  draft: DelegationDraft,
  stage: DelegationStage,
): DelegationDraft {
  if (stage >= draft.acceptedCount) return draft;
  const accepted = draft.stages[stage].accepted;
  if (!accepted) return draft;
  const stages = [...draft.stages] as DelegationDraft["stages"];
  stages[stage] = {
    ...stages[stage],
    markdown: accepted.markdown,
    config: { ...accepted.config },
    revision: accepted.revision,
  };
  return {
    ...draft,
    stages,
    editingHistorical: stage,
    historicalCommentBackup: draft.comments.map((item) => ({ ...item })),
  };
}

export function cancelHistoricalEdit(draft: DelegationDraft): DelegationDraft {
  const stage = draft.editingHistorical;
  if (stage === null) return draft;
  const snapshot = draft.stages[stage].accepted;
  if (!snapshot) return draft;
  const stages = [...draft.stages] as DelegationDraft["stages"];
  stages[stage] = {
    ...stages[stage],
    markdown: snapshot.markdown,
    config: { ...snapshot.config },
    revision: snapshot.revision,
  };
  return {
    ...draft,
    stages,
    comments: draft.historicalCommentBackup ?? draft.comments,
    editingHistorical: null,
    historicalCommentBackup: null,
  };
}

export function submitHistoricalRevision(draft: DelegationDraft): DelegationDraft {
  const stage = draft.editingHistorical;
  if (draft.pendingComment || stage === null || !isAgreementConsistent(draft, stage)) return draft;
  const stages = [...draft.stages] as DelegationDraft["stages"];
  for (let i = stage; i < stages.length; i++) {
    const idx = i as DelegationStage;
    stages[idx] = { ...stages[idx], accepted: null };
  }
  return {
    ...draft,
    stages,
    acceptedCount: stage,
    editingHistorical: null,
    historicalCommentBackup: null,
  };
}

export function updateReviewComments(
  draft: DelegationDraft,
  update: (comments: ReviewComment[]) => ReviewComment[],
): DelegationDraft {
  return { ...draft, comments: update(draft.comments) };
}

export function resolveSelectedSuggestedComments(
  draft: DelegationDraft,
  stage: DelegationStage,
  selectedCommentIds: readonly number[],
): DelegationDraft {
  const selected = new Set(selectedCommentIds);
  const hasEligibleComment = draft.comments.some(
    (comment) =>
      comment.stage === stage && comment.status === "suggested" && selected.has(comment.id),
  );
  if (!hasEligibleComment) return draft;
  return updateReviewComments(draft, (comments) =>
    comments.map((comment) =>
      comment.stage === stage && comment.status === "suggested" && selected.has(comment.id)
        ? { ...comment, status: "resolved" }
        : comment,
    ),
  );
}
