import { expect, it } from "vitest";
import { chatInput, chatCommand } from "../src/models/chat.js";

const binding = "a".repeat(64);
const turn = {
  binding,
  modelRevision: 1,
  model: "test",
  input: 10,
  output: 5,
  contextTurns: 0,
  question: "我的消息",
  answer: "答复",
  intent: "不要把这句话带入下一轮",
};

it("keeps only consecutive complete pairs with the same permission and destination", () => {
  for (const boundary of [
    { ...turn, binding: "b".repeat(64) },
    { ...turn, modelRevision: 2 },
    { ...turn, answer: "长".repeat(1200) },
  ]) {
    const result = chatInput([turn, boundary, turn], "继续", 1, binding, 4096);
    expect(result.contextTurns).toBe(1);
    expect(JSON.parse(result.input)).toEqual({
      history: [{ question: turn.question, answer: turn.answer }],
      message: "继续",
    });
  }
  const result = chatInput(
    Array.from({ length: 8 }, (_, i) => ({ ...turn, question: String(i) })),
    "继续",
    1,
    binding,
    4096,
  );
  expect(result.contextTurns).toBe(6);
  expect(JSON.parse(result.input).history[0].question).toBe("2");
});

it("rejects extra data, forged owner, whitespace and an oversized latest message", () => {
  const command = {
    action: "send",
    revision: 1,
    version: 0,
    message: "你好",
    requestId: crypto.randomUUID(),
  };
  expect(chatCommand.safeParse(command).success).toBe(true);
  for (const extra of [
    { owner: "other" },
    { history: [] },
    { message: " " },
    { message: "多".repeat(1001) },
    { message: "坏\0消息" },
    { version: -1 },
  ])
    expect(chatCommand.safeParse({ ...command, ...extra }).success).toBe(false);
});
