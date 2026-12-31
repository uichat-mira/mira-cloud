// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { AccountPage } from "../src/features/account/account";

function open() {
  render(
    <MemoryRouter initialEntries={["/account"]}>
      <AccountPage />
    </MemoryRouter>,
  );
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function account(subject: string) {
  return Response.json({
    subject,
    epoch: subject,
    hosting: "none",
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
  });
}
function services(appName: string) {
  return Response.json({
    services: [
      {
        appId: "app-one",
        appName,
        serviceId: "read",
        name: "收件箱",
        status: "available",
        reason: "unrestricted",
      },
    ],
  });
}
it("does not offer a broken sign-in flow on a disabled deployment", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ enabled: false })));
  open();
  expect(await screen.findByText("此环境尚未开放私人空间。")).toBeInTheDocument();
  expect(screen.queryByText("使用 Mira ID 登录")).toBeNull();
});
it("drops a late A catalog even when the transport ignores abort after switching to B", async () => {
  const user = userEvent.setup();
  let release: (r: Response) => void = () => {};
  const late = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(account("A"))
    .mockReturnValueOnce(late)
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(account("B"))
    .mockResolvedValueOnce(services("乙"));
  vi.stubGlobal("fetch", fetcher);
  const saved = vi.spyOn(Storage.prototype, "setItem");
  open();
  await user.click(await screen.findByRole("button", { name: "退出当前设备" }));
  expect(await screen.findByText("乙 · 收件箱")).toBeInTheDocument();
  await act(async () => {
    release(services("甲"));
    await late;
  });
  expect(screen.queryByText(/甲|Mira ID · A/)).toBeNull();
  expect(screen.getByText("Mira ID · B")).toBeInTheDocument();
  expect(saved).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledWith(
    "/api/v1/services",
    expect.objectContaining({ headers: expect.objectContaining({ "x-omm-session": "B" }) }),
  );
});
it("separates loss of connectivity from expired authorization", async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Response(null, { status: 401 })),
  );
  open();
  await user.click(await screen.findByText("重新检查"));
  expect(await screen.findByText("使用 Mira ID 登录")).toBeInTheDocument();
});
