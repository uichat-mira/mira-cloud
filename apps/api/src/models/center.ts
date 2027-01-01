import { discoverModels, type LanguageModel } from "@mira-cloud/omm-runtime";
import { z } from "zod";
import { modelBudget } from "../host/model-budget.js";
import { inferenceSlots } from "./slots.js";
import { Changed } from "../identity/platform.js";
import type { Store } from "../identity/store.js";
import {
  type Provider,
  type Settings,
  type Submission,
  type discovery,
  type probe,
  InvalidSettings,
  ModelUnavailable,
  publicSettings,
  selected,
  target,
} from "./contract.js";
import { destination, meteredModel } from "./dispatch.js";
import { directModel } from "./endpoint.js";
import { settingsRepository } from "./repository.js";

type Actor = {
  owner: string;
  slot: string;
  binding: string;
  valid: (completed?: boolean) => Promise<void>;
};
const probeSchema = {
  type: "object",
  properties: { ok: { type: "boolean" } },
  required: ["ok"],
  additionalProperties: false,
};
const ok = z.strictObject({ ok: z.literal(true) });

export function modelCenter(
  db: Store,
  now: () => number,
  endpoints: readonly string[],
  hostTokenLimit = 1_000_000,
) {
  const repository = settingsRepository(db, endpoints, hostTokenLimit, now);
  const meter = modelBudget(db, now, hostTokenLimit);
  const exclusive = inferenceSlots();

  async function describe(owner: string) {
    const s = await repository.load(owner);
    const chat = selected(s, "chat");
    const plan = selected(s, "plan");
    const brief = selected(s, "brief");
    return {
      modelCenter: true,
      modelRevision: s.revision,
      metered: true,
      ...(chat && endpoints.includes(chat.provider.baseUrl)
        ? { chatModel: chat.model.id, chatProvider: chat.provider.name }
        : {}),
      ...(plan && endpoints.includes(plan.provider.baseUrl)
        ? { planner: plan.model.id, planProvider: plan.provider.name }
        : {}),
      ...(brief && endpoints.includes(brief.provider.baseUrl)
        ? { briefModel: brief.model.id, briefProvider: brief.provider.name }
        : {}),
    };
  }
  async function summary(owner: string, settings?: Settings) {
    return meter.summary(owner, settings ?? (await repository.load(owner)));
  }
  async function view(actor: Actor, save?: Submission) {
    const { owner } = actor;
    const settings = save ? await repository.save(actor, save) : await repository.load(owner);
    const usage = await summary(owner, settings);
    await actor.valid();
    return { ...publicSettings(settings), endpoints, hostTokenLimit, usage };
  }

  // Re-check on the actual network boundary, after DNS resolution. No next
  // provider in a failover chain has permission to receive this request.
  function transport(owner: string, s: Settings, p: Provider, valid?: () => Promise<void>) {
    return directModel(p.baseUrl, p.apiKey, endpoints, async () => {
      await valid?.();
      await repository.load(owner, s.revision);
    });
  }
  async function discover(actor: Actor, input: z.infer<typeof discovery>, signal: AbortSignal) {
    const { owner, valid } = actor;
    const s = await repository.load(owner, input.revision);
    const p = s.providers.find((t) => t.id === input.providerId);
    if (!p) throw new InvalidSettings();
    return exclusive(owner, async () => {
      const models = await discoverModels({
        baseUrl: p.baseUrl,
        apiKey: p.apiKey,
        send: transport(owner, s, p, valid),
        signal,
      });
      await valid(true);
      await repository.load(owner, s.revision);
      return { models };
    });
  }

  async function test(actor: Actor, input: z.infer<typeof probe>, signal: AbortSignal) {
    const { owner, valid } = actor;
    const s = await repository.load(owner, input.revision);
    const choice = target(s, input.providerId, input.modelId);
    return exclusive(owner, async () => {
      const model = meteredModel(
        meter,
        owner,
        "probe-" + input.requestId,
        "probe",
        s,
        { ...choice, role: "probe" },
        transport(owner, s, choice.provider, valid),
      );
      const result = await model.generate({
        system: "Respond only with the JSON object requested.",
        input: 'Return {"ok":true}.',
        schema: probeSchema,
        signal,
        preview: () => {},
      });
      if (!ok.safeParse(JSON.parse(result.text)).success) throw new ModelUnavailable();
      const usage = await summary(owner, s);
      await valid(true);
      await repository.load(owner, s.revision);
      return { ok: true, input: result.inputTokens, output: result.outputTokens, usage };
    });
  }

  async function bindBrief(owner: string, revision?: number) {
    if (revision === undefined) throw new Changed();
    const s = await repository.load(owner, revision);
    const choice = selected(s, "brief");
    if (!choice || !endpoints.includes(choice.provider.baseUrl)) throw new Changed();
    return destination(choice);
  }
  async function resolve(
    owner: string,
    occurrence: string,
    purpose:
      | { scene: "plan" | "chat"; revision: number | undefined; valid: () => Promise<void> }
      | { scene: "brief"; binding: string | undefined },
  ): Promise<{ model: LanguageModel; context: number; binding: string }> {
    if (purpose.scene !== "brief" && purpose.revision === undefined) throw new Changed();
    const s = await repository.load(
      owner,
      purpose.scene === "brief" ? undefined : purpose.revision,
    );
    const choice = selected(s, purpose.scene);
    if (!choice || (purpose.scene === "brief" && destination(choice) !== purpose.binding))
      throw new Changed();
    const send = transport(
      owner,
      s,
      choice.provider,
      purpose.scene === "brief" ? undefined : purpose.valid,
    );
    const model = meteredModel(meter, owner, occurrence, purpose.scene, s, choice, send);
    return { model, context: choice.model.context, binding: destination(choice) };
  }
  return {
    ready: repository.ready,
    async checkRevision(owner: string, revision: number) {
      await repository.load(owner, revision);
    },
    view,
    describe,
    summary,
    bindBrief,
    resolve,
    discover,
    test,
    exclusive,
  };
}

export type ModelCenter = ReturnType<typeof modelCenter>;
