import { z } from "zod";

// Local fixture clock, in minutes since midnight on the first day in Shanghai.
// Advancing is explicit. No timer, system clock, network or actual notifications.
export const START = 21 * 60 + 50;
export const FIRST = 22 * 60;
export const DEADLINES = [1920, 1980, 2040] as const;
export const DEADLINE = DEADLINES[1];
export const FREQUENCIES = [1, 2, 3, 6, 24] as const;
const LATEST = DEADLINES[2];

const planSchema = z.object({
  frequency: z.literal(FREQUENCIES),
  deadline: z.literal(DEADLINES).optional(),
  opensource: z.boolean().optional(),
  allowDraft: z.boolean(),
  subject: z.string(),
  makers: z.boolean(),
});

const RETRY_DELAY = 15;
const minute = z
  .number()
  .int()
  .min(START)
  .max(LATEST + RETRY_DELAY);
const rule = z.object({
  version: z.number().int().positive(),
  frequency: z.literal(FREQUENCIES),
});
const checkSchema = z.object({
  at: minute
    .min(FIRST)
    .max(LATEST - 60)
    .multipleOf(60),
  rule: rule.optional(),
  kind: z.enum(["quiet", "important", "gap", "skipped", "failed"]),
  title: z.string(),
  source: z.string(),
  detail: z.string(),
  why: z.string().optional(),
  original: z.string().optional(),
});

const sessionSchema = z.object({
  bookmarked: z.boolean().optional(),
  ruleVersion: rule.shape.version.optional(),
  inFlight: rule.extend({ at: checkSchema.shape.at }).optional(),
  cancellation: z.enum(["requested", "cancelled", "finished"]).optional(),
  summary: z.literal(true).optional(),
  draftVersion: z.literal(2).optional(),
  deliveryIssue: z.literal("failed").optional(),
  deliveredAt: minute.optional(),
  plan: planSchema,
  now: minute,
  status: z.enum(["active", "paused", "ended", "completed"]),
  checks: z.array(checkSchema).max((LATEST - FIRST) / 60),
  decision: z.enum(["none", "pending", "approved", "rejected", "returned"]),
  events: z
    .array(z.object({ at: minute, text: z.string(), draft: z.literal([1, 2]).optional() }))
    .min(1),
  report: z.enum(["waiting", "ready", "delivered", "cancelled"]),
});

export type Plan = z.infer<typeof planSchema>;
export type Check = z.infer<typeof checkSchema>;
export type Session = z.infer<typeof sessionSchema>;
type Answer = Exclude<Session["decision"], "none" | "pending">;

// Existing v1 sessions predate editable delivery times and always delivered at 09:00.
export function deadlineOf(plan: Plan): number {
  return plan.deadline ?? DEADLINE;
}

export function milestones(plan: Plan): number[] {
  const end = deadlineOf(plan);
  return [FIRST + 5, 24 * 60 + 15, 30 * 60 + 10, end - 5, end];
}

// The first slot always leaves a record (including a pause or failed check).
// Legacy records may not carry a rule. Later edits only affect future slots.
function validCheckHistory(session: Session) {
  const { plan, now, checks, inFlight, ruleVersion = 1 } = session;
  if (hasReport(session) && checks[0]?.at !== FIRST) return false;
  const end = deadlineOf(plan);
  let lastAt = START;
  let previous: Check["rule"];
  function validRule(current: Check["rule"]) {
    if (!current) return true;
    if (
      current.version > ruleVersion ||
      (current.version === ruleVersion && current.frequency !== plan.frequency)
    )
      return false;
    if (
      previous &&
      (current.version < previous.version ||
        (current.version === previous.version && current.frequency !== previous.frequency))
    )
      return false;
    previous = current;
    return true;
  }
  for (const check of checks) {
    if (check.at <= lastAt || check.at > now || check.at >= end || !validRule(check.rule))
      return false;
    lastAt = check.at;
  }
  return validRule(inFlight);
}

export function isSession(value: unknown): value is Session {
  const parsed = sessionSchema.safeParse(value);
  if (!parsed.success) return false;
  const { checks, events, status, report, decision, plan, now } = parsed.data;
  const end = deadlineOf(plan);
  const { cancellation, inFlight, summary, draftVersion, deliveryIssue, deliveredAt } = parsed.data;
  if (!validCheckHistory(parsed.data)) return false;
  if (inFlight && (inFlight.at !== now || now >= end || now <= (checks.at(-1)?.at ?? START)))
    return false;
  if (cancellation && (status !== "ended" || report !== "cancelled")) return false;
  if (status === "ended" && Boolean(inFlight) !== (cancellation === "requested")) return false;
  if (cancellation === "finished" && checks.at(-1)?.at !== now) return false;
  if (summary && (status !== "ended" || report !== "cancelled" || cancellation === "requested"))
    return false;
  if (draftVersion && (decision === "none" || decision === "returned")) return false;
  const hasDraft =
    plan.allowDraft &&
    checks.some(
      (check) => check.kind === "important" && !(cancellation === "finished" && check.at === now),
    );
  if (hasDraft !== (decision !== "none")) return false;
  if (events.some(({ at }, i) => at > now || at < (events[i - 1]?.at ?? START))) return false;
  if (deliveryIssue)
    return !deliveredAt && now === end && status === "completed" && report === "ready";
  if (deliveredAt && (deliveredAt !== end + RETRY_DELAY || now !== deliveredAt)) return false;
  if (now >= end)
    return now === (deliveredAt ?? end) && status === "completed" && report === "delivered";
  if (status === "completed") return false;
  if (now >= end - 5) return report === "ready";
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
    events: [{ at: START, text: `已接收委托，明早 ${timeLabel(deadlineOf(plan))} 交报告` }],
    report: "waiting",
  };
}

export function isOpen(s: Session) {
  return s.status === "active" || s.status === "paused";
}

export function hasReport(s: Session) {
  return s.report === "ready" || s.report === "delivered";
}

export function awaitingDecision(s: Session) {
  return isOpen(s) && s.decision === "pending";
}

// Keep the 22:00 anchor across edits and pauses. A past slot is never replayed.
function nextSlot(now: number, frequency: Plan["frequency"]) {
  const period = frequency * 60;
  return FIRST + (Math.floor((now - FIRST) / period) + 1) * period;
}

export function nextCheck(s: Session): number | null {
  const at = nextSlot(s.now, s.plan.frequency);
  return s.status === "active" && at < deadlineOf(s.plan) ? at : null;
}

const findings = {
  makers: {
    title: "晴窗把会议纪要搬到了本地。",
    detail: "晴窗 2.0 内测版新增本地整理会议纪要的功能，暂时只支持 Mac。",
    why: "对独立开发者来说，这意味着可以少维护一套录音上传服务。但官方还没公布准确率，我建议先用一段多人录音试试，再决定要不要换。",
    source: "晴窗 · 2.0 内测日志",
    original: "macOS 内测版已加入离线纪要。音频和文字可在本机处理，暂不支持其他平台。",
  },
  product: {
    title: "折页能直接对照两版文档了。",
    detail: "折页在新版本里加入了两版 PDF 的并排对读，摘要能跳回对应页。",
    why: "这会让核对长文修订更省事。先试一份表格较多的文档，看看摘要能不能准确指回原文。",
    source: "折页 · 产品更新记录",
    original: "现在支持选择两份 PDF，并排阅读、提取变动并查看页码。扫描件暂不支持。",
  },
  opensource: {
    title: "苇草开放了离线检索组件。",
    detail: "苇草团队开放了本地全文检索组件，支持断网后继续搜索已有资料。",
    why: "做原型时可以先省去单独搭检索服务的时间。大文档占用多少内存还没数据，建议拿常用资料试一轮。",
    source: "苇草 · 版本发布说明",
    original: "本地索引已拆分成独立组件，首次建立后支持离线查询。大规模索引的基准结果稍后公布。",
  },
};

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
  const finding = s.plan.opensource
    ? findings.opensource
    : s.plan.makers
      ? findings.makers
      : findings.product;
  if (at === FIRST) return { at, kind: "important", ...finding };
  const { source } = finding;
  if (at === 30 * 60 && s.plan.makers) {
    return {
      at,
      kind: "gap",
      title: "发布记录正常，社区动态暂未核实",
      source,
      detail: "发布记录没有新变化。开发者社区暂时无法访问，未核实该时段的社区动态。",
    };
  }
  return {
    at,
    kind: "quiet",
    title: "没有新的重要变化",
    source: s.plan.makers ? source + "、开发者社区" : source,
    detail: "已记录本轮结果，未触发提醒。",
  };
}

function currentRule(s: Session) {
  return { version: s.ruleVersion ?? 1, frequency: s.plan.frequency };
}

// The fixture can stop between starting a check and receiving its result.
export function beginCheck(s: Session): Session {
  const at = nextCheck(s);
  if (at === null || s.inFlight) return s;
  return record({ ...s, now: at, inFlight: { at, ...currentRule(s) } }, "本期检查已开始，等待结果");
}

function completeCheck(s: Session, check: Check) {
  s.checks.push(check);
  if (check.kind === "important") {
    const { at } = check;
    s.events.push({ at, text: check.title });
    if (s.plan.allowDraft) {
      s.decision = "pending";
      s.events.push({ at, text: "给小林的摘要等你确认，检查继续", draft: 1 });
    }
  }
}

export function failCheck(s: Session): Session {
  if (!s.inFlight || !isOpen(s)) return s;
  const { at, version, frequency } = s.inFlight;
  const failure: Check = {
    at,
    rule: { version, frequency },
    kind: "failed",
    title: "检查失败，来源连接超时",
    source: "本期来源均未核实",
    detail: "该时段未覆盖，不自动补查。后续计划不变。",
  };
  const result = { ...s, checks: [...s.checks, failure] };
  delete result.inFlight;
  return result;
}

function finishRunning(
  s: Session,
  { at, frequency, version }: NonNullable<Session["inFlight"]>,
): Check {
  return { ...sample({ ...s, status: "active" }, at), rule: { frequency, version } };
}

export function advance(
  s: Session,
  to = milestones(s.plan).find((at) => at > s.now) ?? deadlineOf(s.plan),
  issue?: Session["deliveryIssue"],
): Session {
  if (!isOpen(s) || !Number.isSafeInteger(to) || to <= s.now) return s;
  const end = deadlineOf(s.plan);
  const ready = end - 5;
  const now = Math.min(to, end);
  const result: Session = { ...s, now, checks: [...s.checks], events: [...s.events] };
  if (s.inFlight) {
    completeCheck(result, finishRunning(s, s.inFlight));
    delete result.inFlight;
  }
  for (
    let at = nextSlot(s.now, s.plan.frequency);
    at <= now && at < end;
    at += s.plan.frequency * 60
  ) {
    completeCheck(result, { ...sample(s, at), rule: currentRule(s) });
  }
  // The deadline belongs to the accepted work, independently of periodic checks.
  if (s.now < ready && now >= ready) {
    result.report = "ready";
    result.events.push({ at: ready, text: "晨报已生成，附检查记录与覆盖情况" });
  }
  if (now === end) {
    result.status = "completed";
    if (issue === "failed") {
      result.deliveryIssue = issue;
      return record(result, "托管到期，工作台送达失败，报告已保留");
    }
    result.report = "delivered";
    result.events.push({ at: end, text: "晨报已送达本页，托管到期结束" });
  }
  return result;
}

function record(s: Session, text: string): Session {
  return { ...s, events: [...s.events, { at: s.now, text }] };
}

export function pause(s: Session): Session {
  if (s.status !== "active") return s;
  return {
    ...record(s, `已暂停检查，${timeLabel(deadlineOf(s.plan))} 仍交报告`),
    status: "paused",
  };
}

export function resume(s: Session): Session {
  if (s.status !== "paused") return s;
  return { ...record(s, "已恢复，跳过的时段不补查"), status: "active" };
}

export function finish(s: Session): Session {
  if (!isOpen(s)) return s;
  if (s.inFlight) {
    return {
      ...record(s, "已停止后续检查和交付，正在申请取消本期检查"),
      status: "ended",
      report: "cancelled",
      cancellation: "requested",
    };
  }
  return {
    ...record(s, "已提前结束，无在途检查，保留已有记录"),
    status: "ended",
    report: s.report === "ready" ? "ready" : "cancelled",
  };
}

export function receiveCancellation(s: Session, outcome: "finished" | "cancelled"): Session {
  if (s.cancellation !== "requested" || !s.inFlight) return s;
  const result: Session = { ...s, cancellation: outcome, checks: [...s.checks] };
  delete result.inFlight;
  if (outcome === "cancelled") return record(result, "本期检查已取消，未产生新结果");
  const check = finishRunning(s, s.inFlight);
  result.checks.push(check);
  return record(result, "取消未赶上，本期检查已完成，结果已保留");
}

export function summarize(s: Session): Session {
  if (
    s.status !== "ended" ||
    s.report !== "cancelled" ||
    s.summary ||
    s.cancellation === "requested"
  )
    return s;
  return { ...record(s, "已按需生成结案摘要"), summary: true };
}

export function retryDelivery(s: Session): Session {
  if (!s.deliveryIssue) return s;
  const deliveredAt = s.now + RETRY_DELAY;
  const result: Session = { ...s, now: deliveredAt, deliveredAt, report: "delivered" };
  delete result.deliveryIssue;
  return record(result, "已补交原报告，未重新检查");
}

export function changeFrequency(s: Session, frequency: Plan["frequency"]): Session {
  if (!isOpen(s) || frequency === s.plan.frequency) return s;
  const ruleVersion = (s.ruleVersion ?? 1) + 1;
  return {
    ...record(s, `规则 v${ruleVersion} · 后续每 ${frequency} 小时检查一次，不补查`),
    ruleVersion,
    plan: { ...s.plan, frequency },
  };
}

const answers: Record<Answer, string> = {
  approved: "已同意本次摘要，模拟发送给小林",
  rejected: "已拒绝这次外发，摘要未发送",
  returned: "已退回这版摘要，等待修改，未发送",
};

export function decide(s: Session, answer: Answer): Session {
  if (!awaitingDecision(s)) return s;
  if (s.draftVersion && answer === "returned") return s;
  return {
    ...s,
    decision: answer,
    events: [...s.events, { at: s.now, text: answers[answer], draft: s.draftVersion ?? 1 }],
  };
}

export function reviseDraft(s: Session): Session {
  if (!isOpen(s) || s.decision !== "returned") return s;
  return {
    ...s,
    draftVersion: 2,
    decision: "pending",
    events: [...s.events, { at: s.now, text: "摘要 v2 已精简，重新申请授权", draft: 2 }],
  };
}

export function draftText(finding: Check, version: 1 | 2 = 1): string {
  return version === 2 ? finding.title : finding.title + " " + finding.detail;
}
