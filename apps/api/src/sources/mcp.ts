import { McpClient, StreamableHttpTransport, type McpFetch } from "@earendil-works/pi-mcp";
import type { Selection } from "@mira-cloud/omm-runtime";
import { Changed, digest, Expired, Reconnect, type Service } from "../identity/platform.js";
import { discover, readPages } from "./readers.js";

export function stamp(owner: string, s: Service) {
  return digest(
    JSON.stringify([
      owner,
      s.appId,
      s.serviceId,
      s.resource,
      s.protocol.endpoint,
      s.protocol.name,
      s.protocol.version,
      s.revision,
      s.manifestRevision,
      s.compatibilityRevision,
    ]),
  );
}
export function exact(
  owner: string,
  list: Service[],
  choice: Pick<Selection, "appId" | "serviceId">,
  expected?: string,
) {
  const s = list.find((x) => x.appId === choice.appId && x.serviceId === choice.serviceId);
  if (
    !s ||
    s.status !== "available" ||
    s.type !== "mcp" ||
    s.protocol.name !== "mcp" ||
    s.protocol.version !== "2026-07-28" ||
    new URL(s.protocol.endpoint).origin !== new URL(s.resource).origin ||
    (expected && stamp(owner, s) !== expected)
  )
    throw new Changed();
  return s;
}
export type Ticket = (run: (url: string, bearer: string) => Promise<Response>) => Promise<Response>;

// The injected isolated transport routes only to the local provider harness.
// The SDK owns negotiation, paging and protocol framing, never credentials.
async function connect<T>(
  endpoint: string,
  issue: Ticket,
  send: McpFetch,
  read: (client: McpClient, tools: Selection["tool"][]) => Promise<T>,
) {
  const signal = AbortSignal.timeout(12000);
  let denied = false,
    calls = 0;
  const client = new McpClient({
    name: "Oh My Mira",
    version: "1.0.0",
    protocol: "2026-07-28",
    connectTimeoutMs: 6000,
    requestTimeoutMs: 6000,
  });
  const transport = new StreamableHttpTransport({
    url: endpoint,
    openGetStream: false,
    reconnect: { maxRetries: 0 },
    maxMessageBytes: 512 * 1024,
    fetch: async (url, init) => {
      if (String(url) !== endpoint || init?.method !== "POST" || ++calls > 7) throw new Changed();
      const headers = new Headers(init.headers);
      const method = headers.get("mcp-method");
      if (!["server/discover", "tools/list", "tools/call"].includes(method ?? ""))
        throw new Changed();
      const cancel = init.signal ? AbortSignal.any([signal, init.signal]) : signal;
      cancel.throwIfAborted();
      try {
        return await issue(async (target, bearer) => {
          if (target !== endpoint) throw new Changed();
          cancel.throwIfAborted();
          headers.set("authorization", "Bearer " + bearer);
          const response = await send(target, {
            method: "POST",
            headers,
            body: init.body ?? null,
            signal: cancel,
            redirect: "error",
            credentials: "omit",
            cache: "no-store",
          });
          if ([401, 403].includes(response.status)) {
            await response.body?.cancel();
            throw new Changed();
          }
          return response;
        });
      } catch (e) {
        if (e instanceof Expired || e instanceof Changed || e instanceof Reconnect) denied = true;
        throw e;
      }
    },
  });
  try {
    await client.connect(transport);
    const tools = discover(await client.listTools({ signal }));
    return await read(client, tools);
  } catch (e) {
    if (denied) throw new Changed();
    throw e;
  } finally {
    await client.close();
  }
}

export const inspect = (endpoint: string, issue: Ticket, send: McpFetch) =>
  connect(endpoint, issue, send, async (_, tools) => tools);
export function collect(choice: Selection, endpoint: string, issue: Ticket, send: McpFetch) {
  return connect(endpoint, issue, send, async (client, tools) => {
    if (!tools.includes(choice.tool)) throw new Changed();
    return readPages(choice, async (args) => {
      const r = await client.callTool(choice.tool, args);
      if (r.isError) throw new Error("Read failed");
      if (choice.tool !== "list_devices") return r.structuredContent;
      const block = r.content[0];
      if (block?.type !== "text" || r.content.length !== 1) throw new Error("Malformed inventory");
      const data: unknown = JSON.parse(block.text);
      return data;
    });
  });
}
