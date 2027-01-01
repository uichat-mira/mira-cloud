import { z } from "zod";
import type { SpaceHost } from "../host/host.js";
import { Changed } from "../identity/platform.js";
import type { ModelCenter } from "./center.js";
import { revision } from "./contract.js";

const version = z.int().nonnegative();
const content = z
  .string()
  .trim()
  .regex(/^[^\p{Cs}]*$/u)
  .refine((s) => !s.includes("\0"));
const message = content.min(1).max(1000);
const reply = z.strictObject({
  answer: content.min(1).max(3200),
  intent: content.max(1000),
});
const turn = reply.extend({
  question: message,
  model: z.string().min(1),
  modelRevision: revision,
  input: z.int().positive(),
  output: z.int().positive(),
  contextTurns: z.int().min(0).max(6),
});
// Restores exclude model settings. A new provider may reuse a revision number.
const savedTurn = turn.extend({ binding: z.string().regex(/^[a-f0-9]{64}$/) });
const retained = 40;
const history = z.array(savedTurn).max(retained);
type Turn = z.infer<typeof savedTurn>;
const publicTurn = z.object(turn.shape);
function visible(value: Turn) {
  return publicTurn.parse(value);
}
type Actor = { owner: string; valid: (completed?: boolean) => Promise<void> };
export const chatCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("clear"), version }),
  z.strictObject({
    action: z.literal("send"),
    version,
    revision,
    requestId: z.uuid(),
    message,
  }),
]);

const system =
  "你是 Mira，和用户自然对话。用中文简洁、具体地回答或追问。这里是私人工作台的讨论入口。工作台支持将对话转为可编辑的委托，用户选择来源、核对并确认后，系统才会在后台定时检查和交付私人晨报。聊天没有执行权限，不能声称已创建、已读取或已安排，也不能代发消息。历史对话仅作上下文。仅返回 JSON。answer 是纯文本答复。用户明确要交代工作时，answer 简要复述安排并引导用户转为委托、核对后确认；intent 用用户口吻写出完整委托，保留用户指定的时间、范围和最新修改。用户只想讨论时，直接回答，intent 留空。";
const schema = {
  type: "object",
  properties: { answer: { type: "string" }, intent: { type: "string" } },
  required: ["answer", "intent"],
  additionalProperties: false,
};

// Only send whole recent pairs from the current settings revision. Never
// forward metadata, work records or a prior provider's transcript.
export function chatInput(
  turns: readonly Turn[],
  current: string,
  rev: number,
  binding: string,
  context: number,
) {
  const recent: { question: string; answer: string }[] = [];
  const pack = () => JSON.stringify({ history: recent, message: current });
  for (const t of turns.slice(-6).reverse()) {
    if (t.modelRevision !== rev || t.binding !== binding) break;
    recent.unshift({ question: t.question, answer: t.answer });
    if (Buffer.byteLength(pack()) > Math.floor(context / 2)) {
      recent.shift();
      break;
    }
  }
  return { input: pack(), contextTurns: recent.length };
}

export function conversations(center: ModelCenter, host: Pick<SpaceHost, "chat">) {
  async function load(actor: Actor) {
    const snapshot = await host.chat(actor.owner, actor.valid);
    const turns = history.parse(snapshot.turns);
    await actor.valid();
    return { version: snapshot.version, turns };
  }
  async function read(actor: Actor) {
    const { version, turns } = await load(actor);
    return { version, turns: turns.map(visible) };
  }
  async function change(actor: Actor, cmd: z.infer<typeof chatCommand>, cancel: AbortSignal) {
    const { owner, valid } = actor;
    if (cmd.action === "clear") {
      const cleared = await host.chat(owner, valid, { version: cmd.version, turns: [] });
      await valid();
      return { version: cleared.version, turns: [] };
    }
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(35000)]);
    return center.exclusive(owner, async () => {
      const { turns, version } = await load(actor);
      if (version !== cmd.version) throw new Changed();
      const { model, context, binding } = await center.resolve(owner, "chat-" + cmd.requestId, {
        scene: "chat",
        revision: cmd.revision,
        valid,
      });
      const { input, contextTurns } = chatInput(turns, cmd.message, cmd.revision, binding, context);
      signal.throwIfAborted();
      const result = await model.generate({ system, input, schema, signal, preview: () => {} });
      const response = reply.parse(JSON.parse(result.text));
      const next = [
        ...turns,
        {
          binding,
          question: cmd.message,
          ...response,
          model: model.name,
          modelRevision: cmd.revision,
          input: result.inputTokens,
          output: result.outputTokens,
          contextTurns,
        },
      ].slice(-retained);
      await valid(true);
      const beforeSave = async () => {
        await center.checkRevision(owner, cmd.revision);
        await valid();
        signal.throwIfAborted();
      };
      const saved = await host.chat(owner, beforeSave, { version, turns: next });
      await valid();
      return { version: saved.version, turns: next.map(visible) };
    });
  }
  return { read, change };
}
