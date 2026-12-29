import { useSyncExternalStore } from "react";
import { z } from "zod";
import { previewAttentions, type PreviewAttention, type PreviewTask } from "./fixture-data";

const key = "omm-preview-decisions-v1";
export const audienceLimit = 500;
const decisions = z.object({
  "market-research": z.enum(["approved", "rejected"]).optional(),
  "brand-direction": z.string().trim().min(1).max(audienceLimit).optional(),
});

function snapshot() {
  try {
    return sessionStorage.getItem(key) ?? "{}";
  } catch {
    return null;
  }
}

function read() {
  try {
    return decisions.parse(JSON.parse(snapshot() ?? "null"));
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(key, onChange);
  return () => window.removeEventListener(key, onChange);
}

// Keep the source task and sidebar in sync within this preview tab.
export function useDecisionUpdates() {
  useSyncExternalStore(subscribe, snapshot, () => "{}");
}

export function decisionReceipt(taskId: string): string | null {
  const state = read();
  if (taskId === "market-research" && state?.[taskId]) {
    return state[taskId] === "approved"
      ? "已批准向合作伙伴小林分享一次摘要摘录。仅作演示，未实际发送。"
      : "已拒绝本次分享。摘要仍为私有，市场研究继续。";
  }
  if (taskId === "brand-direction" && state?.[taskId]) {
    return "已补充目标受众示例：" + state[taskId];
  }
  return null;
}

export function pendingDecisions(): readonly PreviewAttention[] {
  return previewAttentions.filter(({ taskId }) => decisionReceipt(taskId) === null);
}

export function taskWithDecision(task: PreviewTask): PreviewTask {
  if (task.id !== "brand-direction" || !decisionReceipt(task.id)) return task;
  return {
    ...task,
    status: "requested",
    update: "已补充资料（演示）",
    description: "已收到目标受众示例，下一版等待开始。",
    next: "等待整理下一版品牌叙事",
  };
}

export type Decision =
  | { taskId: "market-research"; choice: "approved" | "rejected" }
  | { taskId: "brand-direction"; choice: string };

export function recordDecision({ taskId, choice }: Decision): boolean {
  const current = read();
  if (!current || current[taskId]) return false;
  try {
    const next = decisions.parse({ ...current, [taskId]: choice });
    sessionStorage.setItem(key, JSON.stringify(next));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(key));
  return true;
}
