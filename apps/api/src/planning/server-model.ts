import { request } from "node:http";
import { Readable } from "node:stream";
import { modelLimits, validateModelText, type LanguageModel } from "@mira-cloud/omm-runtime";
import { z } from "zod";
import { readSecret } from "../identity/private.js";

const endpoint = "http://127.0.0.1:8080/v1/chat/completions";
const keyFile = "/run/secrets/omm_model_key";
const maximumBytes = 64 * 1024;

export const readModelKey = (path: string) => readSecret(path, 129);

type Post = (
  url: string,
  options: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
    redirect: "error";
  },
) => Promise<Response>;

// A one-shot socket avoids ambient proxy dispatchers, provider credentials,
// provider debug logs and automatic retries. Node http does not follow redirects.
const direct: Post = (url, { method, headers, body, signal }) =>
  new Promise((resolve, reject) => {
    const call = request(url, { method, headers, signal, agent: false }, (response) => {
      if (response.statusCode !== 200) {
        response.destroy();
        reject(new Error("Unexpected model status"));
        return;
      }
      resolve(
        new Response(Readable.toWeb(response), {
          headers: { "content-type": response.headers["content-type"] ?? "" },
        }),
      );
    });
    call.on("error", reject);
    call.end(body);
  });

const completion = z.object({
  model: z.string(),
  choices: z.tuple([
    z.object({
      finish_reason: z.literal("stop"),
      message: z.object({
        role: z.literal("assistant"),
        content: z.string(),
        tool_calls: z.null().optional(),
        function_call: z.null().optional(),
        refusal: z.null().optional(),
        reasoning_content: z.literal("").nullish(),
        reasoning: z.literal("").nullish(),
      }),
    }),
  ]),
  usage: z.object({
    prompt_tokens: z.int32().positive(),
    completion_tokens: z.int32().positive(),
    total_tokens: z.int().positive(),
  }),
});

async function parse(response: Response) {
  if (
    response.status !== 200 ||
    response.redirected ||
    !response.body ||
    !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "")
  ) {
    await response.body?.cancel();
    throw new Error("Invalid model response");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maximumBytes) throw new Error("Model response exceeds bound");
    chunks.push(chunk);
  }
  return completion.parse(
    JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(Buffer.concat(chunks))),
  );
}

export async function serverModel(
  env: NodeJS.ProcessEnv,
  { readKey = readModelKey, send = direct }: { readKey?: typeof readModelKey; send?: Post } = {},
): Promise<LanguageModel | undefined> {
  const keys = Object.keys(env).filter((k) => k.startsWith("OMM_SERVER_MODEL"));
  if (!keys.length) return;
  const name = env["OMM_SERVER_MODEL"];
  if (
    env["NODE_ENV"] !== "production" ||
    env["OMM_HOST"] !== "private" ||
    env["OMM_IDENTITY"] !== "on" ||
    env["OMM_PLAN_URL"] !== undefined ||
    env["OMM_PLAN_MODEL"] !== undefined ||
    keys.length !== 2 ||
    env["OMM_SERVER_MODEL_KEY_FILE"] !== keyFile ||
    !name ||
    name.length > 96 ||
    !/^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/.test(name)
  )
    throw new Error("Invalid private model configuration");

  let key: string;
  try {
    key = (await readKey(keyFile)).replace(/\n$/, "");
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(key) || name.includes(key))
      throw new Error("Invalid model key");
  } catch {
    throw new Error("Private model key unavailable");
  }

  return {
    name,
    async generate({ system, input, schema, signal, preview }) {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
      deadline.throwIfAborted();
      try {
        const response = await send(endpoint, {
          method: "POST",
          redirect: "error",
          signal: deadline,
          headers: { "content-type": "application/json", authorization: "Bearer " + key },
          body: JSON.stringify({
            model: name,
            stream: false,
            cache_prompt: false,
            temperature: 0,
            max_tokens: modelLimits.output,
            messages: [
              { role: "system", content: system },
              { role: "user", content: input },
            ],
            response_format: {
              type: "json_schema",
              json_schema: { name: "arrangement", strict: true, schema },
            },
          }),
        });
        const result = await parse(response);
        deadline.throwIfAborted();
        const text = validateModelText(result.choices[0].message.content);
        const {
          prompt_tokens: inputTokens,
          completion_tokens: outputTokens,
          total_tokens: total,
        } = result.usage;
        if (name !== result.model || inputTokens + outputTokens !== total || text.includes(key))
          throw new Error("Invalid private model result");
        if (total <= modelLimits.context && outputTokens <= modelLimits.output) preview(text);
        return { text, inputTokens, outputTokens };
      } catch {
        deadline.throwIfAborted();
        // Never attach raw provider responses, private prompt text or the key to errors.
        throw new Error("Private model request failed");
      }
    },
  };
}
