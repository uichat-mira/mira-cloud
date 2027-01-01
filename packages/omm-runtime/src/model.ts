import type { Model } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import {
  checkConnection,
  modelId,
  modelResponse,
  type ModelConnection,
} from "./model-connection.ts";
import { streamReceipt } from "./model-stream.ts";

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
  const options = { baseUrl, name, apiKey: "local-only", send, ...modelLimits };
  checkConnection(options);
  if (!/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(baseUrl) || !/^[\w./-]{1,96}$/.test(name))
    throw new Error("Expected a loopback model endpoint and model ID");
  return bind(options, false);
}

type Binding = ModelConnection & { name: string; context: number; output: number };

export function compatibleModel(options: Binding): LanguageModel {
  checkConnection(options);
  const { name, context, output, apiKey } = options;
  if (
    !modelId.test(name) ||
    name.includes(apiKey) ||
    !Number.isInteger(context) ||
    context < 2048 ||
    context > 32768 ||
    !Number.isInteger(output) ||
    output < 32 ||
    output > 2048 ||
    output >= context
  )
    throw new Error("Invalid model binding");
  return bind({ ...options }, true);
}

function bind(options: Binding, managed: boolean): LanguageModel {
  const { baseUrl, name, context, output, apiKey } = options;
  const model: Model<"openai-completions"> = {
    id: name,
    name,
    provider: managed ? "omm-compatible" : "omm-local",
    api: "openai-completions",
    baseUrl,
    input: ["text"],
    contextWindow: context,
    maxTokens: output,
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
    async generate({ system, input, schema, signal: upstream, preview }) {
      const stopped = new AbortController();
      const signal = AbortSignal.any([upstream, stopped.signal, AbortSignal.timeout(30000)]);
      try {
        signal.throwIfAborted();
        if (managed && (system.includes(apiKey) || echoesSecret(input, apiKey)))
          throw new Error("Credential in model prompt");
        const { stream } = await import("@earendil-works/pi-ai/api/openai-completions");
        // OpenAI reads OPENAI_LOG even with an explicitly supplied transport.
        // Never let its diagnostics record prompts, responses or supplied headers.
        if (!["", "off", "warn", "error"].includes(process.env["OPENAI_LOG"]?.trim() ?? ""))
          throw new Error("Unsafe model logging");
        const receipt = streamReceipt(name, managed);
        const events = stream(
          model,
          normalizeContext({
            systemPrompt: system,
            messages: [{ role: "user", content: input, timestamp: Date.now() }],
          }),
          {
            // Only our final HTTP boundary receives the real credential.
            apiKey: "omm-transport",
            maxTokens: model.maxTokens,
            temperature: 0,
            signal,
            timeoutMs: 30000,
            maxRetries: 0,
            cacheRetention: "none",
            fetch: (request, init) => {
              const target = request instanceof Request ? request.url : request.toString();
              if (
                target !== baseUrl + "/chat/completions" ||
                init?.method !== "POST" ||
                typeof init.body !== "string"
              )
                throw new Error("Unexpected model route");
              return modelResponse(options, signal, init.body);
            },
            onProviderStreamEvent: receipt.observe,
            onPayload: (payload) => {
              if (!payload || typeof payload !== "object") throw new Error("Invalid model payload");
              return {
                ...payload,
                ...(baseUrl.startsWith("http://127.0.0.1:") ? { cache_prompt: false } : {}),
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
            if (!managed) preview(text);
          }
        }
        const result = await events.result();
        signal.throwIfAborted();
        if (result.stopReason !== "stop" || result.content.some((p) => p.type !== "text"))
          throw new Error("Incomplete model response");
        const inputTokens = result.usage.input + result.usage.cacheRead + result.usage.cacheWrite;
        const outputTokens = result.usage.output;
        receipt.verify(inputTokens, outputTokens);
        validateModelText(text);
        if (managed) {
          // A provider may echo credentials split across deltas. Never send a
          // preview until the whole managed response and its identity are checked.
          if (echoesSecret(text, apiKey)) throw new Error("Invalid model text");
          // The meter must settle known overages even when refusing publication.
          if (inputTokens + outputTokens <= context && outputTokens <= output) preview(text);
        }
        return { text, inputTokens, outputTokens };
      } catch {
        throw new Error("Model generation failed");
      } finally {
        stopped.abort();
      }
    },
  };
}

function echoesSecret(text: string, key: string) {
  if (text.includes(key)) return true;
  if (!text.includes("\\")) return false;
  let echoed = false;
  try {
    JSON.parse(text, (name, value: unknown) => {
      if (name.includes(key) || (typeof value === "string" && value.includes(key))) echoed = true;
      return value;
    });
  } catch (error) {
    // The caller validates incomplete JSON after accounting. No decoded value exists.
    if (!(error instanceof SyntaxError)) throw error;
  }
  return echoed;
}
