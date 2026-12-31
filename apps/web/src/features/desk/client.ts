import { z } from "zod";

const id = z.string().regex(/^work-[0-9a-f-]{36}$/);
const revision = z.object({
  version: z.number(),
  savedAt: z.number(),
  intent: z.string(),
  intervalHours: z.union([z.literal(1), z.literal(2)]).default(1),
  timing: z.enum(["soon", "once", "overnight"]),
  deadline: z.number().nullable(),
});
const report = z.object({
  status: z.enum(["scheduled", "ready", "delivered", "missing", "cancelled"]),
  dueAt: z.number(),
  deliveredAt: z.number().nullable(),
  preparedAt: z.number().nullable(),
  paused: z.boolean(),
  reason: z.enum(["ended", "revoked"]).nullable(),
  accepted: z.object({ at: z.number(), version: z.number() }),
  actions: z.array(z.object({ at: z.number(), action: z.enum(["pause", "resume", "end"]) })),
  checks: z.array(
    z.object({
      at: z.number(),
      observedAt: z.number().nullable(),
      result: z.enum(["checked", "paused", "missed"]),
    }),
  ),
});
const record = revision.extend({
  occurrence: id,
  seen: z.boolean(),
  sourceId: id.nullable(),
  history: z.array(revision),
  report: report.nullable(),
});
export type Work = z.infer<typeof record>;
export type Draft = Pick<
  Work,
  "occurrence" | "version" | "intent" | "timing" | "intervalHours" | "deadline" | "sourceId"
>;
export type Control = "confirm" | "pause" | "resume" | "end";
export class SessionExpired extends Error {}
export function message(e: unknown) {
  return e instanceof Rejected ? e.message : "暂时无法确认结果，请重新读取后核对。";
}
class Rejected extends Error {}
export function client(epoch: string, expired: () => void) {
  async function request(path: string, body?: unknown, signal?: AbortSignal) {
    const response = await fetch("/api/v1/" + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      cache: "no-store",
      credentials: "same-origin",
      headers: {
        "x-omm-request": "1",
        "x-omm-session": epoch,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      signal: signal ?? AbortSignal.timeout(15000),
      ...(body ? { body: JSON.stringify(body), keepalive: path === "desk" } : {}),
    });
    if (response.status === 401) {
      expired();
      throw new SessionExpired();
    }
    if (!response.ok) {
      const reason = z
        .object({ error: z.object({ code: z.string() }) })
        .safeParse(await response.json().catch(() => null));
      if (reason.data?.error.code === "REAUTHORIZE")
        throw new Rejected("请在私人空间重新确认离线托管，再核对这份委托。");
      if (response.status === 409)
        throw new Rejected("内容或执行资格已变化，也可能已过交付时间。请刷新后重新核对。");
      if (response.status === 400) throw new Rejected("请核对内容和交付时间。");
      throw new Error("Request unavailable");
    }
    const raw: unknown = await response.json();
    return raw;
  }
  return {
    async list(signal: AbortSignal) {
      return z.object({ items: z.array(record) }).parse(await request("desk", undefined, signal))
        .items;
    },
    async save(draft: Draft) {
      return z
        .object({ version: z.number() })
        .parse(await request("desk", { action: "save", ...draft })).version;
    },
    async control(action: Control, occurrence: string, version?: number) {
      const result = z
        .object({ occurrence: id })
        .parse(await request("briefings", { action, occurrence, version }));
      if (result.occurrence !== occurrence) throw new Error("Unexpected item");
    },
    async read(item: Work, signal: AbortSignal) {
      const result = report
        .extend({ body: z.string(), status: z.literal("delivered") })
        .parse(await request("reports/" + item.occurrence, undefined, signal));
      if (
        result.accepted.version !== item.version ||
        result.deliveredAt !== item.report?.deliveredAt
      )
        throw new Error("Stale artifact");
      return result.body;
    },
    markRead: (occurrence: string) => request("desk", { action: "read", occurrence }),
  };
}
export type DeskClient = ReturnType<typeof client>;
const format = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export const stamp = (ms: number) => format.format(ms);
export const chinaDate = (time: number) => new Date(time + 8 * 3600000).toISOString().slice(0, 16);
export const tomorrow = () => chinaDate(Date.now() + 86400000).slice(0, 10);
export const rhythm = (hours: 1 | 2) =>
  hours === 1 ? "每小时一次，共 11 次" : "每两小时一次，共 6 次";
export function timing(d: Pick<Draft, "timing" | "deadline" | "intervalHours">) {
  if (d.timing === "soon") return "确认后两分钟送达";
  return d.deadline
    ? stamp(d.deadline) +
        " 送达" +
        (d.timing === "overnight" ? " · " + rhythm(d.intervalHours) : "")
    : "请选择时间";
}
export const title = (intent: string) => intent.trim().split("\n")[0]!.slice(0, 54);
export const live = (item: Work) =>
  item.report?.status === "scheduled" || item.report?.status === "ready";
export function status(w: Work) {
  const r = w.report;
  if (!r) return "草稿 · 待确认";
  if (r.status === "cancelled") return r.reason === "revoked" ? "已结束 · 授权失效" : "已提前结束";
  if (r.status === "missing") return "到期未能备稿";
  if (r.status === "delivered") return (w.seen ? "已读" : "未读") + " · " + stamp(r.deliveredAt!);
  if (r.dueAt <= Date.now()) return "已到交付时间 · 等待回执";
  return (
    (r.paused
      ? "检查已暂停"
      : w.timing === "overnight"
        ? r.status === "ready"
          ? "晨报已备妥"
          : "已接单"
        : "等待送达") +
    " · " +
    stamp(r.dueAt)
  );
}
export function nextWake(item: Work) {
  const r = item.report;
  if (!r || !live(item)) return null;
  if (item.timing === "overnight" && r.status === "scheduled")
    return r.checks.length <= 10 / item.intervalHours
      ? r.dueAt - (11 - r.checks.length * item.intervalHours) * 3600000
      : r.dueAt - 300000;
  return r.dueAt;
}
