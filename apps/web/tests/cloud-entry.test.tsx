// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CloudApp } from "../src/pages/cloud";
import { demoKeys } from "../src/features/work/demo-storage";

function openCloud(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <CloudApp />
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("Cloud entry", () => {
  it.each([
    "/?demo=1&scenario=active&view=progress",
    "/tasks/market-research?desk=1",
    "/artifacts/report?scenario=active",
    "/new/overnight",
    "/notifications",
  ])("never recovers a demo or contacts a service at %s", (path) => {
    sessionStorage.setItem(demoKeys.nightDraft, "private demo draft");
    sessionStorage.setItem("mira-cloud-night-run-v1", "old session");
    const read = vi.spyOn(Storage.prototype, "getItem");
    const write = vi.spyOn(Storage.prototype, "setItem");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    openCloud(path);
    expect(screen.getByRole("heading")).toHaveTextContent(/工作台|我的委托|我的成果|找不到此页/);
    expect(screen.queryByText(/演示|Tomz|晨报/)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps the existing health check behind explicit Cloud diagnostics", async () => {
    const user = userEvent.setup();
    const fetcher = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetcher);
    openCloud("/");
    await user.click(screen.getByRole("link", { name: "设置" }));
    expect(screen.getByRole("heading", { name: "外观" })).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "委托" })[0]!);
    expect(screen.getByRole("heading")).toHaveTextContent("我的委托");
    expect(fetcher).not.toHaveBeenCalled();
    await user.click(screen.getByRole("link", { name: "连接诊断" }));
    expect(fetcher).toHaveBeenCalledWith("/api/v1/health", expect.any(Object));
    expect(await screen.findByText("API 无法连接")).toBeInTheDocument();
  });

  it("namespaces every prototype record separately", () => {
    const keys = Object.values(demoKeys);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key).toMatch(/^omm:demo:v1:/);
  });
});
