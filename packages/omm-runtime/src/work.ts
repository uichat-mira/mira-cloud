import { isSelection, type Selection } from "./collection.ts";
import type { DatabaseSync } from "node:sqlite";
import type { Harness } from "@earendil-works/pi-durable";
import { Conflict, type Plan, type Source } from "./briefing.ts";
import { readReport } from "./delivery.ts";
import { exclusive, snapshot, type Space, type Volume } from "./view.ts";

export type Outline = {
  goal: string;
  kind: "note" | "night" | "research" | "external" | "unclear";
  focus: string;
  question: string;
  replies: string[];
  selection?: Selection | undefined;
  deliverable?: "brief" | undefined;
};
function decode(value: unknown): Outline | null {
  if (value == null) return null;
  if (typeof value !== "string") throw new Error("Invalid outline");
  return parseOutline(JSON.parse(value));
}

function parseOutline(data: unknown): Outline {
  if (
    !data ||
    typeof data !== "object" ||
    !("kind" in data) ||
    !("goal" in data) ||
    !("focus" in data) ||
    !("question" in data) ||
    !("replies" in data)
  )
    throw new Error("Missing plan fields");
  const { kind, goal, focus, question, replies } = data;
  if (
    (kind !== "note" &&
      kind !== "night" &&
      kind !== "external" &&
      kind !== "research" &&
      kind !== "unclear") ||
    typeof goal !== "string" ||
    !goal.trim() ||
    typeof focus !== "string" ||
    typeof question !== "string" ||
    !Array.isArray(replies) ||
    !replies.every((x) => typeof x === "string")
  )
    throw new Error("Invalid plan");
  if (
    "deliverable" in data &&
    data.deliverable !== undefined &&
    (data.deliverable !== "brief" ||
      kind !== "research" ||
      !("selection" in data) ||
      !data.selection)
  )
    throw new Conflict("Invalid deliverable");
  if ("selection" in data && data.selection !== undefined) {
    if (!isSelection(data.selection)) throw new Error("Invalid source");
    return {
      goal,
      kind,
      focus,
      question,
      replies,
      selection: data.selection,
      ...("deliverable" in data && data.deliverable === "brief" ? { deliverable: "brief" } : {}),
    };
  }
  return { goal, kind, focus, question, replies };
}
export type Draft = {
  occurrence: string;
  version: number;
  intent: string;
  intervalHours: 1 | 2;
  outline?: Outline | null | undefined;
  timing: "pending" | "soon" | "once" | "overnight";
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
      (timing !== "pending" && timing !== "soon" && timing !== "once" && timing !== "overnight") ||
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
      outline: decode(row["outline"]),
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
          .map(({ version, intent, timing, intervalHours, deadline, savedAt, outline }) => ({
            outline,
            version,
            intent,
            timing,
            intervalHours,
            deadline,
            savedAt,
          })),
        report: report ? { ...report, findings: undefined, body: undefined } : null,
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
    // Normalize field order for retried saves, including the optional deliverable.
    const serialized = JSON.stringify(edit.outline ? parseOutline(edit.outline) : null);
    if (old && Boolean(old.outline) !== Boolean(edit.outline)) throw new Conflict();
    if (
      old &&
      JSON.stringify(old.outline ?? null) === serialized &&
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
      "CREATE TABLE IF NOT EXISTS omm_edits(occurrence TEXT, version INTEGER, intent TEXT NOT NULL, timing TEXT NOT NULL, outline TEXT, hours INTEGER NOT NULL DEFAULT 1, deadline INTEGER, source TEXT, saved INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(occurrence,version)) STRICT",
    );
    if (!db.prepare("SELECT 1 FROM pragma_table_info('omm_edits') WHERE name='hours'").get())
      db.exec("ALTER TABLE omm_edits ADD COLUMN hours INTEGER NOT NULL DEFAULT 1");
    if (!db.prepare("SELECT 1 FROM pragma_table_info('omm_edits') WHERE name='outline'").get())
      db.exec("ALTER TABLE omm_edits ADD COLUMN outline TEXT");
    db.prepare(
      "INSERT INTO omm_edits(occurrence,version,intent,timing,hours,deadline,source,saved,outline) VALUES(?,?,?,?,?,?,?,?,?)",
    ).run(
      occurrence,
      version + 1,
      intent,
      timing,
      intervalHours,
      deadline,
      sourceId,
      now(),
      edit.outline ? serialized : null,
    );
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
  reviewed = false,
  bind?: (choice: Selection) => Promise<Source>,
  canSynthesize = false,
  bindModel?: () => Promise<string>,
): Promise<Plan> {
  const draft = revisions(db, occurrence)[0];
  if (!draft || draft.version !== version) throw new Conflict();
  const { outline } = draft;
  if (draft.timing === "pending") throw new Conflict();
  const choice = outline?.selection;
  if (choice && (outline?.kind !== "research" || !bind)) throw new Conflict();
  if (
    outline &&
    (!reviewed ||
      outline.question ||
      !(
        (outline.kind === "note" && draft.timing !== "overnight") ||
        (outline.kind === "night" && draft.timing === "overnight") ||
        (outline.kind === "research" &&
          choice &&
          (draft.timing === "soon" || draft.timing === "overnight"))
      ))
  )
    throw new Conflict();
  const prior = await readReport(h, occurrence);
  if (outline?.deliverable && !canSynthesize && !prior) throw new Conflict();
  const modelBinding = outline?.deliverable && !prior && bindModel ? await bindModel() : undefined;
  const source = choice && bind ? await bind(choice) : null;
  const dueAt = prior?.dueAt ?? draft.deadline ?? now() + 120000;
  const { timing } = draft;
  const intent = outline?.goal ?? draft.intent;
  return {
    occurrence,
    grantId,
    source,
    ...(choice ? { selection: choice } : {}),
    dueAt,
    work: {
      version,
      intent,
      intervalHours: draft.intervalHours,
      ...(modelBinding ? { modelBinding } : {}),
      ...(outline?.deliverable ? { deliverable: outline.deliverable, focus: outline.focus } : {}),
    },
    content: choice
      ? { kind: "collection", short: timing === "soon" }
      : timing === "overnight"
        ? { kind: "overnight" }
        : { kind: "receipt", body: intent },
  };
}
