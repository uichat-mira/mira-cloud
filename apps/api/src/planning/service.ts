import { randomUUID } from "node:crypto";
import { localModel, type LanguageModel, type Synthesize } from "@mira-cloud/omm-runtime";
import type { Store } from "../identity/store.js";
import { Busy } from "../host/queue.js";
import { modelBudget } from "../host/model-budget.js";
import { brief } from "./brief.js";
import { propose, type PlanInput } from "./plan.js";

export function configuredModel(env: NodeJS.ProcessEnv) {
  if (!env["OMM_PLAN_URL"] && !env["OMM_PLAN_MODEL"]) return;
  if (env["OMM_HOST"] !== "isolated" || env["NODE_ENV"] === "production")
    throw new Error("Local planning requires an isolated host");
  return localModel(env["OMM_PLAN_URL"] ?? "", env["OMM_PLAN_MODEL"] ?? "");
}
type Access = {
  owner: string;
  excerpt: string | undefined;
  valid: (completed?: boolean) => Promise<void>;
};
export function planner(
  db: Store,
  model: LanguageModel,
  now: () => number,
  monthlyTokens?: number,
) {
  const running = new Set<string>();
  const meter = modelBudget(db, now, monthlyTokens);
  const busy = (owner: string) => running.size >= 2 || running.has(owner);
  return {
    name: model.name,
    summary: meter.summary,
    synthesize(owner: string): Synthesize {
      return async (plan, items, checks) => {
        if (busy(owner)) return { synthesis: { status: "unavailable" } };
        running.add(owner);
        try {
          const writer = brief(meter.wrap(owner, plan.occurrence, "brief", model), now);
          return await writer(plan, items, checks);
        } finally {
          running.delete(owner);
        }
      };
    },
    async generate(
      input: PlanInput,
      access: Access,
      cancel: AbortSignal,
      preview: (text: string) => void,
    ) {
      if (busy(access.owner)) throw new Busy();
      const signal = AbortSignal.any([cancel, AbortSignal.timeout(35000)]);
      const occurrence = "plan-" + randomUUID();
      running.add(access.owner);
      try {
        await access.valid();
        signal.throwIfAborted();
        const charged = meter.wrap(access.owner, occurrence, "plan", model);
        const result = await propose(charged, input, access.excerpt, now(), signal, preview);
        signal.throwIfAborted();
        await access.valid(true);
        return result;
      } finally {
        running.delete(access.owner);
      }
    },
  };
}
