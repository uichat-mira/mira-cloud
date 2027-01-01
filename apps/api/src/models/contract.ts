import { randomUUID } from "node:crypto";
import { z } from "zod";

export class InvalidSettings extends Error {}
export class ModelUnavailable extends Error {}

export const revision = z.int().min(0).max(2147483646);
const role = z.enum(["default", "light", "deep"]);
export type Role = z.infer<typeof role>;
export type Scene = "chat" | "plan" | "brief";
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/);
const price = z
  .number()
  .min(0)
  .max(1000)
  .refine((n) => n === Math.round(n * 1000) / 1000);
const entry = z
  .strictObject({
    id,
    context: z.int().min(2048).max(32768),
    output: z.int().min(64).max(2048),
    inputPrice: price,
    outputPrice: price,
  })
  .refine((m) => m.output <= m.context / 2);
export type Entry = z.infer<typeof entry>;
const models = z
  .array(entry)
  .max(32)
  .refine((list) => new Set(list.map((m) => m.id)).size === list.length);
const secret = z.string().regex(/^[!-~]{8,512}$/);
const provider = z.strictObject({
  id: z.uuid(),
  name: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[^\p{Cc}\p{Cf}\p{Cs}<>]+$/u),
  baseUrl: z.string().min(1).max(256),
  models,
  apiKey: secret,
});
const savedProvider = provider.extend({ connectionId: z.uuid() });
export type Provider = z.infer<typeof savedProvider>;
export const discovery = z.strictObject({ revision, providerId: z.uuid() });
export const probe = discovery.extend({ modelId: id, requestId: z.uuid() });
const binding = z.strictObject({ providerId: z.uuid(), modelId: id }).nullable();
const options = {
  roles: z.strictObject({ default: binding, light: binding, deep: binding }),
  routes: z.strictObject({ chat: role.default("default"), plan: role, brief: role }),
  tokenLimit: z.int().nonnegative(),
  moneyLimit: z.int().min(0).max(1_000_000_000),
  // A saved 07 profile grants no permission to send conversations.
  allowChat: z.boolean().default(false),
  allowPlanning: z.boolean(),
  allowBriefing: z.boolean(),
};
export const stored = z.strictObject({ ...options, providers: z.array(savedProvider).max(8) });
export const submission = z.strictObject({
  ...options,
  revision,
  providers: z.array(provider.partial({ apiKey: true })).max(8),
});
export type Submission = z.infer<typeof submission>;
export type Settings = z.infer<typeof stored> & { revision: number };

export function initial(tokenLimit: number): Settings {
  return {
    revision: 0,
    providers: [],
    roles: { default: null, light: null, deep: null },
    routes: { chat: "default", plan: "default", brief: "default" },
    tokenLimit,
    moneyLimit: 0,
    allowChat: false,
    allowPlanning: false,
    allowBriefing: false,
  };
}

export function target(settings: Settings, providerId: string, modelId: string) {
  const provider = settings.providers.find((p) => p.id === providerId);
  const model = provider?.models.find((m) => m.id === modelId);
  if (!provider || !model) throw new InvalidSettings();
  return { provider, model };
}

export function selected(settings: Settings, scene: Scene) {
  const enabled = {
    chat: settings.allowChat,
    plan: settings.allowPlanning,
    brief: settings.allowBriefing,
  };
  if (!enabled[scene]) return;
  const slot = settings.routes[scene];
  const bound = settings.roles[slot];
  if (!bound) throw new InvalidSettings();
  return { ...target(settings, bound.providerId, bound.modelId), role: slot };
}

export function updateSettings(
  previous: Settings,
  input: Submission,
  endpoints: readonly string[],
  hostLimit: number,
): Settings {
  const { revision: base, providers: edits, ...options } = input;
  if (
    new Set(edits.map((p) => p.name)).size !== edits.length ||
    options.tokenLimit > hostLimit ||
    new Set(edits.map((p) => p.id)).size !== edits.length
  )
    throw new InvalidSettings();
  const priorWriter = selected(previous, "brief");
  const nextWriter = options.allowBriefing && options.roles[options.routes.brief];
  const providers = edits.map((edit) => {
    if (!endpoints.includes(edit.baseUrl)) throw new InvalidSettings();
    const existing = previous.providers.find((p) => p.id === edit.id);
    // Even a path change can select a different service or tenant.
    const apiKey =
      edit.apiKey ?? (existing?.baseUrl === edit.baseUrl ? existing.apiKey : undefined);
    if (
      !apiKey ||
      (edit.baseUrl.startsWith("https:") &&
        edit.models.some((m) => !m.inputPrice || !m.outputPrice))
    )
      throw new InvalidSettings();
    // A replacement key may belong to a different upstream account. Revoking
    // writing or changing its destination must invalidate old tasks permanently.
    const revoked =
      priorWriter?.provider.id === edit.id &&
      (!nextWriter ||
        nextWriter.providerId !== edit.id ||
        nextWriter.modelId !== priorWriter.model.id);
    const connectionId =
      existing && !edit.apiKey && !revoked ? existing.connectionId : randomUUID();
    return { ...edit, apiKey, connectionId };
  });
  const publicFields = JSON.stringify(
    providers.map(({ id, name, models, baseUrl }) => ({ id, name, models, baseUrl })),
  );
  if (providers.some((p) => publicFields.includes(p.apiKey))) throw new InvalidSettings();
  const next = { ...options, providers, revision: base + 1 };
  for (const b of Object.values(next.roles)) if (b) target(next, b.providerId, b.modelId);
  selected(next, "chat");
  selected(next, "plan");
  selected(next, "brief");
  return next;
}

export function publicSettings(settings: Settings) {
  const { providers, ...rest } = settings;
  return {
    ...rest,
    providers: providers.map(({ id, name, baseUrl, models }) => ({
      id,
      name,
      baseUrl,
      models,
      hasApiKey: true,
    })),
  };
}
