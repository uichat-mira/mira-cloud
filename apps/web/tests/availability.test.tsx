// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AvailabilityExamples } from "../src/features/work/night/availability";

const entry = "交接、断连与权限示例";
function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("isolated availability examples", () => {
  it("retains the last verified snapshot across retries and does not query real data", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const read = vi.spyOn(Storage.prototype, "getItem");
    const write = vi.spyOn(Storage.prototype, "setItem");
    render(<AvailabilityExamples />);
    expect(screen.queryByRole("region")).toBeNull();
    click(entry);
    const panel = screen.getByRole("region", { name: "可用性演示" });
    expect(panel).toHaveTextContent("最新进展未知");
    click("重试更新");
    click("重试更新");
    expect(screen.getByRole("status")).toHaveTextContent("已重试 2 次，仍未收到来源回执");
    expect(panel).toHaveTextContent(/22:00.*已核对 2 条/);
    click(entry);
    expect(screen.queryByRole("region")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("distinguishes a refused handoff from a failed or active desktop run", () => {
    render(<AvailabilityExamples />);
    click(entry);
    click("桌面交接");
    expect(screen.getByRole("status")).toHaveTextContent("等待桌面端接收");
    click("模拟拒绝回执");
    expect(screen.getByRole("status")).toHaveTextContent("桌面端已拒绝接收");
    expect(screen.getByRole("region")).toHaveTextContent("云端原件仍保留。桌面端没有开始执行。");
    click("回到待接收示例");
    expect(screen.getByRole("status")).toHaveTextContent("等待桌面端接收");
  });

  it("never mounts denied content and removes the old preview after access is revoked", () => {
    const { container } = render(<AvailabilityExamples />);
    click(entry);
    click("受限链接");
    const checkDenied = () => {
      expect(screen.getByRole("status")).toHaveTextContent("无权访问");
      expect(container.innerHTML).not.toMatch(/春季活动清单|周末有两场分享会|v1/);
      expect(screen.queryByRole("link")).toBeNull();
    };
    checkDenied();
    click("体验访问被撤销");
    expect(screen.getByText(/春季活动清单/)).toBeInTheDocument();
    click("模拟撤销访问");
    checkDenied();
    click("再次打开链接");
    checkDenied();
    click("来源中断");
    click("受限链接");
    checkDenied();
  });
});
