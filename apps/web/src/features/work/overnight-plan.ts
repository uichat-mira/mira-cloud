import { demoKeys } from "./demo-storage";
import type { DelegationScenario, DelegationStage } from "./delegation-fixtures";
import type { DelegationDraft } from "./delegation-document";
import { DEADLINE, DEADLINES, FREQUENCIES, FIRST, timeLabel, type Plan } from "./overnight-model";

export const revisionNote = "这是一段预设演示修订：先核实资料来源，区分已知事实和待确认的事项。";
export const overnightPath = "/new/overnight";
export const nightDraftKey = demoKeys.nightDraft;
export const nightRunKey = demoKeys.nightRun;

export const overnight: DelegationScenario = {
  id: "overnight",
  label: "今晚交代，明早九点收报告",
  title: "AI 行业晨报",
  tagline: "今晚交代，明早九点收报告",
  intent:
    "今晚 22:00 起，每小时帮我看一次 AI 行业动态，重点关注独立开发者。有重要变化才提醒我。明早 09:00 给我一份报告，列出来源和没查到的部分。只读公开资料，不外发。",
  text: "只看公开的一手资料。遇到值得关注的新产品，说明它改变了什么、对谁有用。",
  initialConfig: {
    makers: true,
    opensource: false,
    frequency: "1h",
    deadline: timeLabel(DEADLINE),
    allowDraft: true,
  },
  stages: ["关注范围", "检查节奏", "交付与边界"],
  sections: [
    {
      description: "选择要看的来源",
      fields: [
        {
          kind: "toggle",
          id: "makers",
          label: "关注独立开发者",
          description: "同时查看公开的开发者社区。",
        },
        {
          kind: "toggle",
          id: "opensource",
          label: "改看开源工具",
          description: "主线从 AI 产品更新改为开源工具发布记录。",
        },
      ],
      note: "产品、工具与社区动态均为演示样例。",
    },
    {
      description: "今晚 22:00 起，按上海时间检查。只有重要变化才在本页提醒。",
      fields: [
        {
          kind: "choice",
          id: "frequency",
          label: "检查频率",
          options: [
            { value: "pending", label: "待确认" },
            ...FREQUENCIES.map((f) => ({ value: f + "h", label: cadence(f) + "一次" })),
          ],
        },
        {
          kind: "choice",
          id: "deadline",
          label: "明早交付",
          options: [
            { value: "pending", label: "待确认" },
            ...DEADLINES.map((t) => ({ value: timeLabel(t), label: timeLabel(t) })),
          ],
        },
      ],
      note: "交付时只交报告，不再开启新一轮检查。",
    },
    {
      description: "早报会列出结论、来源和未覆盖时段。",
      fields: [
        {
          kind: "toggle",
          id: "allowDraft",
          label: "演示一次外发申请",
          description: "只准备摘要。每次发送都要单独问我，演示不会真的发出。",
        },
      ],
      note: "报告只交给我，留在私人工作台。",
    },
  ],
};

export function cadence(frequency: Plan["frequency"]) {
  return frequency === 1 ? "每小时" : frequency === 24 ? "每天" : "每 " + frequency + " 小时";
}

export function coverage(frequency: Plan["frequency"], deadline: number = DEADLINE) {
  const count = Math.ceil((deadline - FIRST) / (frequency * 60));
  const last = FIRST / 60 + (count - 1) * frequency;
  return { count, last: (last < 24 ? "今晚 " : "明早 ") + timeLabel(last * 60) };
}

// Only recognize explicit intervals. An uncertain preference stays unconfirmed.
export function intervalFromText(text: string, night = false) {
  const units = [
    ["1h", /每(?:隔)?(?:一|1|一个|1个)?小时|每60分钟|(?:^|[^0-9十])(?:一|1)个?小时一次/],
    ["2h", /每(?:隔)?(?:两|二|2)个?小时|(?:^|[^0-9十])(?:两|二|2)个?小时一次/],
    ["3h", /每(?:隔)?(?:三|3)个?小时|(?:^|[^0-9十])(?:三|3)个?小时一次/],
    ["6h", /每(?:隔)?(?:六|6)个?小时|(?:^|[^0-9十])(?:六|6)个?小时一次/],
    ["24h", /每天|每日|每24个?小时/],
    ["weekly", /每周|每星期/],
  ] as const;
  const normalized = text.replace(/\s+/g, "");
  const matches = units.filter(([, pattern]) => pattern.test(normalized));
  const value = matches.length === 1 ? matches[0]?.[0] : undefined;
  if (!night && (value === "2h" || value === "3h")) return undefined;
  return value;
}

export function frequencyOf(value: unknown) {
  return FREQUENCIES.find((f) => f + "h" === value) ?? null;
}

function deliveryTime(value: unknown) {
  if (value === undefined) return DEADLINE;
  return DEADLINES.find((t) => timeLabel(t) === value);
}

export function deadlineFromText(text: string): string | undefined {
  const values = new Set<string>();
  const normalized = text.replace(/\s+/g, "").replaceAll("：", ":");
  // Keep the nightly start time out of the delivery clock. Ambiguity requires a choice.
  const clock =
    /(今晚|晚上|明早|明晨|明天|明日|次日|早上|上午|清晨)?(\d+|[零一二三四五六七八九十两]+)(点(?:钟|半|[\d零一二三四五六七八九十两]+分?)?|时(?!间)|:\d+)/g;
  for (const [, marker, hour, unit] of normalized.matchAll(clock)) {
    if (!hour || !unit) continue;
    const h = hour === "八" ? 8 : hour === "九" ? 9 : hour === "十" ? 10 : Number(hour);
    if (marker === "今晚" || marker === "晚上" || (!marker && h === 22)) continue;
    const value = DEADLINES.find((t) => t === (h + 24) * 60);
    if (!value || !["点", "点钟", "时", ":00"].includes(unit)) return "pending";
    values.add(timeLabel(value));
  }
  if (values.size > 1) return "pending";
  return values.values().next().value;
}

export function nightSummary(stage: DelegationStage, config: Record<string, unknown>) {
  if (stage === 0) {
    if (config["opensource"])
      return config["makers"]
        ? "跟踪开源工具发布和独立开发者社区。"
        : "只跟踪开源工具发布，不看开发者社区。";
    return config["makers"]
      ? "跟踪 AI 产品更新和独立开发者社区。"
      : "只跟踪 AI 产品更新，不看开发者社区。";
  }
  const deadline = deliveryTime(config["deadline"]);
  if (!deadline) return "交付时间待确认。";
  if (stage === 1) {
    const frequency = frequencyOf(config["frequency"]);
    if (!frequency) return "检查频率待确认。";
    const { last, count } = coverage(frequency, deadline);
    return cadence(frequency) + "检查一次，预计 " + count + " 次。建议最后一次在" + last + "。";
  }
  return (
    "明早 " +
    timeLabel(deadline) +
    " 在工作台交给我。" +
    (config["allowDraft"] ? "允许准备草稿，未经单次批准不得外发。" : "不准备外发草稿，不外发。")
  );
}

// Read each field only from the stage which owns it. Cached projections
// on subsequent stages never override a previously accepted choice.
export function nightPlan(draft: DelegationDraft): Plan | null {
  const [goal, schedule, delivery] = draft.stages;
  const frequency = frequencyOf(schedule.config["frequency"]);
  const makers = goal.config["makers"];
  const allowDraft = delivery.config["allowDraft"];
  const opensource = goal.config["opensource"] ?? false;
  const deadline = deliveryTime(schedule.config["deadline"]);
  if (
    !frequency ||
    !deadline ||
    typeof makers !== "boolean" ||
    typeof opensource !== "boolean" ||
    typeof allowDraft !== "boolean"
  )
    return null;
  const subject = opensource ? "开源工具晨报" : makers ? overnight.title : "AI 产品晨报";
  return { frequency, makers, opensource, deadline, allowDraft, subject };
}
