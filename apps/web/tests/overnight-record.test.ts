// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  acceptDocumentStage,
  changeDocumentConfig,
  createDelegationDraft,
} from "../src/features/work/delegation-document";
import {
  advance,
  beginCheck,
  changeFrequency,
  DEADLINE,
  isSession,
  start,
} from "../src/features/work/overnight-model";
import { nightDraftKey, nightRunKey } from "../src/features/work/overnight-plan";
import {
  acceptTogether,
  acceptedPlan,
  clearNight,
  quickDraft,
  restore,
  saveNight,
  canReviewTogether,
} from "../src/features/work/night/record";
import {
  saveAssignment,
  readJobs,
  updateJob,
  saveReviewedJob,
  transition,
} from "../src/features/work/night/jobs";

function example() {
  const draft = acceptTogether(quickDraft());
  const plan = draft && acceptedPlan(draft);
  if (!plan) throw new Error("missing accepted plan");
  return { draft, session: start(plan) };
}
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it("preserves the delivered record when the second reset fails", () => {
  const { draft, session } = example();
  const delivered = advance(session, DEADLINE);
  saveNight(null, draft, delivered);
  const remove = Storage.prototype.removeItem;
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key) {
    if (key === nightDraftKey) throw Error("blocked");
    remove.call(this, key);
  });
  expect(clearNight).toThrow("blocked");
  expect(restore()?.session).toEqual(delivered);
});

it("refuses combined scopes which a single choice cannot represent", () => {
  const both = changeDocumentConfig(quickDraft(), 0, "opensource", true);
  expect(canReviewTogether(both)).toBe(false);
  expect(acceptTogether(both)).toBeNull();
  let detailed = both;
  for (const i of [0, 1, 2] as const) detailed = acceptDocumentStage(detailed, i);
  expect(acceptedPlan(detailed)).toMatchObject({ makers: true, opensource: true });
});

it("rejects an unsubmitted comment even when all three stages were accepted", () => {
  const { draft } = example();
  draft.pendingComment = { stage: 2, text: "先不要交付", anchor: null };
  expect(acceptedPlan(draft)).toBeNull();
  sessionStorage.setItem(nightDraftKey, JSON.stringify(draft));
  expect(restore()).toBeNull();
});

it("requires the accepted and current stages to agree in both directions", () => {
  let draft = createDelegationDraft("radar");
  for (const i of [0, 1, 2] as const) draft = acceptDocumentStage(draft, i);
  const accepted = draft.stages[0].accepted;
  if (!accepted) throw Error("missing accepted version");
  accepted.config["stale"] = "value";
  expect(() => saveReviewedJob(draft)).toThrow();
  expect(readJobs()).toEqual([]);
});

it("checks the title and recorded rule history without rejecting future changes", () => {
  const { draft, session } = example();
  const inFlight = beginCheck(session);
  const changed = changeFrequency(inFlight, 3);
  const delivered = advance(changed, DEADLINE);
  saveNight(null, draft, delivered);
  expect(restore()?.session).toEqual(delivered);
  const invalid = { ...delivered, plan: { ...delivered.plan, subject: "另一份报告" } };
  sessionStorage.setItem(nightRunKey, JSON.stringify(invalid));
  expect(restore()).toBeNull();
  expect(isSession({ ...delivered, checks: [] })).toBe(false);
  expect(isSession({ ...changed, inFlight: { ...changed.inFlight, version: 10 } })).toBe(false);
});

it("distinguishes uninitialized storage from truncated records", () => {
  expect(restore()?.session).toBeNull();
  sessionStorage.setItem(nightDraftKey, "");
  expect(restore()).toBeNull();
});

it("rejects stale bookmark updates and never schedules a second run for a one-off task", () => {
  saveAssignment({ intent: "一份工作", title: "模拟", terms: [], recurring: false });
  const [job] = readJobs();
  if (!job) throw Error("missing job");
  expect(transition(job, "pause")).toBe(job);
  const [started] = updateJob(job, "start");
  if (!started) throw Error("missing run");
  const [finished] = updateJob(started, "finish");
  if (!finished) throw Error("missing result");
  updateJob(finished, "bookmark");
  expect(() => updateJob(finished, "bookmark")).toThrow();
  expect(readJobs()[0]?.bookmarked).toBe(true);
});
