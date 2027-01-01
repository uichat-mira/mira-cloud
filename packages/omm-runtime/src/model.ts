import type { Model } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";

export const modelLimits = Object.freeze({ context: 4096, output: 384, characters: 4096 });

export function validateModelText(text: string) {
  if (!text || text.length > modelLimits.characters) throw new Error("Invalid model text");
  return text;
}

export type ModelRequest = {
  system: string;
  input: string;
  schema: object;
  signal: AbortSignal;
  preview: (text: string) => void;
};
export type LanguageModel = {
  name: string;
  generate: (
    request: ModelRequest,
  ) => Promise<{ text: string; inputTokens: number; outputTokens: number }>;
};

// This binding is deliberately text-only. No ambient provider credentials, tools,
// remote redirects or agent loop are available to the isolated planner and briefing writer.
export function localModel(
  baseUrl: string,
  name: string,
  send: typeof fetch = fetch,
): LanguageModel {
  const url = new URL(baseUrl);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.pathname !== "/v1" ||
    url.href !== baseUrl ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^[\w./-]{1,96}$/.test(name)
  )
    throw new Error("Expected a loopback model endpoint and model ID");
  const model: Model<"openai-completions"> = {
    id: name,
    name,
    provider: "omm-local",
    api: "openai-completions",
    baseUrl,
    input: ["text"],
    contextWindow: modelLimits.context,
    maxTokens: modelLimits.output,
    reasoning: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      maxTokensField: "max_tokens",
      supportsUsageInStreaming: true,
    },
  };
  return {
    name,
    async generate({ system, input, schema, signal, preview }) {
      signal.throwIfAborted();
      const { stream } = await import("@earendil-works/pi-ai/api/openai-completions");
      const events = stream(
        model,
        normalizeContext({
          systemPrompt: system,
          messages: [{ role: "user", content: input, timestamp: Date.now() }],
        }),
        {
          apiKey: "local-only",
          maxTokens: model.maxTokens,
          temperature: 0,
          signal,
          timeoutMs: 30000,
          maxRetries: 0,
          cacheRetention: "none",
          fetch: (request, init) => {
            const target = request instanceof Request ? request.url : request.toString();
            if (target !== baseUrl + "/chat/completions") throw new Error("Unexpected model route");
            return send(request, { ...init, redirect: "error" });
          },
          onPayload: (payload) => {
            if (!payload || typeof payload !== "object") throw new Error("Invalid model payload");
            return {
              ...payload,
              response_format: {
                type: "json_schema",
                json_schema: { name: "arrangement", strict: true, schema },
              },
            };
          },
        },
      );
      let text = "";
      for await (const event of events) {
        signal.throwIfAborted();
        if (event.type === "text_delta") {
          text += event.delta;
          if (text.length > modelLimits.characters) throw new Error("Model result exceeds bound");
          preview(text);
        }
      }
      const result = await events.result();
      signal.throwIfAborted();
      if (result.stopReason !== "stop" || result.content.some((p) => p.type !== "text"))
        throw new Error("Incomplete model response");
      return {
        text: validateModelText(text),
        inputTokens: result.usage.input + result.usage.cacheRead + result.usage.cacheWrite,
        outputTokens: result.usage.output,
      };
    },
  };
}
