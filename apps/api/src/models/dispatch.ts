import { compatibleModel, type LanguageModel, type ModelRequest } from "@mira-cloud/omm-runtime";
import { type modelBudget } from "../host/model-budget.js";
import { Limit } from "../host/usage.js";
import { digest } from "../identity/platform.js";
import type { Entry, Provider, Settings, Scene, Role } from "./contract.js";

export type Choice = { provider: Provider; model: Entry; role: Role | "probe" };
export type Meter = ReturnType<typeof modelBudget>;

// Only an opaque destination fingerprint can travel with an accepted Pi task.
// Adjusting a price or token ceiling does not redirect the user's evidence.
export const destination = ({ provider, model }: Choice) =>
  digest(JSON.stringify([provider.id, provider.connectionId, provider.baseUrl, model.id]));

// A remote gateway may bill additional prompt tokens invisible to this host.
// Reserve the configured window there. Isolated inference can use smaller tiers.
export function limits(
  entry: Entry,
  scene: Scene | "probe",
  request: Pick<ModelRequest, "system" | "input">,
  baseUrl: string,
) {
  const bytes = Buffer.byteLength(request.system) + Buffer.byteLength(request.input);
  const input = bytes + 256;
  const output = Math.min(
    entry.output,
    scene === "probe" ? 32 : scene === "plan" ? 640 : 1024,
    entry.context - input,
  );
  if (output < (scene === "probe" ? 32 : 64)) throw new Limit();
  const context = Math.min(
    entry.context,
    Math.max(2048, 2 ** Math.ceil(Math.log2(input + output))),
  );
  return { context: baseUrl.startsWith("https:") ? entry.context : context, output };
}

export function meteredModel(
  meter: Meter,
  owner: string,
  occurrence: string,
  scene: Scene | "probe",
  settings: Settings,
  choice: Choice,
  send: typeof fetch,
): LanguageModel {
  const { provider, model, role } = choice;
  const { inputPrice, outputPrice } = model;
  const { revision, moneyLimit, tokenLimit } = settings;
  return {
    name: model.id,
    async generate(request) {
      const { context, output } = limits(model, scene, request, provider.baseUrl);
      const binding = compatibleModel({
        name: model.id,
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        context,
        output,
        send,
      });
      return meter
        .wrap(owner, occurrence, scene, binding, {
          revision,
          tokenLimit,
          moneyLimit,
          context,
          output,
          inputPrice,
          outputPrice,
          providerId: provider.id,
          role,
        })
        .generate(request);
    },
  };
}
