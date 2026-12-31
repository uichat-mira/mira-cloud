// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import PrivateDesk from "../src/features/desk/private-desk";

afterEach(() => vi.unstubAllGlobals());
const occurrence = "work-00000000-0000-4000-8000-000000000000";
const date = new Date(Date.now() + 32 * 3600000).toISOString().slice(0, 10);
const deadline = Date.parse(date + "T09:00:00+08:00");
const draft = {
  occurrence,
  version: 1,
  intent: "按小时查看",
  sourceId: null,
  timing: "overnight",
  deadline,
  savedAt: Date.now(),
  history: [],
  seen: false,
  report: null,
};
const ready = {
  status: "ready",
  deliveredAt: null,
  dueAt: deadline,
  body: "私有正文",
  preparedAt: deadline - 300000,
  paused: false,
  reason: null,
  accepted: { at: Date.now(), version: 1 },
  checks: [],
  actions: [],
};
function open(path: string, items: unknown[], responses: unknown[] = []) {
  vi.stubGlobal("scrollTo", vi.fn());
  const fetcher = vi.fn(async (path: string, _options?: RequestInit) => {
    if (path === "/api/v1/session")
      return Response.json({
        epoch: "device",
        subject: "user",
        isolatedHost: true,
        hosting: "active",
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      });
    if (path === "/api/v1/desk" && _options?.method === "GET") return Response.json({ items });
    return Response.json(responses.shift());
  });
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter initialEntries={[path]}>
      <PrivateDesk />
    </MemoryRouter>,
  );
  return fetcher;
}
it("saves the Shanghai morning agreement before consent and confirms only the saved version", async () => {
  const user = userEvent.setup();
  const fetcher = open("/", [], [{ version: 1 }, { occurrence }]);
  await user.click((await screen.findAllByText("交代新工作"))[0]!);
  await user.click(screen.getByText("明早九点"));
  await user.type(screen.getByRole("textbox"), draft.intent);
  expect(screen.getByRole("textbox")).toHaveFocus();
  await user.click(screen.getByText("核对安排"));
  const submit = await screen.findByText("确认并交代");
  const saved = fetcher.mock.calls.find(
    ([path, options]) => path.endsWith("/desk") && options?.method === "POST",
  )![1]!;
  const data = JSON.parse(String(saved.body)) as { occurrence: string };
  expect(data).toMatchObject({
    action: "save",
    version: 0,
    deadline,
    timing: "overnight",
    intent: draft.intent,
  });
  expect(fetcher.mock.calls.some(([path]) => path.endsWith("/briefings"))).toBe(false);
  await user.click(submit);
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/briefings",
      expect.objectContaining({
        headers: expect.objectContaining({ "x-omm-session": "device" }),
        body: JSON.stringify({ action: "confirm", occurrence: data.occurrence, version: 1 }),
      }),
    ),
  );
});
it("does not request a prepared manuscript even on a direct link", async () => {
  const fetcher = open("/artifacts/" + occurrence, [{ ...draft, report: ready }]);
  await screen.findByText(/找不到这条记录/);
  expect(screen.queryByText(ready.body)).toBeNull();
  expect(fetcher.mock.calls.some(([path]) => path.includes("/reports/"))).toBe(false);
});
it("shows a delivered manuscript before marking it read and preserves the source on follow-up", async () => {
  const user = userEvent.setup();
  const report = { ...ready, status: "delivered", deliveredAt: deadline };
  const fetcher = open(
    "/artifacts/" + occurrence,
    [{ ...draft, report }],
    [report, {}, { version: 1 }],
  );
  await screen.findByText(ready.body);
  expect(fetcher).toHaveBeenCalledWith(
    "/api/v1/desk",
    expect.objectContaining({ body: JSON.stringify({ action: "read", occurrence }) }),
  );
  await user.click(screen.getByText("用这份成果继续"));
  await user.type(screen.getByRole("textbox"), "继续检查");
  await user.click(screen.getByText("保存草稿"));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/desk",
      expect.objectContaining({ body: expect.stringContaining('"sourceId":"' + occurrence + '"') }),
    ),
  );
});
