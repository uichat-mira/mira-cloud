import type { Plan } from "./briefing.ts";

export type Selection = {
  appId: string;
  serviceId: string;
  stamp: string;
  tool: "guanlan_news_recent" | "whoyou_mail_search" | "list_devices";
  query: string;
};
export function isSelection(v: unknown): v is Selection {
  return (
    !!v &&
    typeof v === "object" &&
    "appId" in v &&
    typeof v.appId === "string" &&
    "serviceId" in v &&
    typeof v.serviceId === "string" &&
    "stamp" in v &&
    typeof v.stamp === "string" &&
    "tool" in v &&
    (v.tool === "guanlan_news_recent" ||
      v.tool === "whoyou_mail_search" ||
      v.tool === "list_devices") &&
    "query" in v &&
    typeof v.query === "string"
  );
}
export type Evidence = {
  id: string;
  title: string;
  detail: string;
  source: string;
  url: string | null;
  publishedAt: number | null;
};
export type Finding = Evidence & { observedAt: number; change: "added" | "updated" };
export type ReadResult = { items: Evidence[]; partial: boolean } | "revoked" | "failed";
export type Collect = (plan: Plan) => Promise<ReadResult>;
export type Batch = {
  at: number;
  observedAt: number | null;
  result: "checked" | "paused" | "missed" | "failed";
  added?: number;
  updated?: number;
  partial?: boolean;
};

// Short runs demonstrate two independent wakes. Normal runs use the same
// 22:00–08:00 slots as the overnight host, including gaps and pauses.
export function windows(due: number, short: boolean, interval: number, brief = false) {
  const times = short
    ? [due - 117000, due - 57000]
    : Array.from({ length: 10 / interval + 1 }, (_, i) => due - (11 - i * interval) * 3600000);
  return {
    times,
    tolerance: short ? 50000 : 300000,
    prepare: due - (short ? (brief ? 35000 : 5000) : 300000),
  };
}

export function mergeEvidence(
  existing: Finding[],
  batch: Batch,
  result: Exclude<ReadResult, string>,
  at: number,
) {
  const seen = new Map(existing.map((x) => [x.id, x]));
  let added = 0,
    updated = 0,
    partial = result.partial;
  for (const item of result.items) {
    const prev = seen.get(item.id);
    if (
      prev &&
      prev.title === item.title &&
      prev.detail === item.detail &&
      prev.url === item.url &&
      prev.source === item.source &&
      prev.publishedAt === item.publishedAt
    )
      continue;
    if (existing.length >= 48) {
      partial = true;
      break;
    }
    const record: Finding = { ...item, observedAt: at, change: prev ? "updated" : "added" };
    existing.push(record);
    seen.set(item.id, record);
    if (prev) updated++;
    else added++;
  }
  Object.assign(batch, { added, updated, partial });
}

export function receipt(items: Finding[], checks: Batch[], selection: Selection) {
  const ok = checks.filter((c) => c.result === "checked").length;
  const gaps = checks.filter((c) => c.result !== "checked" || c.partial).length;
  const added = items.filter((i) => i.change === "added").length;
  const lines = [
    "资料采集记录 · " + selection.serviceId,
    selection.query ? "筛选词 · " + selection.query : "范围 · 已确认的只读来源",
    `计划 ${checks.length} 次，成功读取 ${ok} 次。新增 ${added} 条，更新 ${items.length - added} 条。`,
    gaps
      ? `有 ${gaps} 次未覆盖或只读取了部分内容，请查看执行记录。`
      : "仅覆盖来源本次返回的可见范围。",
  ];
  if (!items.length)
    lines.push(ok ? "本次未采集到匹配的资料。" : "未能获取资料，无法判断是否有新内容。");
  return lines.join("\n");
}
