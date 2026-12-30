// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DelegationPage from "../src/features/work/delegation-page";
import {
  acceptDocumentStage,
  createDelegationDraft,
  DRAFT_STORAGE_KEY,
  parseDelegationDraft,
} from "../src/features/work/delegation-document";
import { nightDraftKey } from "../src/features/work/overnight-plan";
import { readJobs } from "../src/features/work/night/jobs";

function LocationProbe() {
  return <output>{useLocation().search}</output>;
}

function enter(search = "", state: { returnTo?: string; seedIntent?: string } = {}) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: "/new", search, state }]}>
      <Routes>
        <Route path="/new" element={<DelegationPage />} />
        <Route path="/" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

function draft() {
  return parseDelegationDraft(sessionStorage.getItem(DRAFT_STORAGE_KEY));
}

function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("review to private workbench", () => {
  it.each(["empty", "unavailable"])("does not use unavailable artifacts in %s", (scenario) => {
    const first = enter("", { returnTo: "/artifacts/market-note?scenario=" + scenario });
    expect(screen.queryByText("以此起稿")).toBeNull();
    first.unmount();
    enter("?scenario=" + scenario, { returnTo: "/artifacts/market-note" });
    expect(screen.queryByText("以此起稿")).toBeNull();
  });

  it("keeps a new request separate from the existing morning report", async () => {
    const previous = JSON.stringify(createDelegationDraft("overnight"));
    sessionStorage.setItem(nightDraftKey, previous);
    const seedIntent = "每小时核对开源工具，明早九点给我晨报";
    enter("?fresh=1", { seedIntent });
    expect(screen.getByRole("textbox")).toHaveValue(seedIntent);
    expect(draft()).toBeNull();
    click(/今晚交代，明早九点收报告/);
    await screen.findByRole("article", { name: "需求审阅画布" });
    expect(draft()).toMatchObject({ scenarioId: "custom", intent: seedIntent });
    expect(sessionStorage.getItem(nightDraftKey)).toBe(previous);
  });

  it("keeps unfinished reviews until explicitly replaced, including the incoming intent", () => {
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(createDelegationDraft()));
    const seedIntent = "每周核实一次新材料";
    enter("?fresh=1", { seedIntent });
    expect(screen.getByText(/已恢复上次未完成的审阅/)).toBeInTheDocument();
    expect(draft()?.scenarioId).toBe("radar");
    click("新交代");
    click("放弃并重新交代");
    expect(screen.getByRole("textbox")).toHaveValue(seedIntent);
    expect(draft()).toBeNull();
  });

  it("never silently submits a custom morning report before its explicit check", () => {
    const intent = "今晚每小时跟进新产品，明早九点给我晨报";
    const first = acceptDocumentStage(createDelegationDraft("overnight", intent), 0);
    sessionStorage.setItem(nightDraftKey, JSON.stringify(acceptDocumentStage(first, 1)));
    render(
      <MemoryRouter initialEntries={["/new/overnight"]}>
        <DelegationPage night />
      </MemoryRouter>,
    );
    const summary = within(screen.getByRole("region", { name: "完整委托" }));
    expect(summary.getByText(intent)).toBeInTheDocument();
    expect(summary.getByText(/固定的 AI 晨报演示/)).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "接受并交代（演示）" });
    expect(submit).toBeDisabled();
    fireEvent.click(summary.getByRole("checkbox", { name: /确认以上约定/ }));
    expect(submit).toBeEnabled();
  });

  it("restores an exact excerpt after closing the editor and reloading", async () => {
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(createDelegationDraft()));
    const page = enter();
    await act(() => vi.dynamicImportSettled());
    await screen.findByText(/研究重点：模型、产品与开源/);
    const editor = document.querySelector(".delegation-review-editor")!;
    const paragraph = editor.querySelector(".ProseMirror p")!;
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    fireEvent.mouseUp(editor);
    fireEvent.click(await screen.findByRole("button", { name: "批注所选文字" }));
    fireEvent.change(screen.getByRole("textbox", { name: "批注所选文字" }), {
      target: { value: "标清来源" },
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(draft()?.pendingComment?.anchor?.excerpt).toBe(paragraph.textContent);
    page.unmount();
    window.getSelection()?.removeAllRanges();
    enter();
    await screen.findByText(/研究重点：模型、产品与开源/);
    click(/有批注草稿/);
    expect(screen.getByRole("textbox", { name: "批注所选文字" })).toHaveValue("标清来源");
    click("添加批注");
    expect(draft()?.comments[0]).toMatchObject({
      text: "标清来源",
      anchor: { version: { stage: 0, revision: 0 } },
    });
    expect(draft()?.pendingComment).toBeUndefined();
  });

  it("saves a pending comment separately and never accepts it as a review decision", () => {
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(createDelegationDraft()));
    const page = enter();
    click("批注");
    click("批注整个阶段");
    fireEvent.change(screen.getByRole("textbox", { name: "批注整个阶段" }), {
      target: { value: "需要注明出处" },
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(draft()?.comments).toHaveLength(0);
    expect(draft()?.pendingComment).toMatchObject({ stage: 0, text: "需要注明出处", anchor: null });
    page.unmount();
    enter("?fresh=1");
    expect(screen.getByRole("button", { name: "接受本阶段" })).toBeDisabled();
    click(/有批注草稿/);
    expect(screen.getByRole("textbox", { name: "批注整个阶段" })).toHaveValue("需要注明出处");
    click("添加批注");
    expect(draft()?.pendingComment).toBeUndefined();
    expect(draft()?.comments).toMatchObject([{ text: "需要注明出处", status: "open" }]);
  });

  it("shows all terms, hands off exactly once, and preserves the job when starting fresh", () => {
    const original = createDelegationDraft("custom", "每天整理新闻");
    sessionStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify(acceptDocumentStage(acceptDocumentStage(original, 0), 1)),
    );
    const first = enter();
    const summary = within(screen.getByRole("region", { name: "完整委托" }));
    for (const label of ["工作目标", "工作节奏", "交付与边界", "材料", "执行范围", "费用"]) {
      expect(summary.getByText(label)).toBeInTheDocument();
    }
    click("回看工作目标");
    click(/回到待审阶段/);
    expect(readJobs()).toHaveLength(0);
    click("接受并交代（演示）");
    const id = draft()?.jobId;
    expect(id).toBeTruthy();
    expect(readJobs()).toMatchObject([{ id, intent: original.intent }]);
    first.unmount();
    const restored = enter();
    click("查看托管进度");
    expect(screen.getByRole("status")).toHaveTextContent("?job=" + id);
    expect(readJobs()).toHaveLength(1);
    restored.unmount();
    enter("?fresh=1");
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(draft()).toBeNull();
    expect(readJobs()).toHaveLength(1);
  });

  it("allows retry after a failed handoff and never confirms a missing job", () => {
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(createDelegationDraft()));
    enter();
    click("接受本阶段");
    click("接受本阶段");
    const failure = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
    click("接受并交代（演示）");
    expect(screen.getByText(/未能保存委托/)).toBeInTheDocument();
    expect(draft()?.acceptedCount).toBe(2);
    expect(readJobs()).toHaveLength(0);
    failure.mockRestore();
    click("接受并交代（演示）");
    expect(readJobs()).toHaveLength(1);
  });
});
