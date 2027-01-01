import { z } from "zod";
import { meteredUsage } from "../../account/use-account";

const count = z.int().nonnegative();
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/);
const entry = z.object({
  id,
  context: count,
  output: count,
  inputPrice: z.number().nonnegative(),
  outputPrice: z.number().nonnegative(),
});
const provider = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  baseUrl: z.string(),
  hasApiKey: z.boolean(),
  models: z.array(entry).max(32),
});
const roles = z.enum(["default", "light", "deep"]);
const binding = z.object({ providerId: z.uuid(), modelId: id });
export const settings = z.object({
  revision: count,
  endpoints: z.array(z.string()),
  hostTokenLimit: count,
  providers: z.array(provider).max(8),
  roles: z.record(roles, binding.nullable()),
  routes: z.object({ chat: roles.default("default"), plan: roles, brief: roles }),
  tokenLimit: count,
  moneyLimit: count,
  allowChat: z.boolean().default(false),
  allowPlanning: z.boolean(),
  allowBriefing: z.boolean(),
  usage: meteredUsage,
});
export const catalog = z.object({
  models: z.array(z.object({ id, context: count.optional(), output: count.optional() })),
});
export const probe = z.object({
  ok: z.literal(true),
  input: count,
  output: count,
  usage: meteredUsage,
});

export type Settings = z.infer<typeof settings>;
export type CatalogItem = z.infer<typeof catalog>["models"][number];
export type Provider = z.infer<typeof provider>;
export type Entry = z.infer<typeof entry>;
export type Role = z.infer<typeof roles>;
export type Binding = z.infer<typeof binding>;
export type Policy = Pick<
  Settings,
  "roles" | "routes" | "allowChat" | "allowPlanning" | "allowBriefing"
>;
export type Update = Partial<Policy & Pick<Settings, "tokenLimit" | "moneyLimit" | "providers">>;
export type NewKey = { providerId: string; apiKey: string };
export const roleNames = { default: "默认模型", light: "轻量模型", deep: "深度思考模型" };
export const roleIds = roles.options;
export function payload(current: Settings, update: Update, key?: NewKey) {
  const {
    revision,
    providers,
    roles,
    routes,
    tokenLimit,
    moneyLimit,
    allowChat,
    allowPlanning,
    allowBriefing,
  } = { ...current, ...update };
  return {
    revision,
    roles,
    routes,
    tokenLimit,
    moneyLimit,
    allowChat,
    allowPlanning,
    allowBriefing,
    providers: providers.map(({ id, name, baseUrl, models }) => ({
      id,
      name,
      baseUrl,
      models,
      ...(key?.providerId === id ? { apiKey: key.apiKey } : {}),
    })),
  };
}

export function bindingOf(policy: Policy, scene: keyof Policy["routes"]) {
  return policy.roles[policy.routes[scene]];
}

export function target(providers: Provider[], binding: Binding | null) {
  const source = providers.find((p) => p.id === binding?.providerId);
  return source && binding ? source.name + " · " + binding.modelId : "未分配";
}

// Removing a connection or a model must not retarget any task. Replacing
// its credentials also requires fresh approval for the affected scenes.
export function changeProvider(
  current: Settings,
  providerId: string,
  replacement: Provider | null,
  credentialsChanged = false,
) {
  const providers = current.providers.filter((p) => p.id !== providerId);
  if (replacement) {
    const index = current.providers.findIndex((p) => p.id === providerId);
    providers.splice(Math.max(0, index), 0, replacement);
  }
  return reconcileProviders(current, providers, credentialsChanged ? providerId : undefined);
}

export function reconcileProviders(current: Settings, providers: Provider[], changedId?: string) {
  const roles = { ...current.roles };
  for (const key of roleIds) {
    const chosen = roles[key];
    if (!chosen) continue;
    const source = providers.find((p) => p.id === chosen.providerId);
    if (!source?.models.some((m) => m.id === chosen.modelId)) roles[key] = null;
  }
  const canRetain = (scene: keyof Policy["routes"]) => {
    const binding = roles[current.routes[scene]];
    return !!binding && binding.providerId !== changedId;
  };
  return {
    providers,
    roles,
    allowChat: current.allowChat && canRetain("chat"),
    allowPlanning: current.allowPlanning && canRetain("plan"),
    allowBriefing: current.allowBriefing && canRetain("brief"),
  };
}
