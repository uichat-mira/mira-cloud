import { timeLabel, type Check, type Session } from "../overnight-model";
import type { Source } from "./jobs";

export function checkSummary(checks: readonly Check[]) {
  const groups: Record<Check["kind"], Check[]> = {
    important: [],
    quiet: [],
    skipped: [],
    failed: [],
    gap: [],
  };
  for (const check of checks) groups[check.kind].push(check);
  const { important: findings, quiet, skipped, failed, gap: gaps } = groups;
  // An unsuccessful attempt counts as work, but does not establish coverage.
  const checked = checks.length - skipped.length;
  return {
    checked,
    covered: checked - failed.length,
    quiet: quiet.length,
    findings,
    skipped,
    failed,
    gaps,
  };
}

// The report and any work based on it must disclose the same limits.
export function coverageNotes({ skipped, failed, gaps }: ReturnType<typeof checkSummary>) {
  const notes: string[] = [];
  if (skipped.length) {
    const times = skipped.map(({ at }) => timeLabel(at)).join("、");
    notes.push(`暂停期间跳过 ${skipped.length} 次（${times}），没有补查。`);
  }
  for (const { at, title } of failed) notes.push(`${timeLabel(at)} · ${title}，未补查。`);
  for (const { at, detail } of gaps) notes.push(`${timeLabel(at)} · 部分完成。${detail}`);
  return notes;
}

export function reportSource(session: Session): Source {
  const summary = checkSummary(session.checks);
  const finding = summary.findings[0];
  const excerpt = finding
    ? [finding.title, finding.detail, "来源 · " + finding.source].join(" ")
    : summary.covered
      ? "已核实的资料里没有重要变化。"
      : "没有可核实的记录，无法判断期间发生了哪些变化。";
  return {
    title: session.plan.subject,
    version: "v1",
    excerpt: [`检查 ${summary.checked} 次。${excerpt}`, ...coverageNotes(summary)].join(" "),
  };
}
