// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Overnight } from "../src/features/account/overnight";

afterEach(() => vi.unstubAllGlobals());
it("registers a Shanghai 09:00 occurrence and hides its draft until delivered", async () => {
  const user = userEvent.setup();
  const r = {
    status: "ready",
    deliveredAt: null,
    body: "private",
    paused: false,
    reason: null,
    checks: [],
  };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json(r))
    .mockResolvedValueOnce(Response.json({ ...r, status: "delivered", deliveredAt: Date.now() }));
  vi.stubGlobal("fetch", fetcher);
  render(<Overnight epoch="a" enabled />);
  await screen.findByText(/这一天没有演练记录|登记本期演练/);
  await user.click(screen.getByText("明早"));
  await user.click(await screen.findByText("登记本期演练"));
  await screen.findByText(/已备稿/);
  expect(screen.queryByText("private")).toBeNull();
  const date = new Date(Date.now() + 32 * 3600000).toISOString().slice(0, 10);
  expect(fetcher).toHaveBeenCalledWith(
    "/api/v1/briefings",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        action: "schedule",
        occurrence: "morning-" + date,
        dueAt: Date.parse(date + "T09:00:00+08:00"),
        content: { kind: "overnight" },
      }),
    }),
  );
  await user.click(screen.getByText("刷新状态"));
  expect(await screen.findByText("private")).toBeInTheDocument();
});
