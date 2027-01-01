import { Conflict } from "./briefing.ts";
import { exclusive, readOnlySpace, type Volume, type Space } from "./view.ts";

export type ConversationEdit = { version: number; turns: readonly unknown[] };

// Chat is private workspace content. Opening it must not resume Pi or
// provision a missing database. A reset advances the version even when empty.
export async function conversation(v: Volume, s: Space, edit?: ConversationEdit) {
  const db = edit ? await exclusive(v, s) : await readOnlySpace(v, s);
  try {
    const exists = db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='omm_chat'")
      .get();
    const row = exists
      ? db.prepare("SELECT version, turns FROM omm_chat WHERE slot=1").get()
      : undefined;
    if (exists && !row) throw new Error("Missing conversation");
    const version = row?.["version"] ?? 0;
    const value = row?.["turns"] ?? "[]";
    if (typeof version !== "number" || typeof value !== "string")
      throw new Error("Invalid conversation");
    if (!edit) {
      const turns: unknown = JSON.parse(value);
      return { version, turns };
    }
    if (edit.version !== version) throw new Conflict();
    // The exclusive writer keeps the version check and replacement ordered.
    db.exec("BEGIN IMMEDIATE");
    try {
      if (!exists)
        db.exec(
          "CREATE TABLE omm_chat(slot INTEGER PRIMARY KEY CHECK(slot=1),version INTEGER NOT NULL,turns TEXT NOT NULL)",
        );
      db.prepare("INSERT OR REPLACE INTO omm_chat(slot,version,turns) VALUES(1,?,?)").run(
        version + 1,
        JSON.stringify(edit.turns),
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return { version: version + 1, turns: edit.turns };
  } finally {
    db.close();
  }
}
