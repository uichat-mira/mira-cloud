import { describe, expect, it } from "vitest";
import {
  advance,
  changeFrequency,
  decide,
  finish,
  isSession,
  nextCheck,
  pause,
  resume,
  start,
  timeLabel,
  type Plan,
} from "../src/features/work/overnight-model";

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
