import "./overnight.css";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  Clock3,
  History,
  ListChecks,
  MoonStar,
  NotebookPen,
  Pause,
  RotateCcw,
} from "lucide-react";
import type { DelegationDraft } from "./delegation-document";
import { OvernightAgreement } from "./overnight-agreement";
import {
  NightFinding,
  OvernightDecision,
  OvernightReport,
  decisionNotes,
} from "./overnight-output";
import {
  advance,
  deadlineOf,
  decide,
  milestones,
  nextCheck,
  resume,
  timeLabel,
  type Session,
} from "./overnight-model";
import { cadence } from "./overnight-plan";
import { Management } from "./night/management";

function Timeline({ session, draft }: { session: Session; draft: DelegationDraft }) {
  const { checks, events } = session;
  const skipped = checks.filter((c) => c.kind === "skipped").length;
  return (
    <div className="night-history">
      {checks.length > 0 && (
        <details>
          <summary>
            <ListChecks />
            逐次检查 · 执行 {checks.length - skipped} 次
            {skipped > 0 ? "，跳过 " + skipped + " 次" : ""}
            <ChevronDown />
          </summary>
          <ol className="night-log">
            {checks.map((c) => (
              <li key={c.at}>
                <time>{timeLabel(c.at)}</time>
                <span>
                  {c.title}
                  <small>
                    {c.source} · {c.detail}
                  </small>
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
      <details>
        <summary>
          <History />
          委托经过
          <ChevronDown />
        </summary>
        <ol className="night-log">
          {events.map(({ at, text }, i) => (
            <li key={i}>
              <time>{timeLabel(at)}</time>
              <span>{text}</span>
            </li>
          ))}
        </ol>
      </details>
      <details>
        <summary>
          <NotebookPen />
          回看委托与原话
          <ChevronDown />
        </summary>
        <OvernightAgreement draft={draft} />
        {draft.comments.map((c) => (
          <p key={c.id} className="night-hint">
            批注 · {c.text}（{c.status === "resolved" ? "已处理" : "已放弃"}）
          </p>
        ))}
      </details>
    </div>
  );
}

function Progress({ session: s, update }: { session: Session; update: (next: Session) => void }) {
  const paused = s.status === "paused";
  const due = timeLabel(deadlineOf(s.plan));
  const next = nextCheck(s);
  const latest = s.checks.findLast((c) => c.kind !== "skipped");
  const gap = s.checks.find((c) => c.kind === "gap");
  const found = s.checks.some((c) => c.kind === "important");
  return (
    <section aria-label="托管进度">
      {found ? (
        <NightFinding session={s} />
      ) : (
        <section className="overnight-finding">
          <div className="overnight-kicker">
            <MoonStar size={16} />
            {s.plan.subject} · {paused ? "已暂停" : s.checks.length ? "正在留意" : "已接收"}
          </div>
          <h1>
            {paused
              ? "已暂停，等你回来。"
              : s.checks.length
                ? "检查记录已经收好。"
                : "今晚的事，交给我吧。"}
          </h1>
          <p>
            {paused
              ? "恢复后从下一个计划时刻继续，暂停期间不会补查。"
              : s.checks.length
                ? "目前没有已核实的重要变化。"
                : "我会从 22:00 开始，" +
                  cadence(s.plan.frequency) +
                  "看看" +
                  (s.plan.opensource ? "开源工具" : s.plan.makers ? "独立开发者" : "AI 产品") +
                  "的动向。有重要变化再提醒你，其他的留到晨报里说。"}
          </p>
        </section>
      )}
      <div className="night-next" aria-live="polite">
        {paused ? <Pause /> : <Clock3 />}
        <div>
          <strong>
            {paused ? "已暂停检查" : next ? "下次检查在 " + timeLabel(next) : "计划内的检查已结束"}
          </strong>
          <p>
            {latest && "上次检查 " + timeLabel(latest.at) + " · "}
            {paused ? "仍会在 " : s.now < 1440 ? "明早 " : "今天 "}
            {due} 交晨报{paused ? "，不补查" : " · 仅自己可见"}
          </p>
        </div>
        {paused && (
          <button className="desk-tool" onClick={() => update(resume(s))}>
            恢复检查
          </button>
        )}
      </div>
      {gap && (
        <p className="night-notice">
          {timeLabel(gap.at)} · {gap.title}
        </p>
      )}
    </section>
  );
}

export default function OvernightWork({
  draft,
  session: s,
  update,
  back,
  reset,
}: {
  draft: DelegationDraft;
  session: Session;
  update: (next: Session) => void;
  back: () => void;
  reset: () => void;
}) {
  const open = s.status === "active" || s.status === "paused";
  const report = s.report === "ready" || s.report === "delivered";
  const next = milestones(s.plan).find((at) => at > s.now);
  const deadline = deadlineOf(s.plan);
  return (
    <article className="desk-page night-work" aria-label="晨报托管">
      <div className="desk-row desk-sub">
        <button className="desk-tool" onClick={back}>
          <ArrowLeft />
          工作台
        </button>
        {open ? (
          <Management session={s} update={update} />
        ) : (
          report && (
            <button
              className="desk-tool"
              aria-pressed={!!s.bookmarked}
              onClick={() => update({ ...s, bookmarked: !s.bookmarked })}
            >
              {s.bookmarked ? <BookmarkCheck /> : <Bookmark />}
              {s.bookmarked ? "已收藏" : "收藏"}
            </button>
          )
        )}
      </div>
      {report ? (
        <OvernightReport session={s} />
      ) : open ? (
        <Progress session={s} update={update} />
      ) : (
        <section className="overnight-finding">
          <h1>委托已提前结束。</h1>
          <p>未生成晨报。检查记录已保留，未授权的摘要不会发出。</p>
        </section>
      )}
      {s.decision === "pending" && open ? (
        <OvernightDecision session={s} onDecide={(answer) => update(decide(s, answer))} />
      ) : (
        !report &&
        s.decision !== "none" && (
          <p className="night-hint" role="status">
            {s.decision === "pending" ? "申请已失效，摘要未发送。" : decisionNotes[s.decision]}
          </p>
        )
      )}
      {open && next && (
        <div className="night-advance">
          <span>演示时间 · {timeLabel(s.now)}</span>
          <button className="desk-tool" onClick={() => update(advance(s))}>
            推进到 {timeLabel(next)} <ArrowRight />
          </button>
          {next < deadline && (
            <button className="desk-tool" onClick={() => update(advance(s, deadline))}>
              直达 {timeLabel(deadline)}
            </button>
          )}
        </div>
      )}
      <Timeline session={s} draft={draft} />
      {!open && (
        <button className="desk-tool night-restart" onClick={reset}>
          <RotateCcw />
          重新体验
        </button>
      )}
    </article>
  );
}
