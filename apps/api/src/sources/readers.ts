import type { Evidence, Selection } from "@mira-cloud/omm-runtime";
import { z } from "zod";
import { Changed } from "../identity/platform.js";

const tool = z.enum(["guanlan_news_recent", "whoyou_mail_search", "list_devices"]);
export const target = z.strictObject({
  appId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,159}$/),
  serviceId: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
});
export const selection = target
  .extend({
    stamp: z.string().regex(/^[a-f0-9]{64}$/),
    tool,
    query: z
      .string()
      .trim()
      .max(100)
      .regex(/^[^\p{Cc}\p{Cs}]*$/u),
  })
  .refine((x) => x.tool !== "list_devices" || !x.query);
const id = z.string().min(1).max(2048);
const date = z.iso.datetime({ offset: true }).transform((s) => Date.parse(s));
const link = z
  .url({ protocol: /^https?$/ })
  .max(2048)
  .refine((raw) => {
    const u = new URL(raw);
    return !u.username && !u.password;
  });
const cursor = z.string().min(1).max(12000).nullable();
const news = z.object({
  items: z
    .array(
      z.object({
        id,
        title: z.string(),
        url: link,
        sourceId: id,
        summary: z.string(),
        publishedAt: date.nullable(),
      }),
    )
    .max(20),
  nextCursor: cursor,
});
const mail = z.object({
  messages: z
    .array(
      z.object({
        id,
        subject: z.string(),
        receivedAt: z.int().nonnegative().max(8640000000000000),
      }),
    )
    .max(20),
  coverage: z.object({ partial: z.boolean() }),
  nextCursor: cursor,
});
const devices = z
  .array(z.object({ device_id: id, name: z.string(), online: z.boolean() }))
  .max(256);
const safeText = (s: string, n: number) =>
  Array.from(s.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, " ").trim())
    .slice(0, n)
    .join("");

// Adapter contracts describe *read operations*, not approved apps. Bind to the
// discovered instance and never interpret arbitrary strings as tool invocations.
export function discover(tools: unknown[]) {
  const seen = new Set<string>();
  const result: Selection["tool"][] = [];
  for (const item of tools) {
    const known = z.object({ name: tool }).safeParse(item);
    if (!known.success) continue;
    if (seen.has(known.data.name)) throw new Changed();
    seen.add(known.data.name);
    const info = z
      .object({
        annotations: z.object({
          readOnlyHint: z.literal(true),
          destructiveHint: z.literal(false),
          openWorldHint: z.literal(false),
        }),
        inputSchema: z.object({ type: z.literal("object") }),
      })
      .safeParse(item);
    if (!info.success) continue;
    result.push(known.data.name);
  }
  return result;
}
type Page = { items: Evidence[]; next: string | null; partial: boolean };
function page(kind: Selection["tool"], value: unknown): Page {
  if (kind === "guanlan_news_recent") {
    const data = news.parse(value);
    return {
      items: data.items.map((i) => ({
        id: i.id,
        url: i.url,
        source: safeText(i.sourceId, 120),
        title: safeText(i.title, 180),
        detail: safeText(
          i.summary.replace(
            /^Article URL:\s*https?:\/\/\S+\s*Comments URL:\s*https?:\/\/\S+\s*/u,
            "",
          ),
          360,
        ),
        publishedAt: i.publishedAt,
      })),
      next: data.nextCursor,
      partial: false,
    };
  }
  if (kind === "whoyou_mail_search") {
    const data = mail.parse(value);
    return {
      items: data.messages.map((i) => ({
        id: i.id,
        title: safeText(i.subject, 180) || "（无主题）",
        url: null,
        detail: "",
        source: "收件箱",
        publishedAt: i.receivedAt,
      })),
      next: data.nextCursor,
      partial: data.coverage.partial,
    };
  }
  const rows = devices.parse(value);
  return {
    items: rows.slice(0, 40).map((i) => ({
      id: i.device_id,
      title: safeText(i.name, 120),
      detail: i.online ? "在线" : "离线",
      source: "授权设备",
      url: null,
      publishedAt: null,
    })),
    next: null,
    partial: rows.length > 40,
  };
}
type Call = (args: Record<string, unknown>) => Promise<unknown>;
export async function readPages(choice: Selection, call: Call) {
  const items = new Map<string, Evidence>();
  let partial = false,
    next: string | null = null;
  for (let i = 0; i < 2; i++) {
    const args =
      choice.tool === "list_devices"
        ? {}
        : {
            limit: 20,
            ...(choice.query
              ? { [choice.tool === "guanlan_news_recent" ? "keyword" : "query"]: choice.query }
              : {}),
            ...(next ? { cursor: next } : {}),
          };
    const data = page(choice.tool, await call(args));
    for (const item of data.items) if (!items.has(item.id)) items.set(item.id, item);
    partial ||= data.partial;
    next = data.next;
    if (!next) break;
  }
  return { items: [...items.values()], partial: partial || !!next };
}
