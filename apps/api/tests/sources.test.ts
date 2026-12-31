import { expect, it } from "vitest";
import { discover, readPages, selection } from "../src/sources/readers.js";
import { Changed } from "../src/identity/platform.js";

const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const safe = { name: "list_devices", annotations, inputSchema: { type: "object" } };
const input = { appId: "instance-example", serviceId: "example", stamp: "f".repeat(64), query: "" };
it("rejects ambiguous tools, client endpoints, writes and inventory arguments", () => {
  const unsafe = { ...safe, annotations: { ...annotations, destructiveHint: true } };
  expect(discover([safe])).toEqual(["list_devices"]);
  expect(
    discover([unsafe, { ...safe, name: "send_mail" }, { name: "whoyou_mail_search" }]),
  ).toEqual([]);
  expect(() => discover([unsafe, safe])).toThrow(Changed);
  for (const invalid of [
    { tool: "list_devices", query: "x" },
    { tool: "send_mail" },
    { tool: "list_devices", endpoint: "https://example.com" },
  ])
    expect(selection.safeParse({ ...input, ...invalid }).success).toBe(false);
});
it("bounds mailbox paging, deduplicates IDs and drops sender, body and opaque cursors", async () => {
  const calls: unknown[] = [];
  const r = await readPages(
    { ...input, tool: "whoyou_mail_search", query: "示例" },
    async (args) => {
      calls.push(args);
      return {
        messages: [
          { id: "one", receivedAt: 123, subject: "示例", from: "private", body: "secret" },
        ],
        coverage: { partial: false },
        nextCursor: "opaque",
      };
    },
  );
  expect(calls).toEqual([
    { limit: 20, query: "示例" },
    { limit: 20, query: "示例", cursor: "opaque" },
  ]);
  expect(r).toEqual({
    partial: true,
    items: [
      { id: "one", source: "收件箱", title: "示例", url: null, detail: "", publishedAt: 123 },
    ],
  });
});
it("rejects malformed pages, including non-web links, and reads only device metadata", async () => {
  const item = {
    id: "one",
    sourceId: "news",
    title: "Title",
    summary: "",
    url: "file:///private",
    publishedAt: null,
  };
  await expect(
    readPages({ ...input, tool: "guanlan_news_recent" }, async () => ({
      items: [item],
      nextCursor: null,
    })),
  ).rejects.toThrow();
  const data = await readPages({ ...input, tool: "list_devices" }, async (args) => {
    expect(args).toEqual({});
    return [
      { name: "模拟终端", device_id: "fixture", online: true, ip: "private", tools: ["hidden"] },
    ];
  });
  expect(data).toEqual({
    partial: false,
    items: [
      {
        id: "fixture",
        source: "授权设备",
        title: "模拟终端",
        detail: "在线",
        url: null,
        publishedAt: null,
      },
    ],
  });
});
