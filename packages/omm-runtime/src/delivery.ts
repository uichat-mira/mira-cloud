import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { defineDocFamily, defineTask, type Harness, type TaskId } from "@earendil-works/pi-durable";
import { compile, str } from "@earendil-works/pi-schema";

import type { Progress } from "./briefing.ts";

type Outcome = "delivered" | "missing" | "cancelled";
type Delivery = {
  progress?: Progress;
  task: TaskId<Outcome> | null;
  dueAt: number;
  body: string | null;
  status: "scheduled" | "ready" | "cancelled" | Outcome;
  deliveredAt: number | null;
};

// One durable record for one accepted occurrence, scoped to this private SQLite session.
export const reports = defineDocFamily<Delivery, number>({
  kind: "omm.private-report",
  version: 1,
  scope: "session",
  family: true,
  initial: (dueAt) => ({ dueAt, task: null, body: null, status: "scheduled", deliveredAt: null }),
  checkpointWhen: () => true,
});

type Schedule = { occurrence: string; dueAt: number };

export const deliverReport = defineTask<Schedule, { phase: "deliver" }, Outcome>({
  name: "omm.deliver-report",
  version: 1,
  initial: () => ({ phase: "deliver" }),
  phases: {
    deliver: ({ input }, runtime, ctx) =>
      runtime.commit(async (tx) => {
        const at = runtime.now();
        if (at < input.dueAt) {
          return { status: "sleeping", until: input.dueAt, checkpoint: { phase: "deliver" } };
        }
        const report = await tx.doc(reports, input.occurrence, input.dueAt);
        const result = report.body === null ? "missing" : "delivered";
        // Inbox visibility and the terminal receipt must survive a crash together.
        report.status = result;
        if (result === "delivered") report.deliveredAt = at;
        return { status: "terminal", outcome: { status: "completed", result } };
      }, ctx),
  },
  abort: ({ input }, runtime, ctx) =>
    runtime.commit(async (tx) => {
      const report = await tx.doc(reports, input.occurrence, input.dueAt);
      report.status = "cancelled";
      return { status: "terminal", outcome: { status: "aborted" } };
    }, ctx),
});

// Reject malformed IDs before the document store normalizes them to the same key.
export function key(id: string) {
  if (!id || id.length > 256 || !id.isWellFormed() || id.includes("\0")) {
    throw new Error("Invalid occurrence");
  }
  return id;
}

export const validBody = compile(str({ minLength: 1, maxLength: 65536, pattern: "\\S" })).check;

export async function privateReports(harness: Harness, now: () => number) {
  const root = await harness.root(context);
  const lookup = (occurrence: string) => harness.snapshot(reports, key(occurrence), context);

  return {
    async schedule({ occurrence, dueAt }: Schedule) {
      if (!Number.isSafeInteger(dueAt)) throw new Error("Invalid delivery time");
      const id = await root.commit(async (tx) => {
        const report = await tx.doc(reports, key(occurrence), dueAt);
        if (report.dueAt !== dueAt) throw new Error("Conflicting delivery time");
        if (report.task !== null) return report.task;
        if (dueAt <= now()) throw new Error("Delivery time must be in the future");
        const task = await tx.createTask(
          deliverReport,
          { occurrence, dueAt },
          {
            ownership: { kind: "conversation" },
            background: true,
          },
        );
        report.task = task;
        return task;
      }, context);
      harness.resume();
      return id;
    },

    async prepare(occurrence: string, body: string) {
      if (!validBody(body) || !body.isWellFormed()) throw new Error("Invalid report body");
      await root.commit(async (tx) => {
        const report = await tx.doc(reports, key(occurrence), 0);
        if (report.task === null) throw new Error("Unknown delivery");
        if (report.status === "cancelled") throw new Error("Delivery cancelled");
        if (report.body === body) return;
        if (report.body !== null) throw new Error("Conflicting report body");
        if (now() >= report.dueAt || report.status !== "scheduled")
          throw new Error("Delivery closed");
        report.body = body;
        report.status = "ready";
      }, context);
    },

    async cancel(occurrence: string) {
      const report = await lookup(occurrence);
      if (report?.task == null) throw new Error("Unknown delivery");
      // A late cancellation must not win a race with an overdue wake on restart.
      if (now() < report.dueAt) await harness.abortTask(report.task, context);
      await harness.waitForTask(report.task, context);
      return (await lookup(occurrence))?.status;
    },

    read: (occurrence: string) => readReport(harness, occurrence),
  };
}

export async function readReport(harness: Harness, occurrence: string) {
  const report = await harness.snapshot(reports, key(occurrence), context);
  if (!report) return undefined;
  const { status, dueAt, deliveredAt } = report;
  const p = report.progress;
  return {
    status,
    dueAt,
    deliveredAt,
    ...(p
      ? {
          ...(p.accepted ? { accepted: p.accepted, actions: p.actions ?? [] } : {}),
          checks: p.checks,
          ...(p.findings && status !== "cancelled" ? { findings: p.findings } : {}),
          ...(p.synthesis && status !== "cancelled" ? { synthesis: p.synthesis } : {}),
          paused: p.paused,
          reason: p.reason,
          preparedAt: p.preparedAt,
        }
      : {}),
    body: status === "delivered" ? report.body : null,
  };
}
