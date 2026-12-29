import type { DelegationScenario, DelegationStage } from "./delegation-fixtures";
import type { DelegationDraft } from "./delegation-document";
import { DEADLINE, FIRST, timeLabel, type Plan } from "./overnight-model";

export const revisionNote = "这是一段预设演示修订：先核实资料来源，区分已知事实和待确认的事项。";
export const overnightPath = "/new/overnight";
export const nightDraftKey = "mira-cloud-night-draft-v1";
export const nightRunKey = "mira-cloud-night-run-v1";

export const overnight: DelegationScenario = {
  id: "overnight",
  label: "今晚交代，明早九点收报告",
  title: "AI 行业晨报",
  tagline: "今晚交代，明早九点收报告",
  intent:
    "今晚 22:00 起，每小时帮我看一次 AI 行业动态，重点关注独立开发者。有重要变化才提醒我。明早 09:00 给我一份报告，列出来源和没查到的部分。只读公开资料，不外发。",
  text: "只看公开的一手资料。遇到值得关注的新产品，说明它改变了什么、对谁有用。",
  initialConfig: { makers: true, frequency: "1h", allowDraft: true },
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
      ],
      note: "演示使用虚构的「晴窗」产品与社区。",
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
            { value: "1h", label: "每小时一次" },
            { value: "6h", label: "每 6 小时一次" },
            { value: "24h", label: "每天一次" },
          ],
        },
      ],
      note: "09:00 只交报告，不再起新一轮。",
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
  return frequency === 1 ? "每小时" : frequency === 6 ? "每 6 小时" : "每天";
}

export function coverage(frequency: Plan["frequency"]) {
  const count = Math.ceil((DEADLINE - FIRST) / (frequency * 60));
  const last = FIRST / 60 + (count - 1) * frequency;
  return { count, last: (last < 24 ? "今晚 " : "明早 ") + timeLabel(last * 60) };
}

// Only recognize explicit intervals. An uncertain preference stays unconfirmed.
export function intervalFromText(text: string) {
  const units = [
    ["1h", /每(?:隔)?(?:一|1|一个|1个)?小时|每60分钟|一小时一次/],
    ["6h", /每(?:隔)?(?:六|6)个?小时|(?:六|6)小时一次/],
    ["24h", /每天|每日|每24个?小时/],
    ["weekly", /每周|每星期/],
  ] as const;
  const matches = units.filter(([, pattern]) => pattern.test(text.replace(/\s+/g, "")));
  return matches.length === 1 ? matches[0]?.[0] : undefined;
}

export function frequencyOf(value: unknown) {
  return value === "1h" ? 1 : value === "6h" ? 6 : value === "24h" ? 24 : null;
}

export function nightSummary(stage: DelegationStage, config: Record<string, unknown>) {
  if (stage === 0)
    return config["makers"]
      ? "跟踪 AI 产品更新和独立开发者社区。"
      : "只跟踪 AI 产品更新，不看开发者社区。";
  if (stage === 1) {
    const frequency = frequencyOf(config["frequency"]);
    if (!frequency) return "检查频率待确认。";
    const { last, count } = coverage(frequency);
    return cadence(frequency) + "检查一次，预计 " + count + " 次。建议最后一次在" + last + "。";
  }
  return (
    "明早 09:00 在工作台交给我。" +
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
  if (!frequency || typeof makers !== "boolean" || typeof allowDraft !== "boolean") return null;
  return { frequency, makers, allowDraft, subject: overnight.title };
}
