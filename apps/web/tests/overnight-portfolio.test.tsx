// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { PrototypeApp } from "../src/pages/workspace";
import {
  acceptDocumentStage,
  createDelegationDraft,
} from "../src/features/work/delegation-document";
import { readJobs, saveReviewedJob, updateJob } from "../src/features/work/night/jobs";
import { acceptTogether, quickDraft, restore } from "../src/features/work/night/record";
import { nightRunKey } from "../src/features/work/overnight-plan";

async function open(path = "/") {
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <PrototypeApp />
    </MemoryRouter>,
  );
  await screen.findByRole("main");
  return view;
}
function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}
function fill(name: string, value: string) {
  fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it("requires a focus and a fresh agreement for changed instructions even with an exact cadence", async () => {
  const intent = "今晚每小时只看开源工具，明早九点交报告";
  expect(acceptTogether(quickDraft(intent), true)).toBeNull();
  await open();
  click("修改交代原话");
  fill("交代原话", intent);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "看看安排" }));
  const submit = () => screen.getByRole("button", { name: "交给 Mira" });
  expect(submit()).toBeDisabled();
  click(/演示 ·/);
  expect(screen.queryByText("预览次日晨报")).toBeNull();
  fireEvent.keyDown(window, { key: "Escape" });
  click("调整安排");
  expect(screen.getByRole("button", { name: "确认安排" })).toBeDisabled();
  click("开源工具");
  click("确认安排");
  expect(submit()).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /核对原话/ }));
  expect(submit()).toBeEnabled();
  click("调整安排");
  click("每 2 小时");
  click("确认安排");
  expect(submit()).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /核对原话/ }));
  click("交给 Mira");
  expect(restore()?.session?.plan).toMatchObject({ frequency: 2, opensource: true, makers: false });
});

it("projects source decisions back on the workbench", async () => {
  await open();
  click("2 件事等你处理");
  fireEvent.click(screen.getByRole("link", { name: /研究摘要，等待你的确认/ }));
  await act(() => vi.dynamicImportSettled());
  fireEvent.click(await screen.findByRole("button", { name: "拒绝本次分享" }));
  fireEvent.click(screen.getByRole("link", { name: "返回工作台" }));
  expect(await screen.findByRole("button", { name: "1 件事等你处理" })).toBeInTheDocument();
  click("1 件事等你处理");
  expect(screen.queryByText(/研究摘要，等待你的确认/)).toBeNull();
  expect(screen.getByRole("link", { name: /品牌方向还缺/ })).toBeInTheDocument();
});

it("retries delivery without a second run, then delegates a frozen excerpt independently", async () => {
  await open();
  click("看看安排");
  click("交给 Mira");
  click(/演示 ·/);
  click(/模拟送达失败/);
  expect(restore()?.session?.deliveryIssue).toBe("failed");
  const checks = restore()?.session?.checks;
  click("重试送达");
  expect(restore()?.session?.checks).toEqual(checks);
  const original = sessionStorage.getItem(nightRunKey);
  click("基于晨报再交代");
  expect(screen.getByRole("dialog")).toHaveTextContent("AI 行业晨报 · v1");
  expect(screen.getByRole("dialog")).toHaveTextContent("06:00 · 部分完成");
  fill("你想让我做什么？", "接着核对这份资料");
  click("每周");
  click("核对安排");
  click("确认并交代");
  expect(readJobs()[0]).toMatchObject({
    recurring: true,
    source: { version: "v1", title: "AI 行业晨报" },
  });
  click("演示开始执行");
  click("演示本轮完成");
  click("演示下次检查");
  click("演示本轮完成");
  fireEvent.change(screen.getByRole("combobox", { name: "成果版本" }), { target: { value: "v1" } });
  click("基于这版再交代");
  expect(screen.getByRole("dialog")).toHaveTextContent("接着核对这份资料 · v1");
  click("取消");
  expect(readJobs()).toHaveLength(1);
  expect(sessionStorage.getItem(nightRunKey)).toBe(original);
});

it("keeps the draft on a failed save and offers new work even when showing only results", async () => {
  await open("/?night=archive");
  expect(screen.queryByText("手头的事")).toBeNull();
  click("交代新工作");
  fill("你想让我做什么？", "再核查一份资料");
  click("核对安排");
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw Error("quota");
  });
  click("确认并交代");
  expect(screen.getByRole("alert")).toHaveTextContent("未能保存");
  expect(readJobs()).toHaveLength(0);
  click("确认并交代");
  click("演示开始执行");
  click("演示本轮完成");
  expect(readJobs()[0]?.state).toBe("done");
  click("我的委托");
  expect(screen.getByRole("link", { name: /再核查一份资料/ })).toBeInTheDocument();
});

it("preserves every accepted version, previous outputs and identity when a review is amended", () => {
  let draft = createDelegationDraft("radar");
  for (const stage of [0, 1, 2] as const) draft = acceptDocumentStage(draft, stage);
  const jobId = saveReviewedJob(draft);
  const [job] = readJobs();
  if (!job) throw Error("Missing accepted work");
  const [started] = updateJob(job, "start");
  if (!started) throw Error("Missing run");
  updateJob(started, "finish");
  expect(saveReviewedJob({ ...draft, jobId })).toBe(jobId);
  expect(readJobs()).toHaveLength(1);
  expect(readJobs()[0]?.reviews).toHaveLength(2);
  expect(readJobs()[0]?.outputs).toHaveLength(1);
});

it("rolls back the new work when saving its accepted draft fails second", () => {
  let draft = createDelegationDraft("radar");
  for (const stage of [0, 1, 2] as const) draft = acceptDocumentStage(draft, stage);
  const set = Storage.prototype.setItem;
  const write = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementationOnce(function (this: Storage, key, value) {
      set.call(this, key, value);
    })
    .mockImplementationOnce(() => {
      throw Error("quota");
    });
  expect(() => saveReviewedJob(draft)).toThrow("quota");
  expect(readJobs()).toHaveLength(0);
  write.mockRestore();
  saveReviewedJob(draft);
  expect(readJobs()).toHaveLength(1);
});

it("keeps the same navigation across a result, its version and its source work", async () => {
  await open("/?night=library");
  fireEvent.click(screen.getByRole("link", { name: /市场机会研究摘要/ }));
  fireEvent.click(await screen.findByRole("link", { name: "查看版本记录" }));
  fireEvent.click(screen.getByRole("link", { name: "查看成果来源" }));
  fireEvent.click(screen.getByRole("link", { name: "东南亚市场进入研究" }));
  expect(screen.getByRole("region", { name: "需要你处理" })).toBeInTheDocument();
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "底部导航" })).getByRole("button", {
      name: "成果",
    }),
  );
  expect(screen.getByRole("heading", { name: "我的成果" })).toBeInTheDocument();
});

it("keeps the first stage in detailed review when returning from the desk", async () => {
  await open();
  click("看看安排");
  click("逐阶段审阅与修订");
  // Opening the shell starts a second lazy import for the review itself.
  await act(() => vi.dynamicImportSettled());
  await screen.findByRole("main");
  await act(() => vi.dynamicImportSettled());
  await screen.findByRole("article", { name: "需求审阅画布" });
  cleanup();
  await open();
  expect(screen.queryByRole("button", { name: "看看安排" })).toBeNull();
  click("继续审阅");
  await screen.findByRole("article", { name: "需求审阅画布" });
});

it("does not invite a second submission after a successful write but failed refresh", async () => {
  await open();
  click("交代新工作");
  fill("你想让我做什么？", "核对资料");
  click("核对安排");
  const get = Storage.prototype.getItem;
  const failure = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
    this: Storage,
    key,
  ) {
    const value = get.call(this, key);
    if (value?.includes("核对资料")) throw Error("unavailable");
    return value;
  });
  click("确认并交代");
  expect(screen.queryByRole("button", { name: "确认并交代" })).toBeNull();
  failure.mockRestore();
  expect(readJobs()).toHaveLength(1);
});
