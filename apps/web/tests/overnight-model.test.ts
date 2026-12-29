import { describe, expect, it } from "vitest";
import {
  advance,
  changeFrequency,
  decide,
  deadlineOf,
  milestones,
  finish,
  isSession,
  nextCheck,
  pause,
  resume,
  start,
  timeLabel,
  type Plan,
} from "../src/features/work/overnight-model";

import {
  coverage,
  deadlineFromText,
  intervalFromText,
  nightPlan,
} from "../src/features/work/overnight-plan";
import {
  createDelegationDraft,
  changeDocumentConfig,
  acceptDocumentStage,
} from "../src/features/work/delegation-document";

const plan: Plan = { frequency: 1, subject: "AI 产品动态", makers: true, allowDraft: true };
const morning = 33 * 60;

describe("overnight delegation fixture", () => {
  it("runs 11 checks without publishing 11 notifications and distinguishes ready from delivered", () => {
    const initial = start(plan);
    expect(timeLabel(initial.now)).toBe("21:50");
    expect(nextCheck(initial)).toBe(22 * 60);
    const ready = advance(initial, morning - 5);
    expect(ready.report).toBe("ready");
    expect(ready.checks.map(({ at }) => timeLabel(at))).toEqual([
      "22:00",
      "23:00",
      "00:00",
      "01:00",
      "02:00",
      "03:00",
      "04:00",
      "05:00",
      "06:00",
      "07:00",
      "08:00",
    ]);
    expect(ready.checks.filter(({ kind }) => kind === "important")).toHaveLength(1);
    expect(ready.checks.filter(({ kind }) => kind === "gap")).toMatchObject([{ at: 30 * 60 }]);
    expect(ready.checks.some(({ kind }) => kind === "skipped")).toBe(false);
    expect(ready.events).toHaveLength(4); // Receipt, finding, approval request, report.
    expect(nextCheck(ready)).toBeNull();
    const done = advance(ready);
    expect(done).toMatchObject({ now: morning, status: "completed", report: "delivered" });
    expect(done).toEqual(advance(initial, morning + 60));
    expect(initial.checks).toEqual([]);
    expect(advance(done)).toBe(done);
    expect(finish(done)).toBe(done);
  });

  it("skips two checks from 22:05 through 00:15, resumes at 01:00 and never backfills", () => {
    const first = advance(start(plan));
    expect(timeLabel(first.now)).toBe("22:05");
    const stopped = advance(pause(first));
    expect(timeLabel(stopped.now)).toBe("00:15");
    expect(nextCheck(stopped)).toBeNull();
    const active = resume(stopped);
    expect(nextCheck(active)).toBe(25 * 60);
    expect(active.checks).toEqual(stopped.checks);
    const done = advance(active, morning);
    expect(
      done.checks.filter(({ kind }) => kind === "skipped").map(({ at }) => timeLabel(at)),
    ).toEqual(["23:00", "00:00"]);
    expect(done.checks.filter(({ kind }) => kind !== "skipped")).toHaveLength(9);
    expect(done.report).toBe("delivered");
  });

  it("keeps the deadline while paused, even when nothing was covered", () => {
    const empty = advance(pause(start(plan)), morning);
    expect(empty.checks).toHaveLength(11);
    expect(empty.checks.every(({ kind }) => kind === "skipped")).toBe(true);
    expect(empty).toMatchObject({ decision: "none", status: "completed", report: "delivered" });
    expect(resume(empty)).toBe(empty);
    const late = advance(pause(advance(start(plan), 30 * 60 + 10)), morning);
    expect(late.checks.filter(({ kind }) => kind === "skipped")).toHaveLength(2);
    expect(late.report).toBe("delivered");
  });

  it("only changes future slots and leaves no check at the delivery boundary", () => {
    const last = advance(start(plan), 24 * 60 + 15);
    const slower = changeFrequency(last, 6);
    expect(slower.checks).toEqual(last.checks);
    expect(last.plan.frequency).toBe(1);
    expect(nextCheck(slower)).toBe(28 * 60);
    const done = advance(slower, morning);
    expect(done.checks.map(({ at }) => timeLabel(at))).toEqual([
      "22:00",
      "23:00",
      "00:00",
      "04:00",
    ]);
    expect(changeFrequency(done, 1)).toBe(done);
    const daily = advance(start({ ...plan, frequency: 24 }), morning);
    expect(daily.checks).toHaveLength(1);
    expect(daily.report).toBe("delivered");
  });

  it("applies one answer only to the external draft, without changing monitoring", () => {
    const pending = advance(start(plan));
    const done = advance(pending, morning);
    expect(done.decision).toBe("pending");
    expect(decide(done, "approved")).toBe(done);
    for (const answer of ["approved", "rejected", "returned"] as const) {
      const answered = decide(pending, answer);
      expect(answered.decision).toBe(answer);
      expect(decide(answered, "approved")).toBe(answered);
      expect(advance(answered, morning).checks).toEqual(done.checks);
    }
    const privateOnly = advance(start({ ...plan, makers: false, allowDraft: false }), morning);
    expect(privateOnly.decision).toBe("none");
    expect(privateOnly.checks.some(({ kind }) => kind === "gap")).toBe(false);
  });

  it("ends early without inventing a report, resetting the record or accepting late approvals", () => {
    const first = advance(start(plan));
    const ended = finish(pause(first));
    expect(ended).toMatchObject({ status: "ended", report: "cancelled", checks: first.checks });
    expect(nextCheck(ended)).toBeNull();
    expect(advance(ended, morning)).toBe(ended);
    expect(decide(ended, "approved")).toBe(ended);
    expect(resume(ended)).toBe(ended);
  });

  it("restores a serialized session while rejecting corrupt clocks, states and evidence", () => {
    const first = advance(start(plan));
    for (const value of [first, pause(first), finish(first), advance(first, morning)]) {
      expect(isSession(JSON.parse(JSON.stringify(value)))).toBe(true);
    }
    expect(isSession(null)).toBe(false);
    expect(isSession({ ...first, plan: { ...plan, frequency: 0 } })).toBe(false);
    expect(isSession({ ...first, now: morning })).toBe(false);
    expect(isSession({ ...first, report: "delivered" })).toBe(false);
    expect(isSession({ ...first, checks: [] })).toBe(false);
    expect(isSession({ ...first, checks: [...first.checks, ...first.checks] })).toBe(false);
  });
});

describe("editable overnight plan", () => {
  it.each([
    [1920, 1, 10, "07:00"],
    [1920, 2, 5, "06:00"],
    [1980, 3, 4, "07:00"],
    [2040, 3, 4, "07:00"],
    [2040, 1, 12, "09:00"],
  ] as const)("delivers at %i with interval %i", (deadline, frequency, count, last) => {
    const changed = { ...plan, deadline, frequency };
    expect(coverage(frequency, deadline)).toEqual({ count, last: "明早 " + last });
    const initial = start(changed);
    expect(milestones(changed).slice(-2)).toEqual([deadline - 5, deadline]);
    const ready = advance(initial, deadline - 5);
    expect(ready.report).toBe("ready");
    expect(ready.checks).toHaveLength(count);
    expect(ready.checks.map((c) => timeLabel(c.at)).at(-1)).toBe(last);
    expect(nextCheck(ready)).toBeNull();
    const delivered = advance(ready);
    expect(delivered.report).toBe("delivered");
    expect(delivered.now).toBe(deadline);
    expect(delivered.checks).toEqual(ready.checks);
    expect(isSession(delivered)).toBe(true);
    expect(isSession({ ...delivered, now: deadline + 1 })).toBe(false);
    expect(isSession({ ...delivered, plan: { ...changed, deadline: deadline + 10 } })).toBe(false);
    expect(advance(pause(initial), deadline + 500).checks.every((c) => c.kind === "skipped")).toBe(
      true,
    );
    expect(decide(delivered, "approved")).toBe(delivered);
  });

  it("keeps frequency and morning deadline explicit without confusing the start or guessing at ambiguous times", () => {
    expect(deadlineFromText("今晚22:00开始，明早八点交付")).toBe("08:00");
    expect(deadlineFromText("今晚十点起，次日 10：00 交报告")).toBe("10:00");
    expect(deadlineFromText("明早九点半")).toBe("pending");
    expect(deadlineFromText("明早8点或9点")).toBe("pending");
    expect(deadlineFromText("今晚22:00开始，每两小时一次")).toBeUndefined();
    expect(intervalFromText("每隔两个小时看一次", true)).toBe("2h");
    expect(intervalFromText("每3小时一次", true)).toBe("3h");
    expect(intervalFromText("每12小时一次", true)).toBeUndefined();
    expect(intervalFromText("每小时还是每两小时？", true)).toBeUndefined();
  });

  it("carries only the reviewed settings to the report and keeps the evidence for the chosen topic", () => {
    let d = createDelegationDraft("overnight");
    d = changeDocumentConfig(d, 0, "makers", false);
    d = changeDocumentConfig(d, 0, "opensource", true);
    d = changeDocumentConfig(d, 1, "deadline", "10:00");
    d = changeDocumentConfig(d, 1, "frequency", "3h");
    d = changeDocumentConfig(d, 2, "allowDraft", false);
    for (const stage of [0, 1, 2] as const) d = acceptDocumentStage(d, stage);
    expect(d.acceptedCount).toBe(3);
    expect(d.stages[2].markdown).toContain("10:00");
    const accepted = nightPlan(d);
    if (!accepted) throw new Error("Missing reviewed plan");
    expect(accepted).toMatchObject({ subject: "开源工具晨报", frequency: 3, deadline: 2040 });
    const report = advance(start(accepted), deadlineOf(accepted));
    expect(report.decision).toBe("none");
    expect(report.checks[0]).toMatchObject({
      source: "苇草 · 版本发布说明",
      original: expect.stringContaining("本地索引"),
      why: expect.stringContaining("检索服务"),
    });
    expect(advance(start({ ...plan, makers: false })).checks[0]?.source).toContain("折页");
  });
});
