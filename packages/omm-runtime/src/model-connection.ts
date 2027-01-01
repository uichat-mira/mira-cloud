import { arr, compile, obj, opt, str, unknown } from "@earendil-works/pi-schema";

export type ModelConnection = {
  baseUrl: string;
  apiKey: string;
  send: typeof fetch;
};

export type CatalogEntry = { id: string; context?: number; output?: number };

export const modelId = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/;

// The host controls the destination and pins DNS for the injected transport.
// The adapter owns request shape and never forwards the SDK's ambient headers.
export function checkConnection({ baseUrl, apiKey }: ModelConnection) {
  const url = URL.parse(baseUrl);
  if (
    !url ||
    url.href !== baseUrl ||
    url.username ||
    url.password ||
    url.origin + url.pathname !== baseUrl ||
    !/^(?:\/[A-Za-z0-9._~-]+)*\/v1$/.test(url.pathname) ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port)) ||
    !/^[!-~]+$/.test(apiKey) ||
    baseUrl.includes(apiKey)
  )
    throw new Error("Invalid model connection");
}

export async function modelResponse(
  { baseUrl, apiKey, send }: ModelConnection,
  signal: AbortSignal,
  body?: string,
): Promise<Response> {
  signal.throwIfAborted();
  const stream = body !== undefined;
  const accept = stream ? "text/event-stream" : "application/json";
  const response = await send(baseUrl + (stream ? "/chat/completions" : "/models"), {
    method: stream ? "POST" : "GET",
    ...(stream ? { body } : {}),
    signal,
    redirect: "error",
    headers: {
      accept,
      authorization: "Bearer " + apiKey,
      ...(stream ? { "content-type": "application/json" } : {}),
    },
  });
  if (
    response.status !== 200 ||
    response.redirected ||
    !response.body ||
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== accept
  ) {
    await response.body?.cancel();
    throw new Error("Unexpected model response");
  }
  let remaining = stream ? 2 * 1024 * 1024 : 512 * 1024;
  const limited = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        remaining -= chunk.byteLength;
        if (remaining < 0) throw new Error("Model response exceeds bounds");
        controller.enqueue(chunk);
      },
    }),
    { signal },
  );
  return new Response(limited, { headers: { "content-type": accept } });
}

const open = { open: true };
const metadata = opt(unknown());
const page = compile(obj({ data: arr(unknown()) }, open));
const entry = compile(
  obj(
    {
      id: str(),
      context_window: metadata,
      context_length: metadata,
      max_output_tokens: metadata,
      limit: metadata,
    },
    open,
  ),
);
const limits = compile(obj({ context: metadata, output: metadata }, open));

function positive(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

// Keep only the Desktop-compatible advertised limits. Neither a catalog entry
// nor a successful listing is evidence of streaming or JSON-schema support.
export async function discoverModels(
  options: ModelConnection & { signal: AbortSignal },
): Promise<CatalogEntry[]> {
  checkConnection(options);
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(10000)]);
  try {
    const response = await modelResponse(options, signal);
    const value: unknown = JSON.parse(
      new TextDecoder("utf8", { fatal: true }).decode(await response.arrayBuffer()),
    );
    if (!page.check(value)) throw new Error("Invalid catalog");
    const rows = new Map<string, CatalogEntry>();
    for (const item of value.data) {
      if (!entry.check(item) || !modelId.test(item.id) || rows.has(item.id)) continue;
      if (item.id.includes(options.apiKey)) throw new Error("Invalid model ID");
      const limit = limits.check(item.limit) ? item.limit : undefined;
      const context =
        positive(item.context_window) ?? positive(item.context_length) ?? positive(limit?.context);
      const output = positive(item.max_output_tokens) ?? positive(limit?.output);
      rows.set(item.id, { id: item.id, ...(context && { context }), ...(output && { output }) });
      if (rows.size === 256) break;
    }
    signal.throwIfAborted();
    return Array.from(rows.values());
  } catch {
    throw new Error("Model discovery failed");
  }
}
