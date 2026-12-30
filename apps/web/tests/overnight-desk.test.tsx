// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrototypeApp } from "../src/pages/workspace";
import { nightDraftKey, nightRunKey } from "../src/features/work/overnight-plan";
import { acceptTogether, quickDraft, restore } from "../src/features/work/night/record";
import {
  acceptDocumentStage,
  changeDocumentMarkdown,
} from "../src/features/work/delegation-document";

function page() {
  const user = userEvent.setup();
  const { unmount } = render(
    <MemoryRouter>
      <PrototypeApp />
    </MemoryRouter>,
  );
  async function click(name: string | RegExp) {
    const scope = screen.queryByRole("dialog") ?? (await screen.findByRole("main"));
    await user.click(await within(scope).findByRole("button", { name }));
  }
  return { user, click, unmount };
}
beforeEach(() => sessionStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("overnight workbench", () => {
  it("keeps read-only work together across review, delivery, reload and collection", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { click, unmount } = page();
    await click("看看安排");
    expect(screen.getByRole("region", { name: "完整委托" })).toHaveTextContent("11 次");
    await click("交给 Mira");
    await click("推进到 22:05");
    expect(screen.queryByText("审阅摘要")).toBeNull();
    await click("直达 09:00");
    expect(screen.getByRole("article", { name: "最终报告" })).toHaveTextContent("实际检查 11 次");
    await click("收藏");
    unmount();
    const returned = page();
    await returned.click("全部成果");
    await returned.click(/AI 行业晨报.*已收藏/);
    expect(screen.getAllByRole("article", { name: "最终报告" })).toHaveLength(1);
    expect(restore()?.session?.events.filter((e) => e.text.includes("已送达"))).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uses the edited plan for monitoring, a separate permission and a single delivery", async () => {
    const { user, click } = page();
    await click("看看安排");
    await click("调整安排");
    await click("开源工具");
    await click("每 2 小时");
    await click("08:00");
    await user.click(screen.getByRole("checkbox", { name: "演示一次外发申请" }));
    await click("确认安排");
    await click("交给 Mira");
    await click("推进到 22:05");
    await click("审阅摘要");
    await click("退回修改");
    await click("直达 08:00");
    const report = screen.getByRole("article", { name: "最终报告" });
    expect(report).toHaveTextContent("开源工具晨报");
    expect(report).toHaveTextContent("实际检查 5 次");
    expect(report).toHaveTextContent("已退回修改");
    expect(restore()?.draft.stages[2].accepted?.markdown).toContain("08:00");
  });
  it("will not shortcut an existing review or a conflict", () => {
    const draft = quickDraft();
    expect(acceptTogether(acceptDocumentStage(draft, 0))).toBeNull();
    expect(acceptTogether(changeDocumentMarkdown(draft, 0, "不一致"))).toBeNull();
    const accepted = acceptTogether(draft);
    if (!accepted) throw new Error("Expected the template to pass all stages");
    accepted.stages[2].revision++;
    sessionStorage.setItem(nightDraftKey, JSON.stringify(accepted));
    expect(restore()).toBeNull();
  });
  it("never claims receipt after saving the session fails", async () => {
    const { click } = page();
    await click("看看安排");
    const save = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === nightRunKey) throw new Error("quota");
      save.call(this, key, value);
    });
    await click("交给 Mira");
    expect(screen.getByRole("alert")).toHaveTextContent("未能保存");
    expect(restore()?.session).toBeNull();
    expect(screen.queryByRole("region", { name: "托管进度" })).toBeNull();
  });
});
