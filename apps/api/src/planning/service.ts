import { randomUUID } from "node:crypto";
import { localModel, type LanguageModel, type Synthesize } from "@mira-cloud/omm-runtime";
import type { Store } from "../identity/store.js";
import type { ModelCenter } from "../models/center.js";
import { inferenceSlots } from "../models/slots.js";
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
  model: LanguageModel | ModelCenter,
  now: () => number,
  monthlyTokens?: number,
) {
  const meter = modelBudget(db, now, monthlyTokens);
  const exclusive = "exclusive" in model ? model.exclusive : inferenceSlots();
  return {
    name: "name" in model ? model.name : undefined,
    summary: (owner: string) => ("resolve" in model ? model.summary(owner) : meter.summary(owner)),
    synthesize(owner: string): Synthesize {
      return async (plan, items, checks) => {
        const binding = plan.work?.modelBinding;
        if (!("resolve" in model) && binding) return { synthesis: { status: "unavailable" } };
        try {
          return await exclusive(owner, async () => {
            const writer =
              "resolve" in model
                ? await model.resolve(owner, plan.occurrence, { scene: "brief", binding })
                : { model: meter.wrap(owner, plan.occurrence, "brief", model), context: undefined };
            return brief(writer.model, now, writer.context)(plan, items, checks);
          });
        } catch {
          // Pi committed the source list before this optional enrichment.
          return { synthesis: { status: "unavailable" } };
        }
      };
    },
    async generate(
      input: PlanInput,
      access: Access,
      cancel: AbortSignal,
      preview: (text: string) => void,
    ) {
      const signal = AbortSignal.any([cancel, AbortSignal.timeout(35000)]);
      const occurrence = "plan-" + randomUUID();
      return exclusive(access.owner, async () => {
        await access.valid();
        signal.throwIfAborted();
        const charged =
          "resolve" in model
            ? (
                await model.resolve(access.owner, occurrence, {
                  scene: "plan",
                  revision: input.modelRevision,
                  valid: access.valid,
                })
              ).model
            : meter.wrap(access.owner, occurrence, "plan", model);
        const result = await propose(charged, input, access.excerpt, now(), signal, preview);
        signal.throwIfAborted();
        await access.valid(true);
        return result;
      });
    },
  };
}
