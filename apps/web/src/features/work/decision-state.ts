import { demoKeys } from "./demo-storage";
import { useMemo, useSyncExternalStore } from "react";
import { z } from "zod";
import {
  previewAttentions,
  previewTasks,
  type PreviewAttention,
  type PreviewTask,
} from "./fixture-data";

const key = demoKeys.decisions;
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

function read(raw = snapshot()) {
  try {
    return decisions.parse(JSON.parse(raw ?? "null"));
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(key, onChange);
  return () => window.removeEventListener(key, onChange);
}

// A damaged receipt is neither a fresh request nor a completed decision.
// Derive the sidebar, work list and counts from the same snapshot.
export const decisionError = "无法读取处理记录。已保留原记录，请检查浏览器存储后刷新。";
const emptySnapshot = () => "{}";
export function useDecisions(active = true) {
  const raw = useSyncExternalStore(subscribe, active ? snapshot : emptySnapshot, emptySnapshot);
  return useMemo(() => {
    const state = read(raw);
    return {
      tasks: active ? previewTasks.map((task) => taskWithDecision(task, state)) : [],
      pending: active ? pendingDecisions(state) : [],
    };
  }, [raw, active]);
}
export type DecisionView = ReturnType<typeof useDecisions>;

export function decisionReceipt(taskId: string, state = read()): string | null | undefined {
  if (!state) return undefined;
  if (taskId === "market-research" && state[taskId]) {
    return state[taskId] === "approved"
      ? "已批准向合作伙伴小林分享一次摘要摘录。仅作演示，未实际发送。"
      : "已拒绝本次分享。摘要仍为私有，市场研究继续。";
  }
  if (taskId === "brand-direction" && state[taskId]) {
    return "已补充目标受众示例：" + state[taskId];
  }
  return null;
}

export function pendingDecisions(state = read()): readonly PreviewAttention[] | null {
  if (!state) return null;
  return previewAttentions.filter(({ taskId }) => decisionReceipt(taskId, state) === null);
}

export type DecisionTask = PreviewTask & { receipt: ReturnType<typeof decisionReceipt> };

function taskWithDecision(task: PreviewTask, state: ReturnType<typeof read>): DecisionTask {
  const receipt = decisionReceipt(task.id, state);
  if (task.id !== "brand-direction" || !receipt) return { ...task, receipt };
  return {
    ...task,
    receipt,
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
