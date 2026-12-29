import "./overnight.css";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Clock3,
  MoonStar,
  Pause,
  RotateCcw,
} from "lucide-react";
import type { DelegationDraft } from "./delegation-document";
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
import { Timeline } from "./night/history";
import { Closing, DeliveryRecovery, Resubmit } from "./night/recovery";

function progressIntro(s: Session) {
  if (s.status === "paused")
    return ["已暂停，等你回来。", "恢复后从下一个计划时刻继续，暂停期间不会补查。"];
  if (s.inFlight) return ["正在核实本期动态。", "检查完成后，有重要变化再提醒你。"];
  if (s.checks.at(-1)?.kind === "failed")
    return ["这次检查没能完成。", "我会把这段空缺写进晨报，其他安排照旧。"];
  if (s.checks.length) return ["检查记录已经收好。", "目前没有已核实的重要变化。"];
  const topic = s.plan.opensource ? "开源工具" : s.plan.makers ? "独立开发者" : "AI 产品";
  return [
    "今晚的事，交给我吧。",
    `我会从 22:00 开始，${cadence(s.plan.frequency)}看看${topic}的动向。有重要变化再提醒你，其他的留到晨报里说。`,
  ];
}

function Progress({ session: s, update }: { session: Session; update: (next: Session) => void }) {
  const paused = s.status === "paused";
  const due = timeLabel(deadlineOf(s.plan));
  const next = nextCheck(s);
  const latest = s.checks.findLast((c) => c.kind !== "skipped");
  const failure = s.checks.findLast((c) => c.kind === "failed");
  const gap = s.checks.find((c) => c.kind === "gap");
  const [headline, intro] = progressIntro(s);
  const found = s.checks.some((c) => c.kind === "important");
  return (
    <section aria-label="托管进度">
      {s.inFlight && (
        <p className="night-notice" role="status">
          {timeLabel(s.inFlight.at)} 本期检查中 · 沿用规则 v{s.inFlight.version}（
          {cadence(s.inFlight.frequency)}一次）
        </p>
      )}
      {found ? (
        <NightFinding session={s} />
      ) : (
        <section className="overnight-finding">
          <div className="overnight-kicker">
            <MoonStar size={16} />
            {s.plan.subject} ·{" "}
            {paused ? "已暂停" : s.inFlight || s.checks.length ? "正在留意" : "已接收"}
          </div>
          <h1>{headline}</h1>
          <p>{intro}</p>
        </section>
      )}
      <div className="night-next" aria-live="polite">
        {paused ? <Pause /> : <Clock3 />}
        <div>
          <strong>
            {paused
              ? "已暂停检查"
              : next
                ? "下次检查在 " + timeLabel(next)
                : s.inFlight
                  ? "这是最后一次计划检查"
                  : "计划内的检查已结束"}
          </strong>
          <p>
            {s.ruleVersion && "后续规则 v" + s.ruleVersion + " · "}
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
      {failure && (
        <p className="night-notice">
          {timeLabel(failure.at)} · {failure.title}。{failure.detail}
        </p>
      )}
      {gap && (
        <p className="night-notice">
          {timeLabel(gap.at)} · 部分完成 · {gap.title}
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
  onContinue,
}: {
  draft: DelegationDraft;
  session: Session;
  update: (next: Session) => void;
  back: () => void;
  reset: () => void;
  onContinue?: () => void;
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
        <>
          {s.deliveryIssue && <DeliveryRecovery session={s} update={update} />}
          <OvernightReport session={s} />
          {onContinue && (
            <button className="desk-tool" onClick={onContinue}>
              基于晨报再交代 <ArrowRight />
            </button>
          )}
        </>
      ) : open ? (
        <Progress session={s} update={update} />
      ) : (
        <Closing session={s} update={update} />
      )}
      {s.decision === "pending" && open ? (
        <OvernightDecision session={s} onDecide={(answer) => update(decide(s, answer))} />
      ) : s.decision === "returned" && open ? (
        <Resubmit session={s} update={update} />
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
