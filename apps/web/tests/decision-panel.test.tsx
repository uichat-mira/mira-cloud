// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceShell } from "../src/features/work/workspace-view";
import {
  decisionReceipt,
  pendingDecisions,
  recordDecision,
} from "../src/features/work/decision-state";

function openWorkspace(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WorkspaceShell />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe("source task decisions", () => {
  it("requires a second review, allows cancellation and removes only the approved request", () => {
    openWorkspace("/attention");
    fireEvent.click(screen.getByRole("link", { name: /研究摘要，等待你的确认/ }));
    expect(pendingDecisions()).toHaveLength(2);
    const panel = within(screen.getByRole("region", { name: "需要你处理" }));
    expect(panel.getByText(/不含原始资料/)).toHaveTextContent("无费用");
    fireEvent.click(panel.getByRole("button", { name: "审阅并批准" }));
    fireEvent.click(panel.getByRole("button", { name: "取消" }));
    expect(decisionReceipt("market-research")).toBeNull();
    fireEvent.click(panel.getByRole("button", { name: "审阅并批准" }));
    fireEvent.click(panel.getByRole("button", { name: "确认批准本次分享" }));
    expect(screen.getByRole("region", { name: "处理记录" })).toHaveTextContent("未实际发送");
    expect(recordDecision({ taskId: "market-research", choice: "rejected" })).toBe(false);
    fireEvent.click(screen.getByRole("link", { name: "返回工作台" }));
    expect(screen.getByText("有 1 件事需要你处理，3 件工作在手边。")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /品牌方向还缺一份参考资料/ })).toBeInTheDocument();
    expect(screen.queryByText(/研究摘要，等待你的确认/)).toBeNull();
  });

  it("retains rejection and submitted material when revisiting, without inventing a running task", () => {
    openWorkspace("/tasks/market-research");
    fireEvent.click(screen.getByRole("button", { name: "拒绝本次分享" }));
    expect(screen.getByRole("region", { name: "处理记录" })).toHaveTextContent("仍为私有");
    cleanup();
    openWorkspace("/tasks/brand-direction");
    const input = screen.getByRole("textbox", { name: "目标受众示例" });
    const submit = screen.getByRole("button", { name: "确认补充资料" });
    fireEvent.change(input, { target: { value: "   " } });
    expect(submit).toBeDisabled();
    fireEvent.change(input, { target: { value: "店".repeat(501) } });
    expect(submit).toBeDisabled();
    fireEvent.change(input, { target: { value: "  本地小店店主  " } });
    fireEvent.click(submit);
    expect(screen.getByRole("region", { name: "当前状态与下一步" })).toHaveTextContent("等待开始");
    expect(decisionReceipt("market-research")).toMatch(/拒绝/);
    cleanup();
    openWorkspace("/tasks/brand-direction");
    expect(screen.getByRole("region", { name: "处理记录" })).toHaveTextContent(
      "示例：本地小店店主",
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    cleanup();
    openWorkspace("/attention");
    expect(screen.getByRole("region", { name: "待处理列表" })).toHaveTextContent("当前没有");
  });

  it("leaves the request pending after a failed write", () => {
    openWorkspace("/tasks/market-research");
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new Error("quota");
    });
    fireEvent.click(screen.getByRole("button", { name: "拒绝本次分享" }));
    expect(screen.getByRole("alert")).toHaveTextContent("未能保存");
    expect(pendingDecisions()).toHaveLength(2);
  });

  it("shows only the matching output inside the selected execution", () => {
    openWorkspace("/tasks/market-research?view=progress");
    fireEvent.click(screen.getByRole("button", { name: "查看执行详情（2 次）" }));
    fireEvent.click(screen.getByText("R04"));
    expect(screen.getByText("执行编号 · market-r04")).toBeVisible();
    expect(screen.getByText("执行编号 · market-r03")).not.toBeVisible();
    expect(screen.getByRole("link", { name: /本次成果 · 市场机会研究摘要 v1/ })).toHaveAttribute(
      "href",
      "/artifacts/market-note",
    );
  });
});

it("does not turn an unreadable decision receipt back into another approval request", () => {
  recordDecision({ taskId: "market-research", choice: "approved" });
  const get = Storage.prototype.getItem;
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
    const value = get.call(this, key);
    return value?.includes("approved") ? "truncated" : value;
  });
  openWorkspace("/tasks/market-research");
  expect(screen.queryByRole("button", { name: "审阅并批准" })).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("无法读取处理记录");
  cleanup();
  openWorkspace("/?scenario=active");
  expect(screen.queryByText(/件事需要你处理/)).toBeNull();
  expect(screen.queryByText("当前没有需要你处理的事项。")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("无法读取处理记录");
});
