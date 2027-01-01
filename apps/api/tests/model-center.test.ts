import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { random } from "../src/identity/platform.js";
import {
  initial,
  InvalidSettings,
  ModelUnavailable,
  submission,
  updateSettings,
  publicSettings,
  selected,
} from "../src/models/contract.js";
import { destination, limits } from "../src/models/dispatch.js";
import { modelEndpoints, directModel } from "../src/models/endpoint.js";

const id = randomUUID();
const baseUrl = "http://127.0.0.1:9010/v1";
const isolated = {
  NODE_ENV: "test",
  OMM_HOST: "isolated",
  OMM_IDENTITY: "on",
  OMM_MODEL_ENDPOINTS: baseUrl,
};
const cloud = {
  ...isolated,
  NODE_ENV: "production",
  OMM_HOST: "private",
  OMM_MODEL_ENDPOINTS: "https://provider.example/api/v1",
};
const model = { id: "sample", context: 4096, output: 512, inputPrice: 0.82, outputPrice: 2 };
const provider = { id, name: "本机", baseUrl, models: [model] };
const apiKey = random();
const binding = { providerId: id, modelId: model.id };
const input = {
  ...initial(20000),
  allowPlanning: true,
  roles: { default: binding, light: null, deep: null },
  providers: [{ ...provider, apiKey }],
};
const saved = updateSettings(initial(20000), input, [baseUrl], 20000);

it("separates trusted endpoints, loopback tests and the original fixed model path", () => {
  expect(modelEndpoints({})).toBeUndefined();
  expect(modelEndpoints(isolated)).toEqual([baseUrl]);
  expect(modelEndpoints(cloud)).toEqual([cloud.OMM_MODEL_ENDPOINTS]);
  for (const endpoint of [
    baseUrl,
    "https://127.0.0.1/v1",
    "https://[::1]/v1",
    "https://user@a.example/v1",
    "https://service.example/v1#",
    "https://service.example/v1?x=1",
    "https://a.example/../v1",
    "https://host.example:8123/v1",
    "https://a.example/%2e%2e/v1",
  ]) {
    expect(() => modelEndpoints({ ...cloud, OMM_MODEL_ENDPOINTS: endpoint })).toThrow();
  }
  expect(() =>
    modelEndpoints({ ...isolated, OMM_MODEL_ENDPOINTS: "http://localhost/v1" }),
  ).toThrow();
  expect(() => modelEndpoints({ ...isolated, OMM_PLAN_MODEL: "example" })).toThrow();
  expect(() => modelEndpoints({ ...cloud, OMM_SERVER_MODEL: "example" })).toThrow();
  expect(() => modelEndpoints({ ...isolated, NODE_ENV: "production" })).toThrow();
});

it("rejects credentials on a different provider, changed destination, missing role and unsupported prices", () => {
  expect(JSON.stringify(publicSettings(saved))).not.toContain(apiKey);
  expect(selected(saved, "brief")).toBeUndefined();
  const changed = "http://127.0.0.1:9020/v1";
  for (const next of [
    { ...provider, id: randomUUID() },
    { ...provider, baseUrl: changed },
  ]) {
    expect(() =>
      updateSettings(saved, { ...input, providers: [next] }, [baseUrl, changed], 20000),
    ).toThrow(InvalidSettings);
  }
  expect(() =>
    updateSettings(
      saved,
      { ...input, providers: [provider], routes: { plan: "deep", brief: "default" } },
      [baseUrl],
      20000,
    ),
  ).toThrow(InvalidSettings);
  expect(submission.safeParse({ ...input, owner: "forged" }).success).toBe(false);
  expect(
    submission.safeParse({
      ...input,
      providers: [{ ...provider, models: [{ ...model, inputPrice: 0.0001 }] }],
    }).success,
  ).toBe(false);
  expect(() =>
    updateSettings(
      saved,
      {
        ...input,
        providers: [
          {
            ...provider,
            baseUrl: cloud.OMM_MODEL_ENDPOINTS,
            apiKey,
            models: [{ ...model, inputPrice: 0 }],
          },
        ],
      },
      [cloud.OMM_MODEL_ENDPOINTS],
      20000,
    ),
  ).toThrow(InvalidSettings);
  expect(() => updateSettings(saved, input, [baseUrl], 19999)).toThrow(InvalidSettings);
});

it("does not silently fall back across roles and keeps prices out of the destination fingerprint", () => {
  const brief = { ...model, id: "writer" };
  const settings = updateSettings(
    saved,
    {
      ...input,
      providers: [{ ...provider, models: [model, brief] }],
      roles: { ...input.roles, deep: { providerId: id, modelId: brief.id } },
      allowBriefing: true,
      routes: { plan: "default", brief: "deep" },
    },
    [baseUrl],
    20000,
  );
  const plan = selected(settings, "plan")!;
  const writer = selected(settings, "brief")!;
  expect(plan.model.id).toBe(model.id);
  expect(writer.model.id).toBe(brief.id);
  expect(destination(plan)).not.toBe(destination(writer));
  expect(destination({ ...plan, model: { ...model, outputPrice: 30 } })).toBe(destination(plan));
  expect(destination({ ...plan, provider: { ...plan.provider, id: randomUUID() } })).not.toBe(
    destination(plan),
  );
});

it("rotates the private binding on key replacement and revocation, retaining it for budget edits", () => {
  const request = { ...input, providers: [provider], allowBriefing: true };
  const edit = (prev: typeof saved, change = request) =>
    updateSettings(prev, change, [baseUrl], 20000);
  const bound = (s: typeof saved) => destination(selected(s, "brief")!);
  const active = edit(saved);
  expect(JSON.stringify(publicSettings(active))).not.toContain("connectionId");
  expect(bound(edit(active, { ...request, moneyLimit: 50000 }))).toBe(bound(active));
  const changed = { ...request, providers: [{ ...provider, apiKey: random() }] };
  expect(bound(edit(active, changed))).not.toBe(bound(active));
  const disabled = edit(active, { ...request, allowBriefing: false });
  expect(bound(edit(disabled))).not.toBe(bound(active));
});

it("scales admission by scene, protects explicit context bounds and never truncates the instruction", () => {
  const small = { system: "test", input: "hello" };
  const bigger = { ...small, input: "委托".repeat(400) };
  expect(limits(model, "probe", small, baseUrl)).toEqual({ context: 2048, output: 32 });
  expect(limits(model, "probe", small, cloud.OMM_MODEL_ENDPOINTS)).toEqual({
    context: 4096,
    output: 32,
  });
  expect(limits(model, "plan", bigger, baseUrl)).toEqual({ context: 4096, output: 512 });
  expect(limits({ ...model, output: 1800 }, "brief", bigger, baseUrl).output).toBe(1024);
  expect(() => limits(model, "plan", { ...small, input: "测试".repeat(2000) }, baseUrl)).toThrow();
});

it("only allows exact model paths and rejects redirects and unrelated operations before connecting", async () => {
  const send = directModel(baseUrl, apiKey, [baseUrl], async () => {
    throw Error("must not be reached");
  });
  for (const url of [baseUrl + "/models?x=1", baseUrl + "/chat/completions", baseUrl + "/files"]) {
    await expect(
      send(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(500) }),
    ).rejects.toBeInstanceOf(ModelUnavailable);
  }
  expect(() => directModel(baseUrl, apiKey, [], async () => {})).toThrow();
});
