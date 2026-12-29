import { z } from "zod";

// Local fixture clock, in minutes since midnight on the first day in Shanghai.
// Advancing is explicit. No timer, system clock, network or actual notifications.
const START = 21 * 60 + 50;
export const FIRST = 22 * 60;
const READY = 32 * 60 + 55;
export const DEADLINE = 33 * 60;
const STOPS = [FIRST + 5, 24 * 60 + 15, 30 * 60 + 10, READY, DEADLINE];

const planSchema = z.object({
  frequency: z.literal([1, 6, 24]),
  allowDraft: z.boolean(),
  subject: z.string(),
  makers: z.boolean(),
});

const minute = z.number().int().min(START).max(DEADLINE);
const checkSchema = z.object({
  at: minute
    .min(FIRST)
    .max(DEADLINE - 60)
    .multipleOf(60),
  kind: z.enum(["quiet", "important", "gap", "skipped"]),
  title: z.string(),
  source: z.string(),
  detail: z.string(),
});

const sessionSchema = z.object({
  plan: planSchema,
  now: minute,
  status: z.enum(["active", "paused", "ended", "completed"]),
  checks: z.array(checkSchema).max(11),
  decision: z.enum(["none", "pending", "approved", "rejected", "returned"]),
  events: z.array(z.object({ at: minute, text: z.string() })).min(1),
  report: z.enum(["waiting", "ready", "delivered", "cancelled"]),
});

export type Plan = z.infer<typeof planSchema>;
export type Check = z.infer<typeof checkSchema>;
export type Session = z.infer<typeof sessionSchema>;
type Answer = Exclude<Session["decision"], "none" | "pending">;

export function isSession(value: unknown): value is Session {
  const parsed = sessionSchema.safeParse(value);
  if (!parsed.success) return false;
  const { checks, events, status, report, decision, plan, now } = parsed.data;
  const hasDraft = plan.allowDraft && checks.some((check) => check.kind === "important");
  if (hasDraft !== (decision !== "none")) return false;
  if (checks.some(({ at }, i) => at > now || at <= (checks[i - 1]?.at ?? START))) return false;
  if (events.some(({ at }, i) => at > now || at < (events[i - 1]?.at ?? START))) return false;
  if (now === DEADLINE) return status === "completed" && report === "delivered";
  if (status === "completed") return false;
  if (now >= READY) return report === "ready";
  return report === (status === "ended" ? "cancelled" : "waiting");
}

export function timeLabel(at: number): string {
  const hour = Math.floor(at / 60) % 24;
  return `${String(hour).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
}

export function start(plan: Plan): Session {
  return {
    plan: { ...plan },
    now: START,
    status: "active",
    checks: [],
    decision: "none",
    events: [{ at: START, text: "已接收委托，明早 09:00 交报告" }],
    report: "waiting",
  };
}

function isOpen(s: Session) {
  return s.status === "active" || s.status === "paused";
}

// Keep the 22:00 anchor across edits and pauses. A past slot is never replayed.
function nextSlot(now: number, frequency: Plan["frequency"]) {
  const period = frequency * 60;
  return FIRST + (Math.floor((now - FIRST) / period) + 1) * period;
}

export function nextCheck(s: Session): number | null {
  const at = nextSlot(s.now, s.plan.frequency);
  return s.status === "active" && at < DEADLINE ? at : null;
}

function sample(s: Session, at: number): Check {
  if (s.status === "paused") {
    return {
      at,
      kind: "skipped",
      title: "暂停期间未检查",
      source: "未访问来源",
      detail: "这一时段没有检查记录，恢复后不补查。",
    };
  }
  const source = "晴窗 · 更新日志";
  if (at === FIRST) {
    return {
      at,
      kind: "important",
      title: "晴窗发布桌面助手 2.0 内测",
      source,
      detail: "新增离线整理会议纪要，暂只开放 macOS。",
    };
  }
  if (at === 30 * 60 && s.plan.makers) {
    return {
      at,
      kind: "gap",
      title: "晴窗日志正常，社区动态暂未核实",
      source,
      detail: "日志没有新变化。晴窗社区暂时无法访问，未核实该时段的社区动态。",
    };
  }
  return {
    at,
    kind: "quiet",
    title: "没有新的重要变化",
    source: s.plan.makers ? "晴窗 · 更新日志、开发者社区" : source,
    detail: "已记录本轮结果，未触发提醒。",
  };
}

export function advance(s: Session, to = STOPS.find((at) => at > s.now) ?? DEADLINE): Session {
  if (!isOpen(s) || !Number.isSafeInteger(to) || to <= s.now) return s;
  const now = Math.min(to, DEADLINE);
  const result: Session = { ...s, now, checks: [...s.checks], events: [...s.events] };
  for (
    let at = nextSlot(s.now, s.plan.frequency);
    at <= now && at < DEADLINE;
    at += s.plan.frequency * 60
  ) {
    const check = sample(s, at);
    result.checks.push(check);
    if (check.kind === "important") {
      result.events.push({ at, text: check.title });
      if (s.plan.allowDraft) {
        result.decision = "pending";
        result.events.push({ at, text: "给小林的摘要等你确认，检查继续" });
      }
    }
  }
  // The deadline belongs to the accepted work, independently of periodic checks.
  if (s.now < READY && now >= READY) {
    result.report = "ready";
    result.events.push({ at: READY, text: "晨报已生成，附检查记录与覆盖情况" });
  }
  if (now === DEADLINE) {
    result.status = "completed";
    result.report = "delivered";
    result.events.push({ at: DEADLINE, text: "晨报已送达本页，托管到期结束" });
  }
  return result;
}

function record(s: Session, text: string): Session {
  return { ...s, events: [...s.events, { at: s.now, text }] };
}

export function pause(s: Session): Session {
  if (s.status !== "active") return s;
  return { ...record(s, "已暂停检查，09:00 仍交报告"), status: "paused" };
}

export function resume(s: Session): Session {
  if (s.status !== "paused") return s;
  return { ...record(s, "已恢复，跳过的时段不补查"), status: "active" };
}

export function finish(s: Session): Session {
  if (!isOpen(s)) return s;
  return {
    ...record(s, "已提前结束，无在途检查，保留已有记录"),
    status: "ended",
    report: s.report === "ready" ? "ready" : "cancelled",
  };
}

export function changeFrequency(s: Session, frequency: Plan["frequency"]): Session {
  if (!isOpen(s) || frequency === s.plan.frequency) return s;
  return {
    ...record(s, `后续每 ${frequency} 小时检查一次，不补查`),
    plan: { ...s.plan, frequency },
  };
}

const answers: Record<Answer, string> = {
  approved: "已同意本次摘要，模拟发送给小林",
  rejected: "已拒绝这次外发，摘要未发送",
  returned: "已退回这版摘要，等待修改，未发送",
};

export function decide(s: Session, answer: Answer): Session {
  if (!isOpen(s) || s.decision !== "pending") return s;
  return { ...record(s, answers[answer]), decision: answer };
}
