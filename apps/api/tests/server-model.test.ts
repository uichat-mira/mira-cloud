import { EventEmitter } from "node:events";
import type * as Http from "node:http";
import { Readable } from "node:stream";
import { randomBytes } from "node:crypto";
import { chmod, link as hardlink, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { readModelKey, serverModel } from "../src/planning/server-model.js";
import { propose } from "../src/planning/plan.js";

const httpRequest = vi.hoisted(() => vi.fn());
vi.mock("node:http", async (original) => ({
  ...(await original<typeof Http>()),
  request: httpRequest,
}));

const privateHost = {
  NODE_ENV: "production",
  OMM_HOST: "private",
  OMM_IDENTITY: "on",
  OMM_SERVER_MODEL: "local-small",
  OMM_SERVER_MODEL_KEY_FILE: "/run/secrets/omm_model_key",
};
const credential = () => randomBytes(32).toString("base64url");
const text = JSON.stringify({ goal: "带工牌", kind: "note", focus: "", question: "" });
const message = { role: "assistant", content: text };
const choice = { finish_reason: "stop", message };
const usage = { prompt_tokens: 42, completion_tokens: 10, total_tokens: 52 };
const answer = { model: "local-small", choices: [choice], usage };
const request = () => ({
  system: "system",
  input: "input",
  schema: {},
  signal: new AbortController().signal,
  preview: vi.fn(),
});

it("is disabled by default and rejects partial, mixed, untrusted or inline settings before key access", async () => {
  const readKey = vi.fn(async () => credential());
  const send = vi.fn<typeof fetch>();
  const io = { readKey, send };
  expect(await serverModel({}, io)).toBeUndefined();
  expect(await serverModel({ OPENAI_API_KEY: credential() }, io)).toBeUndefined();
  for (const env of [
    { OMM_SERVER_MODEL: "local" },
    { OMM_SERVER_MODEL_KEY_FILE: privateHost.OMM_SERVER_MODEL_KEY_FILE },
    { ...privateHost, OMM_HOST: "isolated" },
    { ...privateHost, OMM_IDENTITY: "off" },
    { ...privateHost, NODE_ENV: "test" },
    { ...privateHost, OMM_PLAN_URL: "http://127.0.0.1:8000/v1" },
    { ...privateHost, OMM_PLAN_MODEL: "another" },
    { ...privateHost, OMM_SERVER_MODEL: "../secrets/key" },
    { ...privateHost, OMM_SERVER_MODEL_KEY_FILE: "/run/secrets/db_password" },
    { ...privateHost, OMM_SERVER_MODEL_URL: "https://example.invalid/v1" },
    { ...privateHost, OMM_SERVER_MODEL_KEY: credential() },
  ])
    await expect(serverModel(env, io)).rejects.toThrow("Invalid private model configuration");
  expect(readKey).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it("reads a bounded, access-restricted regular file and rejects links or alternate credentials", async () => {
  const directory = await mkdtemp(join(tmpdir(), "model-file-"));
  const path = join(directory, "key");
  const link = join(directory, "link");
  const key = credential();
  try {
    await writeFile(path, key + "\n", { mode: 0o440 });
    await symlink(path, link);
    expect(await readModelKey(path)).toBe(key + "\n");
    await expect(readModelKey(link)).rejects.toThrow();
    await hardlink(path, join(directory, "copy"));
    await expect(readModelKey(path)).rejects.toThrow();
    await rm(join(directory, "copy"));
    await chmod(path, 0o644);
    await expect(readModelKey(path)).rejects.toThrow();
    await chmod(path, 0o600);
    await writeFile(path, key.repeat(4));
    await chmod(path, 0o440);
    await expect(readModelKey(path)).rejects.toThrow();
    for (const value of ["", "small", key + "\n" + key, " " + key, key.repeat(4)])
      await expect(serverModel(privateHost, { readKey: async () => value })).rejects.toThrow(
        "Private model key unavailable",
      );
    await expect(
      serverModel(privateHost, {
        readKey: async () => {
          throw new Error(key);
        },
      }),
    ).rejects.toThrow(/^Private model key unavailable$/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("sends only the fixed authenticated loopback POST and shares the planner and token contract", async () => {
  const key = credential();
  const readKey = vi.fn(async () => key + "\n");
  const send = vi.fn<typeof fetch>(async () => Response.json(answer));
  const model = await serverModel(
    {
      ...privateHost,
      OPENAI_BASE_URL: "https://example.invalid",
      OPENAI_CUSTOM_HEADERS: "untrusted",
      OPENAI_API_KEY: credential(),
    },
    { readKey, send },
  );
  expect(model).toBeDefined();
  const preview = vi.fn();
  const result = await propose(
    model!,
    { intent: "两分钟后提醒我带工牌", replies: [], sourceId: null },
    undefined,
    Date.now(),
    new AbortController().signal,
    preview,
  );
  expect(result).toMatchObject({
    plan: { outline: { goal: "带工牌" } },
    usage: { input: 42, output: 10, model: "local-small" },
  });
  expect(preview).toHaveBeenCalledWith("带工牌");
  expect(readKey).toHaveBeenCalledWith(privateHost.OMM_SERVER_MODEL_KEY_FILE);
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0]!;
  expect(url).toBe("http://127.0.0.1:8080/v1/chat/completions");
  expect(init).toMatchObject({
    method: "POST",
    redirect: "error",
    headers: { authorization: "Bearer " + key, "content-type": "application/json" },
  });
  const payload: unknown = JSON.parse(String(init?.body));
  expect(payload).toMatchObject({
    model: "local-small",
    stream: false,
    cache_prompt: false,
    max_tokens: 384,
    response_format: { type: "json_schema" },
  });
  expect(payload).not.toHaveProperty("tools");
  for (const privateValue of [key, "example.invalid", "untrusted"])
    expect(JSON.stringify(model) + String(init?.body)).not.toContain(privateValue);
});

it("rejects redirects, transport failures, oversized bodies, partial or misleading responses without retry or preview", async () => {
  const key = credential();
  for (const response of [
    Response.redirect("https://example.invalid/"),
    new Response(key, { status: 503 }),
    new Response(key, { headers: { "content-type": "application/json" } }),
    new Response(JSON.stringify(answer)),
    Response.json({ ...answer, padding: "x".repeat(65536) }),
    Response.json({ ...answer, model: "unexpected" }),
    Response.json({
      ...answer,
      choices: [{ ...choice, message: { ...message, reasoning_content: "private" } }],
    }),
    Response.json({ ...answer, choices: [{ ...choice, finish_reason: "length" }] }),
    Response.json({
      ...answer,
      choices: [{ ...choice, message: { ...message, tool_calls: [{}] } }],
    }),
    Response.json({ ...answer, choices: [{ ...choice, message: { ...message, content: key } }] }),
    Response.json({
      ...answer,
      choices: [{ ...choice, message: { ...message, content: "x".repeat(4097) } }],
    }),
    Response.json({ ...answer, usage: undefined }),
    Response.json({ ...answer, usage: { ...usage, prompt_tokens: 0 } }),
    Response.json({ ...answer, usage: { ...usage, total_tokens: 1 } }),
    undefined,
  ]) {
    const send = vi.fn<typeof fetch>(async () => {
      if (!response) throw new Error(key);
      return response;
    });
    const model = await serverModel(privateHost, { send, readKey: async () => key });
    const input = request();
    await expect(model!.generate(input)).rejects.toThrow(/^Private model request failed$/);
    expect(send).toHaveBeenCalledTimes(1);
    expect(input.preview).not.toHaveBeenCalled();
  }
});

it("propagates aborts before dispatch and rejects a late provider result", async () => {
  const cancel = new AbortController();
  const reason = new Error("cancelled");
  const input = { ...request(), signal: cancel.signal };
  const send = vi.fn<typeof fetch>(async () => {
    cancel.abort(reason);
    return Response.json(answer);
  });
  const model = await serverModel(privateHost, { send, readKey: async () => credential() });
  await expect(model!.generate(input)).rejects.toBe(reason);
  expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await expect(model!.generate(input)).rejects.toBe(reason);
  expect(send).toHaveBeenCalledTimes(1);
  expect(input.preview).not.toHaveBeenCalled();
});

it("opens a single direct socket and never follows a redirect from the loopback server", async () => {
  const key = credential();
  const model = await serverModel(privateHost, { readKey: async () => key });
  for (const statusCode of [200, 307]) {
    const incoming = Object.assign(Readable.from([Buffer.from(JSON.stringify(answer))]), {
      statusCode,
      headers: { "content-type": "application/json", location: "https://example.invalid" },
    });
    httpRequest.mockImplementationOnce(
      (_url: string, _options: object, reply: (response: Readable) => void) =>
        Object.assign(new EventEmitter(), { end: () => reply(incoming) }),
    );
    const result = model!.generate(request());
    if (statusCode === 200)
      await expect(result).resolves.toEqual({ text, inputTokens: 42, outputTokens: 10 });
    else await expect(result).rejects.toThrow("Private model request failed");
    expect(httpRequest).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8080/v1/chat/completions",
      expect.objectContaining({ agent: false, method: "POST", signal: expect.any(AbortSignal) }),
      expect.any(Function),
    );
  }
  expect(httpRequest).toHaveBeenCalledTimes(2);
});

it("passes excess usage to the ledger without an intermediate preview", async () => {
  const input = request();
  const model = await serverModel(privateHost, {
    send: async () =>
      Response.json({
        ...answer,
        usage: { prompt_tokens: 4088, completion_tokens: 10, total_tokens: 4098 },
      }),
    readKey: async () => credential(),
  });
  await expect(model!.generate(input)).resolves.toMatchObject({
    inputTokens: 4088,
    outputTokens: 10,
  });
  expect(input.preview).not.toHaveBeenCalled();
});
