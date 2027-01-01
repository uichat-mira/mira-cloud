import type { Plan } from "./briefing.ts";
import type { Finding, Batch } from "./collection.ts";
import { validBody } from "./delivery.ts";

export type Synthesis = {
  status: "written" | "empty" | "unavailable" | "limit" | "uncertain" | "invalid" | "paused";
  model?: string;
  input?: number;
  output?: number;
  // One-based positions in the immutable list for this occurrence.
  references?: number[];
};

type Result = { synthesis: Synthesis; body?: string };
export type Synthesize = (
  plan: Plan,
  findings: readonly Finding[],
  checks: readonly Batch[],
) => Promise<Result>;

const reasons = {
  paused: "委托已暂停，未生成简报。",
  empty: "没有可供引用的资料，未生成简报。",
  unavailable: "模型暂不可用或设置已变更，仅交付资料清单。",
  limit: "已达到用量限制，未生成简报。",
  uncertain: "交付前未能确认生成结果，仅交付资料清单。",
  invalid: "生成内容或引用未通过核对，仅交付资料清单。",
};

// Only a validated draft can replace the saved fallback. Keep the actual
// coverage outside generated text, even when the model reports full coverage.
export function compose(result: Result, count: number, coverage: string) {
  const { body, synthesis } = result;
  const { status, references, ...usage } = synthesis;
  if (
    status === "written" &&
    body &&
    body.isWellFormed() &&
    validBody(body) &&
    references?.length &&
    references.every((n) => Number.isSafeInteger(n) && n >= 1 && n <= count)
  ) {
    const combined = body + "\n\n" + coverage;
    if (validBody(combined)) return { synthesis, body: combined };
  }
  const reason = status === "written" ? "invalid" : status;
  return { synthesis: { ...usage, status: reason }, body: reasons[reason] + "\n\n" + coverage };
}
