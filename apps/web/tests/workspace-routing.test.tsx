// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrototypeApp } from "../src/pages/workspace";

function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <PrototypeApp />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("workspace detail routing", () => {
  it.each(["empty", "unavailable"])(
    "never resolves task or artifact metadata through desk=1 in the %s scenario",
    async (scenario) => {
      for (const path of ["/tasks/market-research", "/artifacts/market-note"]) {
        open(path + "?view=source&desk=1&scenario=" + scenario);
        await act(() => vi.dynamicImportSettled());
        expect(
          await screen.findByRole("heading", {
            name: scenario === "empty" ? "这个情境还没有工作" : "工作数据暂时无法更新",
          }),
        ).toBeInTheDocument();
        expect(screen.queryByText(/东南亚市场进入研究|市场机会研究摘要/)).toBeNull();
        expect(screen.queryByRole("button", { name: "基于这版再交代" })).toBeNull();
        const recovery = screen.getByRole("link", {
          name: scenario === "empty" ? "返回工作台" : "查看连接诊断",
        });
        expect(recovery).toHaveAttribute(
          "href",
          (scenario === "empty" ? "/" : "/diagnostics") + "?scenario=" + scenario,
        );
        cleanup();
      }
    },
  );
  it.each(["/tasks/missing", "/artifacts/missing"])(
    "preserves a missing-object state in the compact view for %s",
    async (path) => {
      open(path + "?desk=1");
      expect(await screen.findByRole("heading", { name: "示例对象不存在" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "基于这版再交代" })).toBeNull();
      fireEvent.click(screen.getByRole("link", { name: "返回工作台" }));
      expect(screen.getByRole("button", { name: "看看安排" })).toBeInTheDocument();
    },
  );
  it.each(["history", "runs", "progress"])(
    "keeps the %s link inside its task and preserves the originating navigation across results",
    async (view) => {
      open("/tasks/market-research?desk=1&view=" + view);
      const progress = await screen.findByRole("region", { name: "东南亚市场进入研究 的进展" });
      const result = within(progress).getByRole("link", { name: "市场机会研究摘要" });
      expect(result).toHaveAttribute("href", "/artifacts/market-note?desk=1");
      fireEvent.click(result);
      const source = screen.getByRole("link", { name: "查看来源信息" });
      expect(source).toHaveAttribute("href", "/artifacts/market-note?view=source&desk=1");
      fireEvent.click(source);
      expect(screen.getByRole("link", { name: "东南亚市场进入研究" })).toHaveAttribute(
        "href",
        "/tasks/market-research?desk=1",
      );
      expect(screen.getByRole("navigation", { name: "底部导航" })).toBeInTheDocument();
    },
  );
  it("uses the regular shell on an explicit active scenario even when a compact link is supplied", async () => {
    open("/tasks/market-research?desk=1&scenario=active");
    expect(await screen.findByRole("navigation", { name: "业务工作台" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "需要你处理" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "底部导航" })).toBeNull();
  });
});
