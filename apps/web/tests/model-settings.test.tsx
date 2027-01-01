// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { client } from "../src/features/desk/client";
import PrivateDesk from "../src/features/desk/private-desk";
import type { Settings } from "../src/features/settings/models/contract";

const session = {
  epoch: "a",
  subject: "one",
  hosting: "none",
  modelCenter: true,
  modelRevision: 5,
  isolatedHost: true,
  expiresAt: new Date(Date.now() + 3600000).toISOString(),
};
const providerId = crypto.randomUUID();
const model = { id: "sample", context: 4096, output: 384, inputPrice: 1.2, outputPrice: 2 };
const endpoints = ["http://127.0.0.1:8080/v1", "http://127.0.0.1:8282/v1"];
const provider = {
  id: providerId,
  name: "甲",
  baseUrl: endpoints[0]!,
  models: [model],
  hasApiKey: true,
};
const binding = { providerId, modelId: model.id };
const data: Settings = {
  revision: 5,
  hostTokenLimit: 100000,
  providers: [provider],
  endpoints,
  roles: { default: binding, light: null, deep: null },
  routes: { chat: "default", plan: "default", brief: "default" },
  allowChat: false,
  tokenLimit: 90000,
  moneyLimit: 1000000,
  allowPlanning: true,
  allowBriefing: true,
  usage: {
    period: "2027-01",
    limit: 90000,
    used: 50,
    input: 30,
    output: 20,
    calls: 1,
    held: 100,
    unknown: 1,
    moneyLimit: 1000000,
    spent: 1234,
    heldMoney: 40,
  },
};

function open(request: typeof fetch, route = "/settings/models") {
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("fetch", request);
  render(
    <MemoryRouter initialEntries={[route]}>
      <PrivateDesk />
    </MemoryRouter>,
  );
  return userEvent.setup();
}
function setup(...responses: Response[]) {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(Response.json(data));
  for (const response of responses) request.mockResolvedValueOnce(response);
  const user = open(request);
  return {
    request,
    user,
    click: async (name: string) => user.click(await screen.findByRole("button", { name })),
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("only opens the model center for an enabled private session", async () => {
  const req = vi.fn().mockResolvedValue(Response.json({ ...session, modelCenter: false }));
  open(req);
  await screen.findByText(/此空间尚未开放模型设置/);
  expect(req).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("添加服务商")).toBeNull();
});

it("links from settings, keeps provider secrets write-only, and probes only on explicit confirmation", async () => {
  const key = crypto.randomUUID();
  const stored = vi.spyOn(Storage.prototype, "setItem");
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(Response.json({ ...data, revision: 6 }))
    .mockResolvedValueOnce(
      Response.json({ ok: true, input: 2, output: 3, usage: { ...data.usage, calls: 2 } }),
    );
  const user = open(request, "/settings/general");
  await user.click(await screen.findByRole("link", { name: /模型与推理/ }));
  await user.click(await screen.findByRole("button", { name: "编辑服务商" }));
  const field = screen.getByLabelText("API Key");
  expect(field).toHaveAttribute("type", "password");
  expect(field).toHaveValue("");
  fireEvent.change(field, { target: { value: key } });
  await user.click(screen.getByRole("button", { name: "保存" }));
  await screen.findByText(/已保存到当前私人空间/);
  expect(request).toHaveBeenCalledWith(
    "/api/v1/models",
    expect.objectContaining({
      method: "POST",
      cache: "no-store",
      redirect: "error",
      credentials: "same-origin",
      headers: expect.objectContaining({ "x-omm-request": "1", "x-omm-session": "a" }),
    }),
  );
  expect(request).toHaveBeenCalledTimes(4);
  const change: unknown = JSON.parse(request.mock.calls[3]![1].body);
  expect(change).toMatchObject({
    revision: 5,
    providers: [{ id: providerId, apiKey: key }],
    allowPlanning: false,
    allowBriefing: false,
  });
  expect(change).not.toHaveProperty("usage");
  expect(change).not.toHaveProperty("providers.0.hasApiKey");
  expect(document.body.innerHTML).not.toContain(key);
  expect(stored).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "测试连接" }));
  expect(request).toHaveBeenCalledTimes(4);
  await user.click(screen.getByRole("button", { name: "开始测试" }));
  await screen.findByText(/连接测试通过/);
  expect(request.mock.calls[4]![0]).toBe("/api/v1/models/probe");
  expect(JSON.parse(request.mock.calls[4]![1].body)).toEqual({
    providerId,
    modelId: "sample",
    revision: 6,
    requestId: expect.any(String),
  });
  expect(screen.getByText(/模型调用 2 次/)).toBeVisible();
});

it.each([
  [429, /本月可用额度不足/],
  [503, /可能已预留额度/],
] as const)(
  "requires a refresh after a failed probe (%s), without automatic retries",
  async (status, warning) => {
    const { request, click } = setup(new Response(null, { status }), Response.json(data));
    await click("测试连接");
    await click("开始测试");
    expect(await screen.findByText(warning)).toBeVisible();
    expect(screen.queryByText("开始测试")).toBeNull();
    expect(screen.queryByText("测试连接")).toBeNull();
    await click("刷新");
    await screen.findByText("测试连接");
    expect(request.mock.calls.map(([url]) => url).slice(1)).toEqual([
      "/api/v1/models",
      "/api/v1/models/probe",
      "/api/v1/models",
    ]);
  },
);

it("requires a new key after an endpoint change and resets model bindings", async () => {
  const { request, user, click } = setup(Response.json(data));
  await click("编辑服务商");
  await user.click(screen.getByRole("combobox", { name: "服务地址" }));
  await user.click(await screen.findByRole("option", { name: endpoints[1]! }));
  await click("保存");
  await screen.findByText(/请填写 8 至/);
  expect(request).toHaveBeenCalledTimes(2);
  fireEvent.change(screen.getByLabelText("API Key"), { target: { value: crypto.randomUUID() } });
  await click("保存");
  await screen.findByText(/已保存到当前私人空间/);
  expect(JSON.parse(request.mock.calls[2]![1].body)).toMatchObject({
    roles: { default: null },
    allowPlanning: false,
    allowBriefing: false,
    providers: [{ baseUrl: endpoints[1], models: [] }],
  });
});

it("can explicitly remove multiple stale endpoints together while keeping unrelated assignments", async () => {
  const stale = ["乙", "丙"].map((name) => ({
    ...provider,
    name,
    id: crypto.randomUUID(),
    baseUrl: endpoints[1]!,
  }));
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(
      Response.json({
        ...data,
        endpoints: [provider.baseUrl],
        providers: [provider, ...stale],
        roles: { ...data.roles, light: { providerId: stale[0]!.id, modelId: model.id } },
        routes: { plan: "default", brief: "light" },
      }),
    )
    .mockResolvedValueOnce(Response.json(data));
  const user = open(request);
  await user.click(await screen.findByRole("button", { name: "移除不可用服务商" }));
  expect(request).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/「乙」「丙」/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "确认移除" }));
  await screen.findByText(/已保存到当前私人空间/);
  expect(JSON.parse(request.mock.calls[2]![1].body)).toMatchObject({
    providers: [{ id: providerId }],
    roles: { default: binding, light: null },
    allowPlanning: true,
    allowBriefing: false,
  });
});

it("uses explicit catalog discovery, validates limits, and keeps the existing key on model additions", async () => {
  const { request, click } = setup(
    Response.json({ models: [{ id: "new-id", context: 8192 }] }),
    Response.json(data),
  );
  await click("读取模型列表");
  expect(request.mock.calls[2]![0]).toBe("/api/v1/models/discover");
  expect(JSON.parse(request.mock.calls[2]![1].body)).toEqual({ revision: 5, providerId });
  await click("添加");
  expect(screen.getByLabelText("模型 ID")).toHaveValue("new-id");
  expect(screen.getByLabelText("上下文上限")).toHaveValue(8192);
  fireEvent.change(screen.getByLabelText("上下文上限"), { target: { value: 400 } });
  await click("保存");
  expect(request).toHaveBeenCalledTimes(3);
  fireEvent.change(screen.getByLabelText("上下文上限"), { target: { value: 4096 } });
  await click("保存");
  await screen.findByText(/已保存到当前私人空间/);
  const edit: unknown = JSON.parse(request.mock.calls[3]![1].body);
  expect(edit).not.toHaveProperty("providers.0.apiKey");
  expect(edit).toMatchObject({ providers: [{ models: [model, { id: "new-id", context: 4096 }] }] });
});

it("requires fresh consent only for reassigned scenes and sends the selected binding", async () => {
  const { request, user, click } = setup(Response.json(data));
  await click("分配模型");
  await user.click(screen.getByRole("combobox", { name: "轻量模型" }));
  await user.click(await screen.findByRole("option", { name: "甲 · sample" }));
  await user.click(screen.getByRole("combobox", { name: "委托起草" }));
  await user.click(await screen.findByRole("option", { name: "轻量模型" }));
  expect(screen.getByLabelText("允许委托起草")).not.toBeChecked();
  expect(screen.getByLabelText("允许晨报撰写")).toBeChecked();
  await click("保存分配");
  await screen.findByText(/已保存到当前私人空间/);
  expect(JSON.parse(request.mock.calls[2]![1].body)).toMatchObject({
    roles: { light: binding },
    routes: { plan: "light" },
    allowPlanning: false,
    allowBriefing: true,
  });
});

it("requires a separate chat grant and never infers it from planning", async () => {
  const { request, user, click } = setup(Response.json(data));
  await click("分配模型");
  const chat = screen.getByLabelText("允许私人对话");
  expect(chat).not.toBeChecked();
  await user.click(chat);
  await click("保存分配");
  await screen.findByText(/已保存到当前私人空间/);
  expect(JSON.parse(request.mock.calls[2]![1].body)).toMatchObject({
    allowChat: true,
    allowPlanning: true,
    allowBriefing: true,
    routes: { chat: "default" },
  });
});

it("formats costs as estimates, rounds to micro-yuan and rejects a write conflict without a retry", async () => {
  const { request, click } = setup(new Response(null, { status: 409 }));
  expect(await screen.findByText(/估算费用 ¥0.001234/)).toBeVisible();
  await click("调整月预算");
  fireEvent.change(screen.getByLabelText("每月费用上限（元）"), { target: { value: "1.111111" } });
  await click("保存");
  await screen.findByText(/设置已变化/);
  expect(request).toHaveBeenCalledTimes(3);
  expect(JSON.parse(request.mock.calls[2]![1].body)).toMatchObject({ moneyLimit: 1111111 });
  expect(screen.queryByText("甲")).toBeNull();
});

it("discards a late model response after the browser switches accounts", async () => {
  let release: (r: Response) => void = () => {};
  const late = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(session))
    .mockReturnValueOnce(late)
    .mockResolvedValueOnce(
      Response.json({ ...session, epoch: "b", subject: "two", modelCenter: false }),
    );
  open(request);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  fireEvent(document, new Event("visibilitychange"));
  await screen.findByText(/此空间尚未开放模型设置/);
  expect(request.mock.calls[1]![1].signal.aborted).toBe(true);
  await act(async () => {
    release(Response.json(data));
    await late;
  });
  expect(screen.queryByText("甲")).toBeNull();
});

it("binds both planning and confirmation to the revision displayed to the user", async () => {
  const occurrence = "work-" + crypto.randomUUID();
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response('{"event":"error","code":"limit"}\n'))
    .mockResolvedValueOnce(Response.json({ occurrence }));
  vi.stubGlobal("fetch", request);
  const api = client("session", vi.fn(), 0);
  await expect(
    api.plan(
      { intent: "test", sourceId: null, replies: [] },
      new AbortController().signal,
      vi.fn(),
    ),
  ).rejects.toThrow(/额度/);
  await api.control("confirm", occurrence, 1, true);
  for (const [, options] of request.mock.calls)
    expect(JSON.parse(options.body)).toMatchObject({ modelRevision: 0 });
});
