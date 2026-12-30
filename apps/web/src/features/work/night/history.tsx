import { ChevronDown, History } from "lucide-react";
import type { DelegationDraft } from "../delegation-document";
import { OvernightAgreement } from "../overnight-agreement";
import { draftText, timeLabel, type Session, type Check } from "../overnight-model";
import { cadence } from "../overnight-plan";
import { checkSummary } from "./coverage";
import "./history.css";

function Origin({ draft }: { draft: DelegationDraft }) {
  return (
    <>
      <OvernightAgreement draft={draft} />
      {draft.comments.map((c) => (
        <p key={c.id} className="night-hint">
          {c.excerpt && <q>{c.excerpt}</q>} 批注 · {c.text}（
          {c.status === "resolved" ? "已处理" : "已放弃"}）
        </p>
      ))}
    </>
  );
}

interface Node {
  at: number;
  title: string;
  checks?: Check[];
  draft?: 1 | 2 | undefined;
  origin?: boolean;
}

// Fold routine slots together, but never hide a gap, a decision or a rule change.
function nodes(s: Session) {
  const items: Node[] = s.events.map((event, index) => ({
    at: event.at,
    title: event.text,
    origin: index === 0,
    draft: event.draft,
  }));
  for (const check of s.checks) {
    const finding =
      check.kind === "important" &&
      items.find((item) => item.at === check.at && item.title === check.title);
    if (finding) finding.checks = [check];
    else items.push({ at: check.at, title: check.title, checks: [check] });
  }
  const grouped: Node[] = [];
  for (const item of items.sort((a, b) => a.at - b.at)) {
    const prev = grouped.at(-1)?.checks;
    const check = item.checks?.[0];
    if (
      check &&
      (check.kind === "quiet" || check.kind === "skipped") &&
      prev?.[0]?.kind === check.kind &&
      prev[0].rule?.version === check.rule?.version
    ) {
      prev.push(check);
    } else grouped.push(item);
  }
  return grouped;
}

function Checks({ checks }: { checks: Check[] }) {
  return (
    <>
      {checks.map((c) => (
        <p className="night-hint" key={c.at}>
          {timeLabel(c.at)} ·{" "}
          {c.rule && `规则 v${c.rule.version}（${cadence(c.rule.frequency)}一次） · `}
          {c.source} · {c.detail}
        </p>
      ))}
    </>
  );
}

export function Timeline({ session, draft }: { session: Session; draft: DelegationDraft }) {
  const { checks } = session;
  const { checked, skipped, findings } = checkSummary(checks);
  const finding = findings[0];
  return (
    <div className="night-history">
      <details>
        <summary>
          <History aria-hidden />
          <div>
            委托经过
            {checks.length > 0 && (
              <small className="night-hint">
                逐次检查 · 执行 {checked} 次
                {skipped.length > 0 ? "，跳过 " + skipped.length + " 次" : ""}
              </small>
            )}
          </div>
          <ChevronDown aria-hidden />
        </summary>
        <ol className="night-log night-timeline">
          {nodes(session).map((item, i) => {
            const content = item.origin ? (
              <Origin draft={draft} />
            ) : item.checks ? (
              <Checks checks={item.checks} />
            ) : item.draft && finding ? (
              <p className="night-hint">
                小林 · 私信草稿 v{item.draft} · {draftText(finding, item.draft)}
              </p>
            ) : null;
            return (
              <li key={i}>
                <time>{timeLabel(item.at)}</time>
                <div>
                  {content ? (
                    <details>
                      <summary>
                        {item.origin ? "回看委托与原话" : item.title}
                        {item.checks &&
                          item.checks.length > 1 &&
                          " · " + item.checks.length + " 次"}
                        <ChevronDown aria-hidden />
                      </summary>
                      {item.origin && <p className="night-hint">{item.title}</p>}
                      {content}
                    </details>
                  ) : (
                    item.title
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </details>
    </div>
  );
}
