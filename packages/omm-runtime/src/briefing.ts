import {
  windows,
  mergeEvidence,
  receipt,
  type Selection,
  type Batch,
  type Finding,
  type Collect,
  type ReadResult,
} from "./collection.ts";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { defineTask, type Harness } from "@earendil-works/pi-durable";
import { key, reports, validBody } from "./delivery.ts";
import { compose, type Synthesis, type Synthesize } from "./synthesis.ts";

export type Source = {
  appId: string;
  serviceId: string;
  resource: string;
  endpoint?: string;
  revision: number;
  compatibilityRevision: string;
};
export type Plan = {
  occurrence: string;
  dueAt: number;
  grantId: string;
  source: Source | null;
  selection?: Selection;
  work?: {
    version: number;
    intent: string;
    intervalHours?: 1 | 2;
    focus?: string;
    deliverable?: "brief";
    modelBinding?: string;
  };
  // A deposited private receipt can be delivered without any generator.
  content:
    | { kind: "receipt"; body: string }
    | { kind: "overnight" }
    | { kind: "collection"; short: boolean };
};
export type Progress = {
  fingerprint: string;
  accepted?: { version: number; at: number };
  actions?: { at: number; action: "pause" | "resume" | "end" }[];
  checks: Batch[];
  findings?: Finding[];
  synthesis?: Synthesis;
  paused: boolean;
  preparedAt: number | null;
  reason: "revoked" | "ended" | null;
};
export type Permit = (plan: Plan) => Promise<"allow" | "revoked" | "retry">;
export class Conflict extends Error {}
type State = { phase: "step"; compose?: true };
const hour = 3600000,
  draftLead = 300000;
const terminal = (result: "cancelled" | "delivered" | "missing") =>
  ({ status: "terminal", outcome: { status: "completed", result } }) as const;
const sleep = (until: number) =>
  ({ status: "sleeping", until, checkpoint: { phase: "step" } }) as const;

// One durable task per occurrence. Checkpoints, draft and receipt share one
// transaction line. There is no independently scheduled PostgreSQL job.
export function briefingTask(permit: Permit, collect?: Collect, synthesize?: Synthesize) {
  return defineTask<Plan, State, "delivered" | "missing" | "cancelled">({
    name: "omm.briefing",
    version: 1,
    initial: () => ({ phase: "step" }),
    phases: {
      step: async ({ input, state: { checkpoint } }, runtime, ctx) => {
        const { occurrence, dueAt, content } = input;
        const brief = input.work?.deliverable === "brief";
        const schedule =
          content.kind === "collection"
            ? windows(dueAt, content.short, input.work?.intervalHours ?? 1, brief)
            : null;
        let decision = await permit(input);
        let draft: Awaited<ReturnType<Synthesize>> | undefined;
        let observed: { target: number; data: ReadResult } | undefined;
        if (schedule && decision === "allow") {
          const snapshot = await runtime.snapshot(reports, occurrence, ctx);
          const state = snapshot?.progress;
          if (!state || !input.selection || !input.source || !collect) decision = "revoked";
          else if (
            checkpoint.compose &&
            snapshot.status === "ready" &&
            brief &&
            runtime.now() < dueAt
          ) {
            // Only committed observations go to the model. A crash can replay
            // this phase, so the host reserves usage once per occurrence.
            if (synthesize && !state.paused && state.findings?.length) {
              draft = await synthesize(input, state.findings, state.checks);
              decision = await permit(input);
            } else draft = { synthesis: { status: state.paused ? "paused" : "unavailable" } };
          } else if (snapshot.status === "scheduled" && !state.paused) {
            const { times, tolerance } = schedule;
            const at = runtime.now();
            const target = times
              .slice(state.checks.length)
              .find((t) => t <= at && at - t < tolerance);
            // Read-only IO happens outside Pi's commit. A lost read can repeat,
            // but evidence and its slot are committed atomically and only once.
            if (target !== undefined) {
              const data = await collect(input);
              if (data === "revoked") decision = "revoked";
              else {
                decision = await permit(input);
                observed = { target, data };
              }
            }
          }
        }
        return runtime.commit(async (tx) => {
          const at = runtime.now();
          const report = await tx.doc(reports, occurrence, dueAt);
          const p = report.progress;
          if (!p) throw new Error("Missing agreement");
          if (report.status === "cancelled") return terminal("cancelled");
          if (decision === "retry") {
            // Once generation has started, retry only the authorization check.
            return sleep(
              checkpoint.compose && at < dueAt ? Math.min(at + 30000, dueAt) : at + 30000,
            );
          }
          if (decision === "revoked") {
            report.status = "cancelled";
            p.reason = "revoked";
            return terminal("cancelled");
          }
          if (schedule && input.selection) {
            const { times, tolerance, prepare } = schedule;
            const items = p.findings ?? (p.findings = []);
            while (p.checks.length < times.length) {
              const target = times[p.checks.length]!;
              if (at < target) return sleep(target);
              if (p.paused || at - target >= tolerance) {
                p.checks.push({
                  at: target,
                  observedAt: null,
                  result: p.paused ? "paused" : "missed",
                });
                continue;
              }
              if (!observed || observed.target !== target) return sleep(at + 100);
              const data = observed.data;
              const batch: Batch = {
                at: target,
                observedAt: at,
                result: typeof data === "string" ? "failed" : "checked",
              };
              if (typeof data !== "string") mergeEvidence(items, batch, data, at);
              p.checks.push(batch);
            }
            if (at < prepare) return sleep(prepare);
            if (at < dueAt && (report.body === null || draft)) {
              const coverage = receipt(items, p.checks, input.selection);
              p.preparedAt = at;
              report.status = "ready";
              if (!brief) report.body = coverage;
              else {
                // Commit a truthful fallback and a new checkpoint together.
                // Never replace it with a late or unverified model response.
                const status = p.paused
                  ? "paused"
                  : !items.length
                    ? "empty"
                    : !synthesize
                      ? "unavailable"
                      : "uncertain";
                const result = compose(draft ?? { synthesis: { status } }, items.length, coverage);
                report.body = result.body;
                p.synthesis = result.synthesis;
                if (!draft && status === "uncertain")
                  return { status: "running", checkpoint: { phase: "step", compose: true } };
              }
            }
          }
          if (content.kind === "overnight") {
            // The isolated executor records real observation times. Never backfill
            // observations during a restart, and never generate after the cutoff.
            const interval = input.work?.intervalHours ?? 1;
            const total = 10 / interval + 1;
            while (p.checks.length < total) {
              const target = dueAt - (11 - interval * p.checks.length) * hour;
              if (at < target) return sleep(target);
              const result = p.paused ? "paused" : at - target >= draftLead ? "missed" : "checked";
              p.checks.push({ at: target, observedAt: result === "checked" ? at : null, result });
            }
            if (at < dueAt - draftLead) return sleep(dueAt - draftLead);
            if (at < dueAt && report.body === null) {
              const count = p.checks.filter((c) => c.result === "checked").length;
              const paused = p.checks.filter((c) => c.result === "paused").length;
              report.body = input.work
                ? input.work.intent +
                  "\n\n" +
                  `昨夜计划 ${total} 次，按时检查 ${count} 次，暂停跳过 ${paused} 次，错过 ${total - count - paused} 次。仅核对执行时间，未读取外部资料。`
                : `隔离演练 · 已按时检查 ${count}/11 次，跳过或错过 ${11 - count} 次。未采集外部数据。`;
              p.preparedAt = at;
              report.status = "ready";
            }
          }
          if (at < dueAt) return sleep(dueAt);
          if (report.body === null) {
            report.status = "missing";
            return terminal("missing");
          }
          report.status = "delivered";
          report.deliveredAt = at;
          return terminal("delivered");
        }, ctx);
      },
    },
    abort: ({ input }, runtime, ctx) =>
      runtime.commit(async (tx) => {
        const report = await tx.doc(reports, input.occurrence, input.dueAt);
        if (report.status === "scheduled" || report.status === "ready") report.status = "cancelled";
        return { status: "terminal", outcome: { status: "aborted" } };
      }, ctx),
  });
}

export async function agreements(
  harness: Harness,
  task: ReturnType<typeof briefingTask>,
  now: () => number,
) {
  const root = await harness.root(context);
  return {
    async submit(plan: Plan, fingerprint: string) {
      const { occurrence, dueAt, content } = plan;
      if (
        !Number.isSafeInteger(dueAt) ||
        (content.kind === "receipt" && (!validBody(content.body) || !content.body.isWellFormed()))
      )
        throw new Conflict();
      return root.commit(async (tx) => {
        const report = await tx.doc(reports, key(occurrence), dueAt);
        if (report.task !== null) {
          if (report.progress?.fingerprint !== fingerprint || report.dueAt !== dueAt)
            throw new Conflict();
          return report.task;
        }
        const at = now();
        if (dueAt <= at) throw new Conflict();
        report.progress = {
          fingerprint,
          ...(plan.work ? { accepted: { version: plan.work.version, at }, actions: [] } : {}),
          checks: [],
          ...(content.kind === "collection" ? { findings: [] } : {}),
          paused: false,
          preparedAt: null,
          reason: null,
        };
        if (content.kind === "receipt") {
          report.body = content.body;
          report.progress.preparedAt = at;
          report.status = "ready";
        }
        const id = await tx.createTask(task, plan, {
          ownership: { kind: "conversation" },
          background: true,
        });
        report.task = id;
        return id;
      }, context);
    },
    async control(occurrence: string, action: "pause" | "resume" | "end") {
      const id = await root.commit(async (tx) => {
        const r = await tx.doc(reports, key(occurrence), 0);
        if (!r.progress || r.task === null) throw new Conflict();
        if (action === "end" && r.status === "cancelled") return r.task;
        if (now() >= r.dueAt || r.status === "cancelled") throw new Conflict();
        if (
          action !== "end" &&
          (r.status === "ready" || r.progress.paused === (action === "pause"))
        )
          return r.task;
        r.progress.actions?.push({ at: now(), action });
        if (action === "end") {
          r.status = "cancelled";
          r.progress.reason = "ended";
        } else r.progress.paused = action === "pause";
        return r.task;
      }, context);
      if (action === "end") await harness.abortTask(id, context);
      return id;
    },
  };
}
