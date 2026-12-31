import { z } from "zod";
const occurrence = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/);
const id = z.string().regex(/^work-[0-9a-f-]{36}$/);
const version = z.int().nonnegative();
export const edits = z
  .discriminatedUnion("action", [
    z.object({ action: z.literal("read"), occurrence: id }).strict(),
    z
      .object({
        action: z.literal("save"),
        occurrence: id,
        version,
        intent: z
          .string()
          .trim()
          .min(1)
          .max(2000)
          .regex(/^[^\p{Cs}]+$/u)
          .refine((t) => !t.includes("\0")),
        sourceId: id.nullable(),
        intervalHours: z.union([z.literal(1), z.literal(2)]).default(1),
        timing: z.enum(["soon", "once", "overnight"]),
        deadline: z.int().positive().max(8640000000000000).nullable(),
      })
      .strict(),
  ])
  .refine(
    (e) =>
      e.action === "read" ||
      ((e.timing === "overnight" || e.intervalHours === 1) &&
        (e.timing === "soon"
          ? e.deadline === null
          : e.deadline !== null &&
            (e.timing !== "overnight" || e.deadline % 86400000 === 3600000))),
  );
export const command = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("schedule"),
      occurrence: occurrence.refine((k) => !k.startsWith("work-")),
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
  z.object({ action: z.literal("confirm"), occurrence: id, version: version.positive() }).strict(),
  z.object({ action: z.enum(["pause", "resume", "end"]), occurrence }).strict(),
]);
export type Command = z.infer<typeof command>;
