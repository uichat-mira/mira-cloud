import { it, expect, vi } from "vitest";
import { localModel, type LanguageModel } from "@mira-cloud/omm-runtime";
import { requestPlan, propose } from "../src/planning/plan.js";
import { schedule } from "../src/planning/schedule.js";
import { configuredModel } from "../src/planning/service.js";

const now = Date.parse("2026-12-31T20:10:00+08:00");
const endpoint = "http://127.0.0.1:8073/v1";
const input = { intent: "两分钟后提醒我带钥匙", replies: [], sourceId: null };
const draft = { kind: "note", goal: "带钥匙", focus: "", question: "" };
const reply = (text: string, stop = true) => {
  const chunks = [
    {
      choices: [
        {
          index: 0,
          delta: { role: "assistant", content: text },
          finish_reason: stop ? "stop" : null,
        },
      ],
    },
    {
      choices: [],
      usage: {
        prompt_tokens: 48,
        prompt_tokens_details: { cached_tokens: 12 },
        completion_tokens: 18,
        total_tokens: 66,
      },
    },
  ];
  return new Response(
    chunks.map((c) => "data: " + JSON.stringify(c) + "\n\n").join("") + "data: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream" } },
  );
};
const run = (model: LanguageModel, intent = input.intent) =>
  propose(model, { ...input, intent }, undefined, now, new AbortController().signal, () => {});

it("binds Pi AI only to the configured loopback model with no ambient credentials or tools", async () => {
  const send = vi.fn<typeof fetch>(async () => reply(JSON.stringify(draft)));
  const model = localModel(endpoint, "small", send);
  const result = await run(model);
  expect(result).toMatchObject({
    plan: { timing: "soon", outline: draft },
    usage: { model: "small", input: 48, output: 18 },
  });
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0]!;
  expect(String(url)).toBe(endpoint + "/chat/completions");
  expect(init?.redirect).toBe("error");
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer local-only");
  const payload: unknown = JSON.parse(String(init?.body));
  expect(payload).toMatchObject({
    stream: true,
    model: "small",
    response_format: { type: "json_schema" },
  });
  expect(payload).not.toHaveProperty("tools");
  expect(() => localModel("https://example.org/v1", "x")).toThrow();
  expect(() => localModel("http://bad@127.0.0.1:50/v1", "x")).toThrow();
  expect(() =>
    configuredModel({
      NODE_ENV: "production",
      OMM_HOST: "isolated",
      OMM_PLAN_MODEL: "x",
      OMM_PLAN_URL: endpoint,
    }),
  ).toThrow();
  expect(configuredModel({})).toBeUndefined();
  expect(requestPlan.safeParse({ ...input, provider: "x" }).success).toBe(false);
});
it("rejects partial streams, invalid envelopes and retryable errors without replay", async () => {
  for (const response of [
    reply(JSON.stringify(draft), false),
    reply("{"),
    reply(JSON.stringify({ ...draft, action: "confirm" })),
    new Response("", { status: 503 }),
  ]) {
    const send = vi.fn<typeof fetch>(async () => response);
    await expect(run(localModel(endpoint, "model", send))).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  }
  const send = vi.fn<typeof fetch>();
  await expect(
    propose(
      localModel(endpoint, "model", send),
      input,
      undefined,
      now,
      AbortSignal.abort(),
      () => {},
    ),
  ).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
it("preserves Shanghai calendar boundaries and does not guess missing deadlines", () => {
  expect(schedule("明天下午三点半提醒我", now)).toMatchObject({
    timing: "once",
    deadline: Date.parse("2027-01-01T15:30:00+08:00"),
  });
  expect(schedule("明早九点\n改成明晚八点", now)).toMatchObject({
    deadline: Date.parse("2027-01-01T20:00:00+08:00"),
  });
  for (const text of ["提醒我", "每天九点", "今天上午八点", "明天25:61"])
    expect(schedule(text, now).timing).toBe("pending");
});
it("never presents source-dependent work as a clock check or grants an external action", async () => {
  const model = localModel(endpoint, "small", async () => reply(JSON.stringify(draft)));
  expect((await run(model, "每两小时检查本机运行情况，明早九点交付")).plan).toMatchObject({
    timing: "overnight",
    intervalHours: 2,
    outline: { kind: "night" },
  });
  for (const s of ["行业晨报", "行情资讯", "查看我的邮件"])
    expect((await run(model, s + "，明早九点")).plan.outline.kind).toBe("research");
  expect((await run(model, "两分钟后发送邮件")).plan.outline.kind).toBe("external");
  expect((await run(model, "提醒我")).plan.outline.question).not.toBe("");
});
it("keeps edited terms on content changes and changes only the requested scheduling fields", async () => {
  const previous = {
    goal: "记得带工牌",
    kind: "note" as const,
    focus: "",
    timing: "once" as const,
    deadline: now + 3600000,
    intervalHours: 1 as const,
  };
  const model = localModel(endpoint, "small", async (_url, init) => {
    expect(String(init?.body)).toContain(previous.goal);
    expect(String(init?.body)).not.toContain(input.intent);
    return reply(
      JSON.stringify({ ...draft, goal: "两分钟后提醒我带工牌和钥匙", question: "空串" }),
    );
  });
  const revise = (text: string) =>
    propose(
      model,
      { ...input, previous, replies: [text] },
      undefined,
      now,
      new AbortController().signal,
      () => {},
    );
  expect((await revise("还要带钥匙")).plan).toMatchObject({
    deadline: previous.deadline,
    outline: { goal: "带工牌和钥匙", question: "" },
  });
  expect((await revise("改为两分钟后")).plan).toMatchObject({ timing: "soon", deadline: null });
  expect((await revise("改在明晚")).plan.timing).toBe("pending");
  const night = schedule("明早九点，每两小时检查", now);
  expect(schedule("明早九点", now, night, "加上异常次数")).toEqual(night);
  expect(schedule("明早九点", now, night, "改成每小时")).toEqual({ ...night, intervalHours: 1 });
});

it("keeps the user's explicit research scope when a small model repeats an older summary", async () => {
  const model = localModel(endpoint, "small", async () =>
    reply(JSON.stringify({ kind: "night", goal: "整理行业晨报", focus: "行业", question: "" })),
  );
  const topic = "只关注开源工具的新版发布和用户反馈";
  const result = await propose(
    model,
    { ...input, intent: "明早九点给我一份行业晨报", replies: [topic] },
    undefined,
    now,
    new AbortController().signal,
    () => {},
  );
  expect(result.plan).toMatchObject({
    timing: "once",
    outline: { kind: "research", focus: topic, replies: [topic] },
  });
});

it("preserves a requested two-hour research cadence through scope edits", async () => {
  const model = localModel(endpoint, "small", async () => reply(JSON.stringify(draft)));
  const intent = "每两小时读取邮件，明早九点整理资料";
  const { plan } = await run(model, intent);
  expect(plan).toMatchObject({
    timing: "overnight",
    intervalHours: 2,
    outline: { kind: "research" },
  });
  const {
    timing,
    deadline,
    intervalHours,
    outline: { goal, focus, kind },
  } = plan;
  const edit = await propose(
    model,
    {
      ...input,
      intent,
      previous: { timing, deadline, intervalHours, goal, focus, kind },
      replies: ["只看开源周报"],
    },
    undefined,
    now,
    new AbortController().signal,
    () => {},
  );
  expect(edit.plan).toMatchObject({ timing: "overnight", intervalHours: 2, deadline });
});
