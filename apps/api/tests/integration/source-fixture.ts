import type { McpFetch } from "@earendil-works/pi-mcp";
import { randomUUID } from "node:crypto";
import { digest } from "../../src/identity/platform.js";

export function newsFixture() {
  const tickets = new Set<string>();
  const methods: string[] = [];
  let version = 1;
  const resource = "https://news.example/mcp";
  const serviceFetch: McpFetch = async (url, init) => {
    if (
      !tickets.delete(new Headers(init?.headers).get("authorization") ?? "") ||
      String(url) !== resource + "/http" ||
      init?.redirect !== "error"
    )
      return new Response(null, { status: 403 });
    const q = JSON.parse(String(init.body)) as {
      id: number;
      method: string;
      params: { name: string };
    };
    methods.push(q.method);
    const ok = (result: unknown) => Response.json({ jsonrpc: "2.0", id: q.id, result });
    if (q.method === "server/discover")
      return ok({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} } });
    if (q.method === "tools/list")
      return ok({
        tools: [
          {
            name: "guanlan_news_recent",
            inputSchema: { type: "object" },
            annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
          },
        ],
      });
    if (q.method !== "tools/call" || q.params.name !== "guanlan_news_recent")
      throw new Error("Unexpected operation");
    const item = {
      id: "private-news",
      sourceId: "news",
      publishedAt: null,
      url: "https://news.example/article",
      title: "隔离订阅",
      summary: "第" + version + "版",
    };
    return ok({ content: [], structuredContent: { items: [item, item], nextCursor: null } });
  };
  return {
    serviceFetch,
    methods,
    update() {
      version++;
    },
    issue(body: Record<string, unknown>, now: number) {
      const appId = "instance-news";
      if (
        body["expectedRevision"] !== 1 ||
        body["expectedCompatibilityRevision"] !== digest(appId) ||
        body["resource"] !== resource
      )
        return new Response(null, { status: 409 });
      const token = randomUUID();
      tickets.add("Bearer " + token);
      return Response.json({
        appId,
        resource,
        revision: 1,
        serviceId: "news",
        token,
        tokenType: "Bearer",
        scopes: [],
        expiresAt: new Date(now + 60000).toISOString(),
      });
    },
  };
}
