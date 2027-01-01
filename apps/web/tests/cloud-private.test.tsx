// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import PrivateDesk from "../src/features/desk/private-desk";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const session = {
  subject: "isolated",
  epoch: "epoch",
  hosting: "active",
  expiresAt: new Date(Date.now() + 3600000).toISOString(),
};

function open(reply: Response, path = "/", workspace: "private" | "cloud" = "cloud") {
  vi.stubGlobal("scrollTo", vi.fn());
  const request = vi
    .fn()
    .mockResolvedValueOnce(reply)
    .mockResolvedValueOnce(Response.json({ items: [], services: [] }));
  vi.stubGlobal("fetch", request);
  render(
    <MemoryRouter initialEntries={[path]}>
      <PrivateDesk workspace={workspace} />
    </MemoryRouter>,
  );
  return request;
}

it("identifies the limited cloud rollout before login", async () => {
  const req = open(new Response(null, { status: 401 }));
  await screen.findByText("私人空间 · 仅限已开通的 Mira ID");
  expect(screen.getByText("使用 Mira ID 登录")).toBeInTheDocument();
  expect(req).toHaveBeenCalledTimes(1);
});

it("opens the authenticated private host using the session epoch", async () => {
  const req = open(Response.json({ ...session, privateHost: true }));
  await screen.findByText(/云端私人空间 · 上海时间/);
  await waitFor(() =>
    expect(req).toHaveBeenCalledWith(
      "/api/v1/desk",
      expect.objectContaining({ headers: expect.objectContaining({ "x-omm-session": "epoch" }) }),
    ),
  );
  expect(screen.queryByText(/本机|这台 Mac/)).toBeNull();
});

it.each([
  ["cloud", { isolatedHost: true }, "/"],
  ["cloud", { privateHost: true, isolatedHost: true }, "/account"],
  ["private", { privateHost: true }, "/"],
  ["cloud", {}, "/account"],
] as const)(
  "rejects a conflicting %s session before reading any private data",
  async (workspace, flag, path) => {
    const req = open(Response.json({ ...session, ...flag }), path, workspace);
    await screen.findByText("此环境尚未开放私人空间。");
    expect(req).toHaveBeenCalledTimes(1);
  },
);
