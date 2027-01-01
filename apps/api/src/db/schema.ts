import { sql } from "drizzle-orm";
import {
  check,
  index,
  primaryKey,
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

function privateRows(
  name: string,
  column: ReturnType<typeof sql>,
  setting: "owner" | "browser" | "node",
) {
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
    registered: boolean("host_registered").notNull().default(false),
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

// Only the next space wake is projected. All task state belongs to Pi.
export const wakes = pgTable(
  "omm_wakes",
  {
    spaceId: uuid("space_id")
      .primaryKey()
      .references(() => spaces.id),
    node: text("node").notNull(),
    writer: uuid("writer"),
    epoch: integer("lease_epoch").notNull().default(0),
    events: integer("event_seq").notNull().default(0),
    until: timestamp("lease_until", { withTimezone: true }),
    next: timestamp("next_wake_at", { withTimezone: true }),
    dirty: boolean("dirty").notNull().default(true),
    retry: timestamp("retry_at", { withTimezone: true }),
    fault: text("fault"),
    failures: integer("failures").notNull().default(0),
  },
  (t) => [
    index("omm_wake_due").on(t.node, t.next),
    index("omm_wake_dirty")
      .on(t.node, t.retry, t.until)
      .where(sql`${t.dirty}`),
    check("lease_pair", sql`(${t.until} is null) = (${t.writer} is null)`),
    privateRows("wake_node", sql`${t.node}`, "node"),
  ],
).enableRLS();

// Keep sealed provider credentials out of the space inventory and recovery dumps.
export const modelSettings = pgTable(
  "omm_model_settings",
  {
    owner: text("owner")
      .primaryKey()
      .references(() => spaces.owner),
    revision: integer("revision").notNull(),
    sealed: text("sealed").notNull(),
  },
  (t) => [
    privateRows("model_settings_owner", sql`${t.owner}`, "owner"),
    check("model_settings_valid", sql`${t.revision} > 0 and length(${t.sealed}) > 0`),
  ],
).enableRLS();

export const charges = pgTable(
  "omm_charges",
  {
    owner: text("owner")
      .notNull()
      .references(() => spaces.owner),
    occurrence: text("occurrence").notNull(),
    operation: text("operation").notNull(),
    period: text("period").notNull(),
    reserved: integer("reserved").notNull(),
    actual: integer("actual"),
    model: text("model"),
    providerId: text("provider_id"),
    modelRole: text("model_role"),
    modelRevision: integer("model_revision"),
    inputNano: integer("input_nano"),
    outputNano: integer("output_nano"),
    reservedTokens: integer("reserved_tokens").notNull().default(0),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    state: text("state", { enum: ["reserved", "unknown", "settled"] }).notNull(),
    started: timestamp("started", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.owner, t.occurrence, t.operation] }),
    index("omm_charge_month").on(t.owner, t.period),
    privateRows("cost_owner", sql`${t.owner}`, "owner"),
    check(
      "charge_state",
      sql`${t.reserved} >= 0 and ((${t.state}='settled' and ${t.actual} is not null and ${t.actual} >= 0) or (${t.state} in ('reserved','unknown') and ${t.actual} is null))`,
    ),
    check(
      "charge_tokens",
      sql`(${t.model} is null and ${t.reservedTokens} = 0 and ${t.inputTokens} is null and ${t.outputTokens} is null)
        or (${t.model} is not null and ${t.reservedTokens} > 0
          and ((${t.state} = 'settled' and coalesce(${t.inputTokens}, 0) > 0 and coalesce(${t.outputTokens}, 0) > 0)
            or (${t.state} <> 'settled' and ${t.inputTokens} is null and ${t.outputTokens} is null)))`,
    ),
    check(
      "charge_terms",
      sql`(${t.modelRevision} is null and ${t.providerId} is null and ${t.modelRole} is null
          and ${t.inputNano} is null and ${t.outputNano} is null
          and (${t.model} is null or (${t.reserved} = 0 and coalesce(${t.actual}, 0) = 0)))
        or (${t.model} is not null and ${t.providerId} is not null and ${t.modelRole} is not null
          and coalesce(${t.modelRevision}, -1) >= 0 and coalesce(${t.inputNano}, -1) between 0 and 1000000
          and coalesce(${t.outputNano}, -1) between 0 and 1000000)`,
    ),
  ],
).enableRLS();
