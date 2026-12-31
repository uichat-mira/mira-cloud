import { z } from "zod";
export const timeFields = {
  timing: z.enum(["soon", "overnight", "once", "pending"]),
  deadline: z.int().positive().max(8640000000000000).nullable(),
  intervalHours: z.union([z.literal(1), z.literal(2)]).default(1),
};

export function consistent(t: Timing) {
  if (t.timing !== "overnight" && t.intervalHours !== 1) return false;
  if (t.timing === "pending" || t.timing === "soon") return t.deadline === null;
  return t.deadline !== null && (t.timing !== "overnight" || t.deadline % 86400000 === 3600000);
}
const minute = 60000;
const day = 1440 * minute;
const offset = 8 * 60 * minute;
const digit = "零一二三四五六七八九";
function count(s: string) {
  if (/^\d+$/.test(s)) return Number(s);
  const parts = s.replaceAll("两", "二").split("十");
  if (parts.length === 1) return Number(Array.from(parts[0]!, (c) => digit.indexOf(c)).join(""));
  if (parts.length !== 2) return NaN;
  return (parts[0] ? digit.indexOf(parts[0]) : 1) * 10 + (parts[1] ? digit.indexOf(parts[1]) : 0);
}
type Timing = {
  timing: "soon" | "overnight" | "once" | "pending";
  deadline: number | null;
  intervalHours: 1 | 2;
};
// Shanghai calendar arithmetic belongs to the host. A provider never supplies an epoch.
export function schedule(words: string, now: number, previous?: Timing, reply?: string): Timing {
  if (!previous || !reply) return parseTime(words, now);
  // A content edit must never move a manually selected date or cadence.
  const changedTime =
    /分钟后|小时后|明天|今天|明早|今晚|明晚|明日|后天|每天|每周|每日|工作日|时间|[一二三四五六七八九十两零\d]点|\d[：:]\d/.test(
      reply,
    );
  const changedInterval = /每隔?.{0,4}小时/.test(reply);
  const { timing, deadline, intervalHours } = previous;
  if (!changedTime && !changedInterval) return { timing, deadline, intervalHours };
  const revised = parseTime(reply, now);
  if (
    !changedTime &&
    timing === "overnight" &&
    changedInterval &&
    /每隔?\s*[一二两12]?\s*个?小时/.test(reply)
  )
    return { timing, deadline, intervalHours: /[二两2]\s*个?小时/.test(reply) ? 2 : 1 };
  if (revised.timing === "overnight" && !changedInterval && timing === "overnight")
    revised.intervalHours = intervalHours;
  return revised;
}
function parseTime(words: string, now: number): Timing {
  const pending: Timing = { timing: "pending", deadline: null, intervalHours: 1 };
  const base = Math.floor((now + offset) / day) * day - offset;
  const interval = /每(?:隔)?\s*(两|二|2)\s*(?:个)?小时/.test(words) ? 2 : 1;
  if (/每[天周月日]|工作日|每隔?\s*[三四五六七八九3-9]\s*个?小时/.test(words)) return pending;
  for (const line of words.split("\n").reverse()) {
    const relative =
      /(?<![\d一二三四五六七八九十两])(\d{1,4}|[一二三四五六七八九十两]{1,3})\s*(分钟|小时)后/u.exec(
        line,
      );
    if (relative) {
      const mins = count(relative[1]!) * (relative[2] === "分钟" ? 1 : 60);
      if (mins === 2) return { timing: "soon", intervalHours: 1, deadline: null };
      if (mins > 0 && mins <= 1440)
        return {
          timing: "once",
          intervalHours: 1,
          deadline: Math.ceil((now + mins * minute) / minute) * minute,
        };
      return pending;
    }
    const match = Array.from(
      line.matchAll(
        /(明天|明日|明早|明晚|次日|后天|今日|今天|今晚|今早)?\s*(早上|上午|下午|晚上|中午|凌晨)?\s*([零一二三四五六七八九十两]{1,3}|\d{1,2})(?:[：:](\d{2})|点(?:(半)|([一二三四五六七八九十零]{1,3}|\d{1,2})分?)?)/gu,
      ),
    ).at(-1);
    if (!match) continue;
    const [, date, period, h, mm, half, m] = match;
    if (!date && !period && !/明早|明天|明晚|今晚|今天|后天/.test(line)) return pending;
    let hour = count(h!);
    const minutes = half ? 30 : mm ? Number(mm) : m ? count(m) : 0;
    if (!Number.isFinite(hour + minutes) || hour < 0 || hour >= 24 || minutes < 0 || minutes >= 60)
      return pending;
    if (
      (period === "下午" ||
        period === "晚上" ||
        date?.includes("晚") ||
        (period === "中午" && hour < 6)) &&
      hour < 12
    )
      hour += 12;
    if (period === "凌晨" && hour === 12) hour = 0;
    const shift =
      date === "后天"
        ? 2
        : date?.startsWith("明") || date === "次日" || (!date && /明早|明天|明晚/.test(line))
          ? 1
          : 0;
    const deadline = base + shift * day + (hour * 60 + minutes) * minute;
    if (deadline <= now) return pending;
    const morning = shift === 1 && hour === 9 && minutes === 0;
    return {
      timing: morning ? "overnight" : "once",
      deadline,
      intervalHours: morning ? interval : 1,
    };
  }
  return pending;
}
