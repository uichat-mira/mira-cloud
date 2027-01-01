import { z } from "zod";

const chat = z.object({
  version: z.int().nonnegative(),
  turns: z
    .array(
      z.object({
        question: z.string(),
        answer: z.string(),
        intent: z.string(),
        model: z.string(),
        modelRevision: z.int().nonnegative(),
        contextTurns: z.int().nonnegative(),
        input: z.int().positive(),
        output: z.int().positive(),
      }),
    )
    .max(40),
});
export type Chat = z.infer<typeof chat>;

const id = z.string().regex(/^work-[0-9a-f-]{36}$/);
const tool = z.enum(["guanlan_news_recent", "whoyou_mail_search", "list_devices"]);
const service = z.object({
  appId: z.string(),
  serviceId: z.string(),
  name: z.string(),
  appName: z.string(),
  status: z.enum(["unsupported", "available"]),
});
const discovery = z.object({ stamp: z.string(), tools: z.array(tool) });
const selection = service
  .pick({ appId: true, serviceId: true })
  .extend({ stamp: z.string(), tool, query: z.string() });
export type Selection = z.infer<typeof selection>;
export type Service = z.infer<typeof service>;
const findings = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    detail: z.string(),
    source: z.string(),
    url: z.url({ protocol: /^https?$/ }).nullable(),
    publishedAt: z.number().nullable(),
    observedAt: z.number(),
    change: z.enum(["added", "updated"]),
  }),
);
export type Finding = z.infer<typeof findings>[number];
const outline = z.strictObject({
  goal: z.string().min(1).max(240),
  kind: z.enum(["night", "note", "research", "external", "unclear"]),
  focus: z.string(),
  question: z.string(),
  replies: z.array(z.string()),
  selection: selection.optional(),
  deliverable: z.literal("brief").optional(),
});
const schedule = z.object({
  timing: z.enum(["pending", "soon", "once", "overnight"]),
  deadline: z.number().nullable(),
  intervalHours: z.union([z.literal(1), z.literal(2)]).default(1),
});
const candidate = schedule.extend({ outline });
const events = z.discriminatedUnion("event", [
  z.object({ event: z.literal("start") }),
  z.object({ event: z.literal("preview"), goal: z.string().max(240) }),
  z.object({
    event: z.literal("error"),
    code: z.enum(["busy", "expired", "unavailable", "limit"]),
  }),
  z.object({
    event: z.literal("complete"),
    plan: candidate.extend({ outline: outline.omit({ deliverable: true, selection: true }) }),
    usage: z.object({ model: z.string(), input: z.number(), output: z.number() }),
  }),
]);
export type Candidate = z.infer<typeof candidate>;
export type Completion = Extract<z.infer<typeof events>, { event: "complete" }>;
const revision = z.object({
  version: z.number(),
  savedAt: z.number(),
  intent: z.string(),
  ...schedule.shape,
  outline: outline.nullable().optional(),
});
const report = z.object({
  synthesis: z
    .object({
      status: z.enum([
        "written",
        "empty",
        "unavailable",
        "limit",
        "uncertain",
        "invalid",
        "paused",
      ]),
      model: z.string().optional(),
      input: z.int().nonnegative().optional(),
      output: z.int().nonnegative().optional(),
      references: z.array(z.int().positive()).optional(),
    })
    .optional(),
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
      result: z.enum(["checked", "paused", "missed", "failed"]),
      added: z.number().optional(),
      updated: z.number().optional(),
      partial: z.boolean().optional(),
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
  | "occurrence"
  | "version"
  | "intent"
  | "timing"
  | "intervalHours"
  | "deadline"
  | "sourceId"
  | "outline"
>;
export type Control = "confirm" | "pause" | "resume" | "end";
export class SessionExpired extends Error {}
export function message(e: unknown) {
  return e instanceof Rejected ? e.message : "暂时无法确认结果，请重新读取后核对。";
}
class Rejected extends Error {}
export function client(epoch: string, expired: () => void, modelRevision?: number) {
  const modelVersion = modelRevision === undefined ? {} : { modelRevision };
  async function exchange(path: string, body?: unknown, signal?: AbortSignal) {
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
      if (path === "models/chat") {
        if (response.status === 429)
          throw new Rejected("额度不足或内容超出模型窗口。请核对预算，或缩短消息。");
        if (response.status === 409)
          throw new Rejected("对话或模型设置已变化。请刷新工作台，核对记录后再发送。");
        if (reason.data?.error.code === "MODEL_BUSY")
          throw new Rejected("模型正在处理其他请求，请稍后再试。");
        throw new Rejected("未能确认结果，请重新读取对话并核对用量。");
      }
      if (reason.data?.error.code === "REAUTHORIZE")
        throw new Rejected("请在私人空间重新确认离线托管，再核对这份委托。");
      if (response.status === 409)
        throw new Rejected("内容或执行资格已变化，也可能已过交付时间。请刷新后重新核对。");
      if (response.status === 400) throw new Rejected("请核对内容和交付时间。");
      throw new Error("Request unavailable");
    }
    return response;
  }
  async function request(path: string, body?: unknown, signal?: AbortSignal) {
    const response = await exchange(path, body, signal);
    const raw: unknown = await response.json();
    return raw;
  }
  return {
    async conversation(signal: AbortSignal, edit?: { version: number; message?: string }) {
      const body =
        edit === undefined
          ? undefined
          : edit.message === undefined
            ? { action: "clear", version: edit.version }
            : { action: "send", revision: modelRevision, requestId: crypto.randomUUID(), ...edit };
      const value = chat.parse(await request("models/chat", body, signal));
      signal.throwIfAborted();
      return value;
    },
    async services(signal: AbortSignal) {
      return z
        .object({ services: z.array(service) })
        .parse(await request("services", undefined, signal)).services;
    },
    async readers(s: Service, signal: AbortSignal) {
      return discovery.parse(
        await request("services/readers", { appId: s.appId, serviceId: s.serviceId }, signal),
      );
    },
    async evidence(item: Work, signal: AbortSignal) {
      const result = report
        .extend({ findings })
        .parse(await request("reports/" + item.occurrence, undefined, signal));
      if (result.accepted.version !== item.version) throw new Error("Stale work");
      return result.findings;
    },
    async plan(
      input: {
        intent: string;
        replies: string[];
        sourceId: string | null;
        previous?: Omit<Candidate, "outline"> &
          Pick<Candidate["outline"], "goal" | "focus" | "kind">;
      },
      signal: AbortSignal,
      preview: (s: string) => void,
    ) {
      const res = await exchange("plans", { ...input, ...modelVersion }, signal);
      if (!res.body) throw new Error("Missing stream");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = "",
        size = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          signal.throwIfAborted();
          if (chunk.done) throw new Rejected("生成中断，原安排保留。请重新整理。");
          size += chunk.value.length;
          if (size > 65536) throw new Error("Unexpected stream size");
          pending += chunk.value;
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) {
            const event = events.parse(JSON.parse(line));
            if (event.event === "error") {
              if (event.code === "expired") expired();
              if (event.code === "limit")
                throw new Rejected("本月可用模型额度不足，原稿已保留。可在私人空间查看用量。");
              throw new Rejected(
                event.code === "busy"
                  ? "模型正在处理另一份委托，请稍后再试。"
                  : "未能整理出完整安排，原稿保留。请稍后再试。",
              );
            }
            if (event.event === "preview") preview(event.goal);
            if (event.event === "complete") return event;
          }
        }
      } finally {
        await reader.cancel();
      }
    },
    async list(signal: AbortSignal) {
      return z.object({ items: z.array(record) }).parse(await request("desk", undefined, signal))
        .items;
    },
    async save(draft: Draft) {
      return z
        .object({ version: z.number() })
        .parse(await request("desk", { action: "save", ...draft })).version;
    },
    async control(action: Control, occurrence: string, version?: number, reviewed?: true) {
      const result = z.object({ occurrence: id }).parse(
        await request("briefings", {
          action,
          occurrence,
          version,
          reviewed,
          ...(action === "confirm" ? modelVersion : {}),
        }),
      );
      if (result.occurrence !== occurrence) throw new Error("Unexpected item");
    },
    async read(item: Work, signal: AbortSignal) {
      const result = report
        .extend({ body: z.string(), status: z.literal("delivered"), findings: findings.optional() })
        .parse(await request("reports/" + item.occurrence, undefined, signal));
      if (
        result.accepted.version !== item.version ||
        result.deliveredAt !== item.report?.deliveredAt
      )
        throw new Error("Stale artifact");
      if (item.outline?.selection && !result.findings) throw new Error("Missing evidence");
      return result;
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
  if (!r) {
    if (w.outline?.question || w.timing === "pending") return "草稿 · 待补充";
    if (w.outline?.kind === "external" || (w.outline?.kind === "research" && !w.outline.selection))
      return w.outline.kind === "research" ? "草稿 · 待选来源" : "草稿 · 待接入能力";
    return "草稿 · 待确认";
  }
  if (r.status === "cancelled") return r.reason === "revoked" ? "已结束 · 授权失效" : "已提前结束";
  if (r.status === "missing") return "到期未能备稿";
  if (r.status === "delivered") {
    const format = r.synthesis
      ? r.synthesis.status === "written"
        ? "晨报 · "
        : "资料清单 · "
      : "";
    return format + (w.seen ? "已读" : "未读") + " · " + stamp(r.deliveredAt!);
  }
  if (r.status === "ready" && r.synthesis?.status === "written")
    return "晨报已备妥 · " + stamp(r.dueAt);
  if (r.dueAt <= Date.now()) return "已到交付时间 · 等待回执";
  return (
    (w.outline?.selection && !r.paused
      ? r.status === "ready"
        ? "资料已整理"
        : "采集中"
      : r.paused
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
export function preparationLead(item: Work) {
  if (item.timing === "overnight") return 300000;
  return item.outline?.deliverable === "brief" ? 35000 : 5000;
}
export function nextWake(item: Work) {
  const r = item.report;
  if (!r || !live(item)) return null;
  if (item.outline?.selection && item.timing === "soon" && r.status === "scheduled")
    return r.dueAt - ([117000, 57000, preparationLead(item)][r.checks.length] ?? 0);
  if (item.timing === "overnight" && r.status === "scheduled")
    return r.checks.length <= 10 / item.intervalHours
      ? r.dueAt - (11 - r.checks.length * item.intervalHours) * 3600000
      : r.dueAt - preparationLead(item);
  return r.dueAt;
}
