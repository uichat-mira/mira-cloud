import type { DatabaseSync } from "node:sqlite";
import type { Harness } from "@earendil-works/pi-durable";
import { Conflict, type Plan } from "./briefing.ts";
import { readReport } from "./delivery.ts";
import { exclusive, snapshot, type Space, type Volume } from "./view.ts";

export type Draft = {
  occurrence: string;
  version: number;
  intent: string;
  intervalHours: 1 | 2;
  timing: "soon" | "once" | "overnight";
  deadline: number | null;
  sourceId: string | null;
};
export type Edit = ({ action: "save" } & Draft) | { action: "read"; occurrence: string };
type Revision = Draft & { savedAt: number; seen: boolean };

// Edits have no execution rights. Keep their immutable history in the same private
// file as Pi. Only the version committed by Pi constitutes an accepted agreement.
function revisions(db: DatabaseSync, id?: string) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='omm_edits'").get())
    return [];
  const rows = id
    ? db.prepare("SELECT * FROM omm_edits WHERE occurrence=? ORDER BY version DESC LIMIT 1").all(id)
    : db.prepare("SELECT * FROM omm_edits ORDER BY occurrence, version DESC").all();
  return rows.map((row): Revision => {
    const { occurrence, version, intent, timing, deadline, source, saved, seen, hours = 1 } = row;
    if (
      typeof occurrence !== "string" ||
      typeof version !== "number" ||
      typeof intent !== "string" ||
      (hours !== 1 && hours !== 2) ||
      (timing !== "soon" && timing !== "once" && timing !== "overnight") ||
      (deadline !== null && typeof deadline !== "number") ||
      (source !== null && typeof source !== "string") ||
      typeof saved !== "number"
    )
      throw new Error("Invalid revision");
    return {
      occurrence,
      version,
      intent,
      timing,
      deadline,
      intervalHours: hours,
      sourceId: source,
      savedAt: saved,
      seen: seen === 1,
    };
  });
}

export function overview(v: Volume, s: Space) {
  return snapshot(v, s, async (h, db) => {
    const history = new Map<string, Revision[]>();
    for (const entry of revisions(db)) {
      const list = history.get(entry.occurrence) ?? [];
      list.push(entry);
      history.set(entry.occurrence, list);
    }
    const result = [];
    for (const [occurrence, versions] of history) {
      const report = await readReport(h, occurrence);
      const current = report?.accepted
        ? versions.find((x) => x.version === report.accepted?.version)
        : versions[0];
      if (!current || (report && !report.accepted)) throw new Conflict();
      result.push({
        ...current,
        history: versions
          .slice(1)
          .map(({ version, intent, timing, intervalHours, deadline, savedAt }) => ({
            version,
            intent,
            timing,
            intervalHours,
            deadline,
            savedAt,
          })),
        report: report ? { ...report, body: undefined } : null,
      });
    }
    return result.sort((a, b) => b.savedAt - a.savedAt);
  });
}

export async function editSpace(v: Volume, s: Space, edit: Edit, now: () => number) {
  const db = await exclusive(v, s);
  try {
    const { occurrence } = edit;
    // The exclusive lock spans both the read-only Pi snapshot and this metadata
    // write. Neither saving an edit nor opening an artifact can resume a task.
    const report = await snapshot(v, s, (h) => readReport(h, occurrence), db);
    if (edit.action === "read") {
      if (report?.status !== "delivered" || !report.accepted) throw new Conflict();
      db.prepare("UPDATE omm_edits SET seen=1 WHERE occurrence=? AND version=?").run(
        occurrence,
        report.accepted.version,
      );
      return { occurrence, version: report.accepted.version };
    }
    if (report) throw new Conflict();
    const old = revisions(db, occurrence)[0];
    const { intent, timing, intervalHours, deadline, sourceId, version } = edit;
    if (
      old &&
      old.intent === intent &&
      old.timing === timing &&
      old.intervalHours === intervalHours &&
      old.sourceId === sourceId &&
      old.deadline === deadline &&
      (old.version === version + 1 || old.version === version)
    )
      return { occurrence, version: old.version };
    if ((old?.version ?? 0) !== version || (old && old.sourceId !== sourceId)) throw new Conflict();
    if (sourceId) {
      const origin = await snapshot(v, s, (h) => readReport(h, sourceId), db);
      if (origin?.status !== "delivered" || !origin.accepted) throw new Conflict();
    }
    db.exec(
      "CREATE TABLE IF NOT EXISTS omm_edits(occurrence TEXT, version INTEGER, intent TEXT NOT NULL, timing TEXT NOT NULL, hours INTEGER NOT NULL DEFAULT 1, deadline INTEGER, source TEXT, saved INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(occurrence,version)) STRICT",
    );
    if (!db.prepare("SELECT 1 FROM pragma_table_info('omm_edits') WHERE name='hours'").get())
      db.exec("ALTER TABLE omm_edits ADD COLUMN hours INTEGER NOT NULL DEFAULT 1");
    db.prepare(
      "INSERT INTO omm_edits(occurrence,version,intent,timing,hours,deadline,source,saved) VALUES(?,?,?,?,?,?,?,?)",
    ).run(occurrence, version + 1, intent, timing, intervalHours, deadline, sourceId, now());
    return { occurrence, version: version + 1 };
  } finally {
    db.close();
  }
}

export async function confirmPlan(
  db: DatabaseSync,
  h: Harness,
  occurrence: string,
  version: number,
  grantId: string,
  now: () => number,
): Promise<Plan> {
  const draft = revisions(db, occurrence)[0];
  if (!draft || draft.version !== version) throw new Conflict();
  const prior = await readReport(h, occurrence);
  const dueAt = prior?.dueAt ?? draft.deadline ?? now() + 120000;
  const { intent, timing } = draft;
  return {
    occurrence,
    grantId,
    source: null,
    dueAt,
    work: { version, intent, intervalHours: draft.intervalHours },
    content: timing === "overnight" ? { kind: "overnight" } : { kind: "receipt", body: intent },
  };
}
