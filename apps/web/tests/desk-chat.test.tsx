// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import PrivateDesk from "../src/features/desk/private-desk";

const account = {
  epoch: "mine",
  subject: "owner",
  modelCenter: true,
  modelRevision: 3,
  isolatedHost: true,
  hosting: "none",
  planner: "editor",
  planProvider: "起草服务",
  chatProvider: "私人服务",
  chatModel: "chat-model",
  expiresAt: new Date(Date.now() + 3600000).toISOString(),
};
const turn = {
  question: "只看开源邮件",
  answer: "先按标题筛选。",
  intent: "明早整理开源邮件",
  contextTurns: 0,
  modelRevision: 3,
  model: "chat-model",
  input: 23,
  output: 17,
};
const path = "/api/v1/models/chat";
function setup(...responses: Response[]) {
  vi.stubGlobal("scrollTo", vi.fn());
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(account))
    .mockResolvedValueOnce(Response.json({ items: [] }));
  for (const response of responses) request.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", request);
  render(
    <MemoryRouter>
      <PrivateDesk />
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  const click = async (name: string) => user.click(await screen.findByRole("button", { name }));
  return { request, click };
}
afterEach(() => {
  vi.unstubAllGlobals();
});

it("sends just the current question and stages editable text without creating work", async () => {
  const { request, click } = setup(
    Response.json({ version: 0, turns: [] }),
    Response.json({ version: 1, turns: [turn] }),
  );
  await click("和 Mira 聊聊");
  await screen.findByText("我们从哪里开始？");
  expect(request.mock.calls[2]![0]).toBe(path);
  expect(request.mock.calls[2]![1].method).toBe("GET");
  fireEvent.change(screen.getByLabelText("给 Mira 的消息"), { target: { value: turn.question } });
  await click("发送");
  await screen.findByText(turn.answer);
  expect(JSON.parse(request.mock.calls[3]![1].body)).toEqual({
    action: "send",
    message: turn.question,
    version: 0,
    revision: 3,
    requestId: expect.any(String),
  });
  await click("转为委托");
  expect(await screen.findByDisplayValue(turn.intent)).toBeEnabled();
  expect(screen.getByText(/起草服务 · editor/)).toBeVisible();
  expect(request).toHaveBeenCalledTimes(4);
});

it("requires confirmation to clear, and a stale version only permits reading again", async () => {
  const snapshot = { version: 8, turns: [turn] };
  const { request, click } = setup(
    Response.json(snapshot),
    new Response(null, { status: 409 }),
    Response.json({ version: 9, turns: [] }),
  );
  await click("和 Mira 聊聊");
  await click("清空对话");
  expect(request).toHaveBeenCalledTimes(3);
  await click("确认清空");
  await screen.findByText(/对话或模型设置已变化/);
  expect(JSON.parse(request.mock.calls[3]![1].body)).toEqual({ action: "clear", version: 8 });
  await click("重新读取");
  await screen.findByText("我们从哪里开始？");
  expect(screen.queryByText(turn.answer)).toBeNull();
  expect(request.mock.calls[4]![1].method).toBe("GET");
});
