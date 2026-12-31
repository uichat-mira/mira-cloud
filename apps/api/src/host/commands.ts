import { z } from "zod";
const occurrence = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/);
export const command = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("schedule"),
      occurrence,
      dueAt: z.int().positive().max(8640000000000000),
      content: z.discriminatedUnion("kind", [
        z
          .object({ kind: z.literal("receipt"), body: z.string().trim().min(1).max(16384) })
          .strict(),
        z.object({ kind: z.literal("overnight") }).strict(),
      ]),
      source: z
        .object({ appId: z.string().min(1).max(160), serviceId: z.string().min(1).max(64) })
        .strict()
        .optional(),
    })
    .strict(),
  z.object({ action: z.enum(["pause", "resume", "end"]), occurrence }).strict(),
]);
export type Command = z.infer<typeof command>;
