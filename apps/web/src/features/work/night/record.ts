import {
  acceptDocumentStage,
  changeDocumentConfig,
  createDelegationDraft,
  isAgreementConsistent,
  parseDelegationDraft,
  stageReady,
  type DelegationDraft,
} from "../delegation-document";
import { deadlineOf, isSession, start, type Session } from "../overnight-model";
import { nightDraftKey, nightPlan, nightRunKey } from "../overnight-plan";

export const exampleIntent = "今晚每小时帮我留意 AI 行业里独立开发者的动向，明早九点给我一份晨报。";
export function quickDraft(intent = exampleIntent) {
  return changeDocumentConfig(createDelegationDraft("overnight", intent), 2, "allowDraft", false);
}

// The concise review can only commit an untouched template. Once somebody
// starts a detailed review its versions, annotations and gates stay in charge.
export function canReviewTogether(draft: DelegationDraft) {
  return (
    draft.scenarioId === "overnight" &&
    !draft.acceptedCount &&
    draft.editingHistorical === null &&
    !draft.pendingComment &&
    !draft.comments.length &&
    ([0, 1, 2] as const).every((i) => {
      const stage = draft.stages[i];
      return (
        !stage.accepted &&
        !stage.history.length &&
        !stage.reviewHistory?.length &&
        isAgreementConsistent(draft, i)
      );
    })
  );
}

export function needsFocus(draft: DelegationDraft) {
  return draft.intent !== exampleIntent && draft.stages[0].config["focusChosen"] !== true;
}

// Track the user's explicit choice even when it matches the template's default.
export function selectFocus(
  draft: DelegationDraft,
  topic: "makers" | "products" | "opensource",
): DelegationDraft {
  const updated = changeDocumentConfig(
    changeDocumentConfig(draft, 0, "makers", topic === "makers"),
    0,
    "opensource",
    topic === "opensource",
  );
  const [goal, schedule, delivery] = updated.stages;
  return {
    ...updated,
    stages: [{ ...goal, config: { ...goal.config, focusChosen: true } }, schedule, delivery],
  };
}

export function acceptTogether(draft: DelegationDraft, verified = false) {
  if (needsFocus(draft) || (draft.intent !== exampleIntent && !verified)) return null;
  if (!canReviewTogether(draft)) return null;
  let next = draft;
  for (const stage of [0, 1, 2] as const) next = acceptDocumentStage(next, stage);
  return next.acceptedCount === 3 ? next : null;
}

export function acceptedPlan(draft: DelegationDraft) {
  const final = draft.stages[2];
  if (
    draft.scenarioId !== "overnight" ||
    draft.editingHistorical !== null ||
    draft.acceptedCount !== 3 ||
    !stageReady(draft, 2) ||
    !final.accepted ||
    final.revision !== final.accepted.revision ||
    final.markdown !== final.accepted.markdown ||
    final.config["allowDraft"] !== final.accepted.config["allowDraft"]
  )
    return null;
  return nightPlan(draft);
}

export interface NightRecord {
  draft: DelegationDraft;
  session: Session | null;
}

export function restore(): NightRecord | null {
  try {
    const raw = sessionStorage.getItem(nightDraftKey);
    const run = sessionStorage.getItem(nightRunKey);
    if (!raw && !run) return { draft: quickDraft(), session: null };
    const draft = parseDelegationDraft(raw);
    if (!draft || draft.scenarioId !== "overnight") return null;
    if (draft.acceptedCount < 3) return run ? null : { draft, session: null };
    const plan = acceptedPlan(draft);
    if (!plan) return null;
    if (run === null) return { draft, session: start(plan) };
    const session: unknown = JSON.parse(run);
    if (
      !isSession(session) ||
      session.plan.makers !== plan.makers ||
      session.plan.allowDraft !== plan.allowDraft ||
      !!session.plan.opensource !== !!plan.opensource ||
      deadlineOf(session.plan) !== deadlineOf(plan)
    )
      return null;
    return { draft, session };
  } catch {
    return null;
  }
}

export function clearNight() {
  sessionStorage.removeItem(nightRunKey);
  sessionStorage.removeItem(nightDraftKey);
}

export function saveNight(record: NightRecord | null, next: DelegationDraft, run: Session | null) {
  if (next !== record?.draft) {
    const previous = sessionStorage.getItem(nightDraftKey);
    sessionStorage.setItem(nightDraftKey, JSON.stringify(next));
    // A partially saved fast-forward must not turn into a fresh run on reload.
    if (run) {
      try {
        sessionStorage.setItem(nightRunKey, JSON.stringify(run));
      } catch (error) {
        if (previous === null) sessionStorage.removeItem(nightDraftKey);
        else sessionStorage.setItem(nightDraftKey, previous);
        throw error;
      }
    }
  } else if (run) sessionStorage.setItem(nightRunKey, JSON.stringify(run));
}
