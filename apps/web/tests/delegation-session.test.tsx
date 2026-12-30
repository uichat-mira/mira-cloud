// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import DelegationPage from "../src/features/work/delegation-page";
import {
  acceptDocumentStage,
  createDelegationDraft,
  DRAFT_STORAGE_KEY,
  parseDelegationDraft,
  type DelegationDraft,
} from "../src/features/work/delegation-document";
import { readJobs } from "../src/features/work/night/jobs";
import { nightDraftKey, overnightPath } from "../src/features/work/overnight-plan";

function open(search = "") {
  return render(
    <MemoryRouter initialEntries={["/new" + search]}>
      <DelegationPage />
    </MemoryRouter>,
  );
}
function save(draft: DelegationDraft) {
  sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
}
function draft() {
  return parseDelegationDraft(sessionStorage.getItem(DRAFT_STORAGE_KEY));
}
function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}
function denied(): never {
  throw new DOMException("Storage unavailable", "SecurityError");
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it("restores without rewriting and writes the accepted receipt exactly once", () => {
  const first = acceptDocumentStage(createDelegationDraft(), 0);
  save(acceptDocumentStage(first, 1));
  const writes = vi.spyOn(Storage.prototype, "setItem");
  open();
  expect(writes).not.toHaveBeenCalled();
  click("接受并交代（演示）");
  expect(writes.mock.calls.filter(([key]) => key === DRAFT_STORAGE_KEY)).toHaveLength(1);
  expect(draft()?.jobId).toBe(readJobs()[0]?.id);
});

it("keeps the current stage when acceptance cannot be saved, and lets the same operation retry", () => {
  save(createDelegationDraft());
  open();
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(denied);
  click("接受本阶段");
  expect(screen.getByRole("combobox", { name: "关注重点" })).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("未能保存");
  expect(draft()?.acceptedCount).toBe(0);
  click("接受本阶段");
  expect(draft()?.acceptedCount).toBe(1);
});

it("does not interpret a failed restore as an empty draft or overwrite pending notes", () => {
  const pendingComment = { text: "还要核实引文", stage: 0 as const, anchor: null };
  save({ ...createDelegationDraft(), pendingComment });
  const deny = vi.spyOn(Storage.prototype, "getItem").mockImplementation(denied);
  open("?fresh=1");
  expect(screen.getByRole("alert")).toHaveTextContent("读取");
  expect(screen.queryByRole("button", { name: "整理需求草稿" })).toBeNull();
  deny.mockRestore();
  click("重试读取");
  click(/有批注草稿/);
  expect(screen.getByRole("textbox", { name: "批注整个阶段" })).toHaveValue(pendingComment.text);
});

it("keeps the final receipt visible when the fresh request cannot clear it", () => {
  let accepted = createDelegationDraft();
  for (const stage of [0, 1, 2] as const) accepted = acceptDocumentStage(accepted, stage);
  save(accepted);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(denied);
  open("?fresh=1");
  expect(screen.getByRole("alert")).toHaveTextContent("清除");
  expect(screen.getByText("三个阶段已经完成演示验收")).toBeInTheDocument();
  expect(draft()?.acceptedCount).toBe(3);
});

it("keeps a typed note in memory on a failed autosave and supports an explicit retry", () => {
  save(createDelegationDraft());
  open();
  click("批注");
  click("批注整个阶段");
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(denied);
  fireEvent.change(screen.getByRole("textbox", { name: "批注整个阶段" }), {
    target: { value: "先核实价格" },
  });
  expect(screen.getByText("会话保存失败")).toBeInTheDocument();
  expect(draft()?.pendingComment).toBeUndefined();
  click("重试保存");
  expect(draft()?.pendingComment?.text).toBe("先核实价格");
  expect(screen.queryByText("会话保存失败")).toBeNull();
});

it("requires explicit discard before replacing an unreadable document", () => {
  const previous = JSON.stringify(createDelegationDraft("overnight"));
  sessionStorage.setItem(nightDraftKey, previous);
  sessionStorage.setItem(DRAFT_STORAGE_KEY, "incomplete");
  open("?fresh=1");
  expect(screen.getByRole("alert")).toHaveTextContent("原记录已保留");
  click("放弃损坏的记录");
  click("保留记录");
  expect(sessionStorage.getItem(DRAFT_STORAGE_KEY)).toBe("incomplete");
  click("放弃损坏的记录");
  click("确认放弃");
  expect(sessionStorage.getItem(DRAFT_STORAGE_KEY)).toBeNull();
  expect(sessionStorage.getItem(nightDraftKey)).toBe(previous);
  expect(screen.getByText(/已有晨报保留在工作台/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "整理需求草稿" })).toBeDisabled();
});

it("does not discard a conflicting receipt with pending notes on a fresh navigation", () => {
  let accepted = createDelegationDraft();
  for (const stage of [0, 1, 2] as const) accepted = acceptDocumentStage(accepted, stage);
  const pendingComment = { stage: 2 as const, anchor: null, text: "请核对费用" };
  save({ ...accepted, pendingComment });
  open("?fresh=1");
  expect(screen.getByRole("alert")).toHaveTextContent("原记录已保留");
  expect(draft()?.pendingComment).toEqual(pendingComment);
});

it("marks direct overnight reviews on creation and restores without rewriting", async () => {
  const review = (
    <MemoryRouter initialEntries={[overnightPath]}>
      <DelegationPage night />
    </MemoryRouter>
  );
  const page = render(review);
  // Advance the simulated drafting delay independently of the test runner's load.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    click("整理需求草稿");
    expect(sessionStorage.getItem(nightDraftKey)).toBeNull();
    act(() => {
      vi.runOnlyPendingTimers();
    });
  } finally {
    vi.useRealTimers();
  }
  expect(parseDelegationDraft(sessionStorage.getItem(nightDraftKey))?.detailedReview).toBe(true);
  await screen.findByRole("article", { name: "需求审阅画布" });
  page.unmount();
  const writes = vi.spyOn(Storage.prototype, "setItem");
  render(review);
  expect(screen.getByRole("article", { name: "需求审阅画布" })).toBeInTheDocument();
  expect(writes).not.toHaveBeenCalled();
});

it("preserves the previous scenario after a failed replacement", () => {
  save(createDelegationDraft());
  open();
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(denied);
  click("旅行规划");
  expect(screen.getByRole("alert")).toHaveTextContent("未能保存新情境");
  expect(draft()?.scenarioId).toBe("radar");
  expect(screen.getByRole("combobox", { name: "关注重点" })).toBeInTheDocument();
  click("旅行规划");
  expect(draft()?.scenarioId).toBe("journey");
});
