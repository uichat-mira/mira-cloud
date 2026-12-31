import { sql } from "drizzle-orm";
import {
  check,
  boolean,
  pgPolicy,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

// Cloud Core owns only a new local metadata record. This does not mirror Cloud Pi Runs.
export const taskMetadata = pgTable(
  "task_metadata",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerAccountRef: varchar("owner_account_ref", { length: 128 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
    definitionHash: varchar("definition_hash", { length: 64 }).notNull(),
    specVersion: integer("spec_version").notNull().default(1),
    description: text("description").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("task_metadata_owner_key_uq").on(table.ownerAccountRef, table.idempotencyKey),
    check("task_metadata_owner_nonblank", sql.raw('length(trim("owner_account_ref")) > 0')),
    check("task_metadata_key_nonblank", sql.raw('length(trim("idempotency_key")) > 0')),
    check("task_metadata_hash_sha256", sql.raw("\"definition_hash\" ~ '^[0-9a-f]{64}$'")),
    check("task_metadata_spec_positive", sql.raw('"spec_version" >= 1')),
    check("task_metadata_description_nonblank", sql.raw('length(trim("description")) > 0')),
  ],
);
export type TaskMetadata = typeof taskMetadata.$inferSelect;

function privateRows(name: string, column: ReturnType<typeof sql>, setting: "owner" | "browser") {
  const match = sql`${column} = current_setting(${sql.raw("'omm." + setting + "'")}, true)`;
  return pgPolicy(name, { for: "all", using: match, withCheck: match });
}

export const spaces = pgTable(
  "omm_spaces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    owner: text("owner").notNull().unique(),
    marker: uuid("marker").defaultRandom().notNull(),
    node: text("node").notNull(),
    volume: uuid("volume").notNull(),
    hostingEpoch: uuid("hosting_epoch").defaultRandom().notNull(),
    active: boolean("active").notNull().default(false),
  },
  (t) => [privateRows("space_owner", sql`${t.owner}`, "owner")],
).enableRLS();

export const terminals = pgTable(
  "omm_terminals",
  {
    id: uuid("id").primaryKey(),
    owner: text("owner")
      .notNull()
      .references(() => spaces.owner),
    purpose: text("purpose", { enum: ["interactive", "offline"] }).notNull(),
    version: integer("version").notNull().default(1),
    sealed: text("sealed").notNull(),
    phase: text("phase", { enum: ["active", "refreshing", "uncertain"] })
      .notNull()
      .default("active"),
    changed: timestamp("changed", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("one_hosted_terminal")
      .on(t.owner)
      .where(sql`${t.purpose} = 'offline'`),
    check("terminal_kind", sql`${t.purpose} in ('interactive','offline')`),
    check("terminal_phase", sql`${t.phase} in ('active','refreshing','uncertain')`),
    privateRows("terminal_owner", sql`${t.owner}`, "owner"),
  ],
).enableRLS();

export const browsers = pgTable(
  "omm_browsers",
  {
    slot: text("slot").primaryKey(),
    binding: text("binding"),
    flow: text("flow"),
    attempt: uuid("attempt"),
    until: timestamp("until", { withTimezone: true }).notNull(),
  },
  (t) => [privateRows("browser_slot", sql`${t.slot}`, "browser")],
).enableRLS();
