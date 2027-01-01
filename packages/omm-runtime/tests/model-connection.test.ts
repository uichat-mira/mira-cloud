import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { compatibleModel, discoverModels, localModel, type ModelRequest } from "../src/index.ts";

const entry = {
  apiKey: randomUUID(),
  name: "org/model-v2:1",
  context: 8192,
  output: 768,
  baseUrl: "https://models.example.org/tenant/v1",
};
const request: ModelRequest = {
  system: "Answer with JSON",
  input: "Print OK",
  preview: () => {},
  schema: { type: "object", properties: { answer: { type: "string" } } },
  signal: new AbortController().signal,
};
const content = '{"answer":"OK"}';
const delta = (text: string, stop = true) => ({
  model: entry.name,
  choices: [{ index: 0, delta: { content: text }, finish_reason: stop ? "stop" : null }],
});
const report = {
  model: entry.name,
  choices: [],
  usage: {
    prompt_tokens: 48,
    prompt_tokens_details: { cached_tokens: 12 },
    completion_tokens: 8,
    total_tokens: 56,
  },
};
function reply(...chunks: object[]) {
  const parts = chunks.map((c) => "data: " + JSON.stringify(c) + "\n\n");
  return new Response(parts.join("") + "data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}

test("catalog projects known limits, filters invalid IDs and bounds distinct models", async () => {
  let calls = 0;
  const models = await discoverModels({
    ...entry,
    signal: request.signal,
    async send(url, init) {
      calls++;
      assert.equal(url, entry.baseUrl + "/models");
      assert.equal(init?.method, "GET");
      assert.equal(init?.redirect, "error");
      assert.equal(init?.body, undefined);
      assert.deepEqual(init?.headers, {
        accept: "application/json",
        authorization: "Bearer " + entry.apiKey,
      });
      return Response.json({
        data: [
          { id: "a", context_window: 8192, context_length: 11, max_output_tokens: 256 },
          { id: "a", context_window: 23 },
          { id: "b", context_length: 4096, display_name: entry.apiKey },
          { id: "c", limit: { context: 2048, output: 512 } },
          { id: "d", context_window: "oops", max_output_tokens: -1 },
          { id: "<html>" },
          { id: "" },
          ...Array.from({ length: 300 }, (_, i) => ({ id: "test/" + i })),
        ],
      });
    },
  });
  assert.equal(calls, 1);
  assert.equal(models.length, 256);
  assert.deepEqual(models.slice(0, 5), [
    { id: "a", context: 8192, output: 256 },
    { id: "b", context: 4096 },
    { id: "c", context: 2048, output: 512 },
    { id: "d" },
    { id: "test/0" },
  ]);
});

test("catalog errors cannot return a key, a response dump or a redirect target", async () => {
  for (const response of [
    Response.redirect("https://models.example.org/next"),
    Response.json({ data: [{ id: entry.apiKey }] }),
    Response.json({ models: [] }),
    Response.json({ data: [], large: "x".repeat(512 * 1024) }),
    new Response(entry.apiKey, { status: 401 }),
    new Response("{}", { headers: { "content-type": "text/html" } }),
    new Error(entry.apiKey),
  ]) {
    await assert.rejects(
      discoverModels({
        ...entry,
        signal: request.signal,
        send: async () => {
          if (response instanceof Error) throw response;
          return response;
        },
      }),
      { message: "Model discovery failed" },
    );
  }
});

test("managed Pi streaming keeps the injected endpoint, drops ambient credentials and returns the accounted total", async () => {
  const custom = process.env["OPENAI_CUSTOM_HEADERS"];
  const org = process.env["OPENAI_ORG_ID"];
  process.env["OPENAI_CUSTOM_HEADERS"] = "X-Other-Token: " + randomUUID();
  process.env["OPENAI_ORG_ID"] = randomUUID();
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const previews: string[] = [];
  try {
    const model = compatibleModel({
      ...entry,
      async send(url, init) {
        calls.push({ url: String(url), init });
        return reply(delta(content.slice(0, 8), false), delta(content.slice(8)), report);
      },
    });
    const result = await model.generate({ ...request, preview: (t) => previews.push(t) });
    assert.deepEqual(result, { text: content, inputTokens: 48, outputTokens: 8 });
  } finally {
    if (custom === undefined) delete process.env["OPENAI_CUSTOM_HEADERS"];
    else process.env["OPENAI_CUSTOM_HEADERS"] = custom;
    if (org === undefined) delete process.env["OPENAI_ORG_ID"];
    else process.env["OPENAI_ORG_ID"] = org;
  }
  assert.deepEqual(previews, [content]);
  assert.equal(calls.length, 1);
  const call = calls[0]!;
  assert.equal(call.url, entry.baseUrl + "/chat/completions");
  assert.equal(call.init?.method, "POST");
  assert.equal(call.init.redirect, "error");
  assert.deepEqual(call.init.headers, {
    accept: "text/event-stream",
    "content-type": "application/json",
    authorization: "Bearer " + entry.apiKey,
  });
  const body = String(call.init.body);
  assert.ok(!body.includes(entry.apiKey));
  const payload: unknown = JSON.parse(body);
  assert.deepEqual(payload, {
    messages: [
      { role: "system", content: request.system },
      { role: "user", content: request.input },
    ],
    model: entry.name,
    stream: true,
    stream_options: { include_usage: true },
    temperature: 0,
    max_tokens: entry.output,
    response_format: {
      type: "json_schema",
      json_schema: { name: "arrangement", strict: true, schema: request.schema },
    },
  });
});

test("the isolated Pi binding retains incremental previews and disables llama prompt reuse", async () => {
  const baseUrl = "http://127.0.0.1:8080/v1";
  const previews: string[] = [];
  const model = localModel(baseUrl, "local", async (_url, init) => {
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer local-only");
    assert.ok(String(init?.body).includes('"cache_prompt":false'));
    return reply(
      { choices: delta("a", false).choices },
      { choices: delta("b").choices },
      { choices: [], usage: report.usage },
    );
  });
  const result = await model.generate({ ...request, preview: (t) => previews.push(t) });
  assert.equal(result.text, "ab");
  assert.deepEqual(previews, ["a", "ab"]);
});

test("rejects malformed bindings and cancellation before sending", async () => {
  let calls = 0;
  const send = async () => {
    calls++;
    return Response.json({});
  };
  for (const bad of [
    { baseUrl: "http://models.example.org/v1" },
    { baseUrl: "https://models.example.org/v1/" },
    { baseUrl: "https://other@models.example.org/v1" },
    { baseUrl: entry.baseUrl + "?key=1" },
    { baseUrl: entry.baseUrl + "#hint" },
    { baseUrl: "https://models.example.org/other" },
    { apiKey: "" },
    { apiKey: "x\ny" },
    { name: "x y" },
    { name: entry.apiKey },
    { context: 2047 },
    { context: 32769 },
    { output: 31 },
    { output: 2049 },
    { context: 2048, output: 2048 },
  ])
    assert.throws(() => compatibleModel({ ...entry, send, ...bad }));
  const signal = AbortSignal.abort();
  await assert.rejects(compatibleModel({ ...entry, send }).generate({ ...request, signal }));
  await assert.rejects(discoverModels({ ...entry, send, signal }));
  assert.equal(calls, 0);
});

test("incomplete, untrusted or oversized model replies never preview, replay or leak", async () => {
  const first = entry.apiKey.slice(0, 10),
    second = entry.apiKey.slice(10);
  const escaped = "\\u" + first.charCodeAt(0).toString(16).padStart(4, "0") + entry.apiKey.slice(1);
  for (const response of [
    reply(delta(content, false), report),
    reply(delta(content)),
    reply(report, delta(content)),
    reply(delta(content), report, report),
    reply({ ...delta(content), model: "other" }, report),
    reply(delta(content), { ...report, model: "other" }),
    reply({ choices: delta(content).choices }, { choices: [], usage: report.usage }),
    reply(delta(content), { ...report, usage: { ...report.usage, total_tokens: 123 } }),
    reply(
      { ...delta(content), choices: [...delta(content).choices, ...delta(content).choices] },
      report,
    ),
    reply(
      {
        model: entry.name,
        choices: [{ delta: { content, reasoning_content: "no" }, finish_reason: "stop" }],
      },
      report,
    ),
    reply(delta(first, false), delta(second), report),
    reply(delta('{"secret":"' + escaped + '"}'), report),
    reply(delta("x".repeat(4097)), report),
    reply({ ...delta(content), extra: "x".repeat(2 * 1024 * 1024) }, report),
    new Response(entry.apiKey, { status: 503 }),
    new Error(entry.apiKey),
  ]) {
    const previews: string[] = [];
    let calls = 0;
    const model = compatibleModel({
      ...entry,
      async send() {
        calls++;
        if (response instanceof Error) throw response;
        return response;
      },
    });
    await assert.rejects(model.generate({ ...request, preview: (t) => previews.push(t) }), {
      message: "Model generation failed",
    });
    assert.deepEqual(previews, []);
    assert.equal(calls, 1);
  }
});

test("known overages reach the meter but never the preview", async () => {
  const usage = { prompt_tokens: 28, completion_tokens: 900, total_tokens: 928 };
  const model = compatibleModel({
    ...entry,
    async send() {
      return reply(delta(content), { ...report, usage });
    },
  });
  const result = await model.generate({
    ...request,
    preview: () => assert.fail("overage preview"),
  });
  assert.equal(result.outputTokens, 900);
});

test("refuses verbose SDK logging or an accidental credential in the prompt before transmission", async () => {
  const original = process.env["OPENAI_LOG"];
  let calls = 0;
  const model = compatibleModel({
    ...entry,
    async send() {
      calls++;
      return reply(delta(content), report);
    },
  });
  try {
    process.env["OPENAI_LOG"] = "debug";
    await assert.rejects(model.generate(request), { message: "Model generation failed" });
    process.env["OPENAI_LOG"] = "off";
    await assert.rejects(model.generate({ ...request, input: entry.apiKey }), {
      message: "Model generation failed",
    });
  } finally {
    if (original === undefined) delete process.env["OPENAI_LOG"];
    else process.env["OPENAI_LOG"] = original;
  }
  assert.equal(calls, 0);
});

test("mid-stream cancellation interrupts the response without publishing partial content", async () => {
  const cancel = new AbortController();
  const previews: string[] = [];
  let aborted = false;
  const model = compatibleModel({
    ...entry,
    async send(_url, init) {
      init?.signal?.addEventListener(
        "abort",
        () => {
          aborted = true;
        },
        { once: true },
      );
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode("data: " + JSON.stringify(delta(content, false)) + "\n\n"),
          );
          setImmediate(() => cancel.abort());
        },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    },
  });
  await assert.rejects(
    model.generate({ ...request, signal: cancel.signal, preview: (t) => previews.push(t) }),
    { message: "Model generation failed" },
  );
  assert.ok(aborted);
  assert.deepEqual(previews, []);
});
