import { randomUUID } from "node:crypto";
import { localModel, type LanguageModel } from "@mira-cloud/omm-runtime";
import type { Store } from "../identity/store.js";
import { Busy } from "../host/queue.js";
import { usage } from "../host/usage.js";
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
export function planner(db: Store, model: LanguageModel, now: () => number) {
  const running = new Set<string>();
  const meter = usage(db, now);
  return {
    name: model.name,
    async generate(
      input: PlanInput,
      access: Access,
      cancel: AbortSignal,
      preview: (text: string) => void,
    ) {
      if (running.size >= 2 || running.has(access.owner)) throw new Busy();
      const signal = AbortSignal.any([cancel, AbortSignal.timeout(35000)]);
      const occurrence = "plan-" + randomUUID();
      running.add(access.owner);
      try {
        await access.valid();
        signal.throwIfAborted();
        const result = await propose(model, input, access.excerpt, now(), signal, preview);
        const { input: tokens, output } = result.usage;
        await meter.record({
          owner: access.owner,
          occurrence,
          operation: "local-plan/" + model.name + "/input/" + tokens + "/output/" + output,
        });
        signal.throwIfAborted();
        await access.valid(true);
        return result;
      } finally {
        running.delete(access.owner);
      }
    },
  };
}
