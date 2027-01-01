import { arr, compile, int, lit, nullable, nul, obj, opt, str } from "@earendil-works/pi-schema";

const open = { open: true };
const count = int({ minimum: 1, maximum: 2147483647 });
const usage = obj({ prompt_tokens: count, completion_tokens: count, total_tokens: count }, open);
const choice = obj(
  {
    index: opt(lit(0)),
    delta: obj(
      {
        role: opt(lit("assistant")),
        content: opt(nullable(str())),
        refusal: opt(nul()),
        function_call: opt(nul()),
        tool_calls: opt(nul()),
      },
      open,
    ),
    finish_reason: opt(nullable(lit("stop"))),
  },
  open,
);
const chunk = compile(
  obj(
    {
      model: opt(str()),
      choices: arr(choice, { maxItems: 1 }),
      usage: opt(nullable(usage)),
    },
    open,
  ),
);

// Pi normalizes cached tokens and recomputes the total. Check the original
// provider accounting and identity too, before accepting its normalized result.
export function streamReceipt(name: string, requireName: boolean) {
  let identified = !requireName;
  let ended = false;
  let reported: { prompt_tokens: number; completion_tokens: number } | undefined;
  return {
    observe(value: unknown) {
      if (!chunk.check(value)) throw new Error("Invalid completion event");
      if (value.model !== undefined) {
        if (value.model !== name) throw new Error("Unexpected model");
        identified = true;
      }
      const part = value.choices[0];
      if (part) {
        if (ended) throw new Error("Unexpected completion after stop");
        ended = part.finish_reason === "stop";
      }
      if (value.usage && ended) {
        if (reported) throw new Error("Duplicate model usage");
        const { prompt_tokens, completion_tokens, total_tokens } = value.usage;
        if (prompt_tokens + completion_tokens !== total_tokens)
          throw new Error("Inconsistent model usage");
        reported = value.usage;
      }
    },
    verify(input: number, output: number) {
      if (
        !identified ||
        !ended ||
        !reported ||
        reported.prompt_tokens !== input ||
        reported.completion_tokens !== output
      )
        throw new Error("Incomplete model receipt");
    },
  };
}
