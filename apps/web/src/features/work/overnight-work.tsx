import "./overnight.css";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  ArrowLeft,
  ArrowRight,
  MoonStar,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  Sunrise,
} from "lucide-react";
import { Button } from "../../components/mira-design/Button";
import { ModalShell } from "../../components/mira-design/Modal";
import ConfirmDialog from "../../components/mira-design/ConfirmDialog";
import type { DelegationDraft } from "./delegation-document";
import { OvernightDecision, OvernightReport } from "./overnight-output";
import { OvernightAgreement } from "./overnight-agreement";
import { cadence, nightPlan, nightRunKey } from "./overnight-plan";
import {
  advance,
  DEADLINE,
  changeFrequency,
  decide,
  finish,
  isSession,
  nextCheck,
  pause,
  resume,
  start,
  timeLabel,
  type Session,
} from "./overnight-model";

function loadRun(draft: DelegationDraft) {
  const initial = nightPlan(draft);
  if (!initial) return null;
  try {
    const raw = sessionStorage.getItem(nightRunKey);
    if (!raw) return start(initial);
    const data: unknown = JSON.parse(raw);
    return isSession(data) &&
      data.plan.makers === initial.makers &&
      data.plan.allowDraft === initial.allowDraft
      ? data
      : null;
  } catch {
    return null;
  }
}

function upcoming(s: Session) {
  const at = nextCheck(s);
  return at !== null ? timeLabel(at) : "本晚无后续检查";
}

function Timeline({ session }: { session: Session }) {
  const { checks, events } = session;
  const skipped = checks.filter((c) => c.kind === "skipped").length;
  return (
    <>
      <h2>托管记录</h2>
      <ol className="night-log">
        {events.map(({ at, text }, i) => (
          <li key={i}>
            <time>{timeLabel(at)}</time>
            <span>{text}</span>
          </li>
        ))}
      </ol>
      {checks.length > 0 && (
        <details className="night-detail">
          <summary>
            逐次检查 · 执行 {checks.length - skipped} 次
            {skipped > 0 ? "，跳过 " + skipped + " 次" : ""}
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
    </>
  );
}

function RunningWork({ session: s, update }: { session: Session; update: (s: Session) => void }) {
  const [dialog, setDialog] = useState<"pause" | "finish" | "frequency" | null>(null);
  const [frequency, setFrequency] = useState(s.plan.frequency);
  const paused = s.status === "paused";
  const latest = s.checks.filter((c) => c.kind !== "skipped").at(-1);
  const next = advance(s);
  const proposed = changeFrequency(s, frequency);
  const finding = s.checks.find((c) => c.kind === "important");
  function apply(next: Session) {
    setDialog(null);
    update(next);
  }
  const ready = s.report === "ready";
  return (
    <>
      <section className="night-current" aria-label="托管进度">
        <h2 aria-live="polite">
          {ready
            ? "晨报已生成"
            : paused
              ? "已暂停检查"
              : !s.checks.length
                ? "已接收，今晚 22:00 首次检查"
                : "正在替你留意"}
        </h2>
        <p>
          {ready
            ? "等待 09:00 送达工作台。"
            : paused
              ? "恢复后不补查，09:00 仍会交报告。"
              : cadence(s.plan.frequency) + "检查一次，重要变化才提醒。"}
        </p>
        <dl className="night-times">
          <div>
            <dt>上次检查</dt>
            <dd>{latest ? timeLabel(latest.at) : "尚未开始"}</dd>
          </div>
          <div>
            <dt>下次检查</dt>
            <dd>{paused ? "已暂停" : nextCheck(s) === null ? "已查完" : upcoming(s)}</dd>
          </div>
          <div>
            <dt>晨报交付</dt>
            <dd>09:00</dd>
          </div>
        </dl>
        {latest?.kind === "gap" && <p className="night-notice">{latest.title}</p>}
        <div className="night-controls">
          {!ready && (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => (paused ? apply(resume(s)) : setDialog("pause"))}
              >
                {paused ? <Play size={15} /> : <Pause size={15} />}
                {paused ? "恢复检查" : "暂停"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFrequency(s.plan.frequency);
                  setDialog("frequency");
                }}
              >
                <Settings2 size={15} />
                修改规则
              </Button>
            </>
          )}
          <Button variant="danger-ghost" size="sm" onClick={() => setDialog("finish")}>
            提前结束
          </Button>
        </div>
      </section>
      {finding && (
        <section className="night-finding">
          <small>
            重要变化 · {timeLabel(finding.at)} · {finding.source}
          </small>
          <strong>{finding.title}</strong>
          <p>{finding.detail}</p>
        </section>
      )}
      <OvernightDecision session={s} onDecide={(answer) => apply(decide(s, answer))} />
      {s.decision !== "pending" && s.decision !== "none" && (
        <p role="status" className="night-notice">
          {
            {
              approved: "本次已授权，仅模拟发送。",
              rejected: "已拒绝外发，不影响检查计划。",
              returned: "已退回修改，原稿未发出。",
            }[s.decision]
          }
        </p>
      )}
      <div className="night-advance">
        <Button variant="primary" onClick={() => apply(next)}>
          推进到 {timeLabel(next.now)} <ArrowRight size={16} />
        </Button>
        {next.status !== "completed" && (
          <Button variant="ghost" onClick={() => apply(advance(s, DEADLINE))}>
            直达 09:00
          </Button>
        )}
      </div>
      <p className="night-hint">
        手动快进演示时间。
        {s.decision === "pending" ? "不处理的申请到期自动失效。" : "不会实际联网、推送或外发。"}
      </p>
      <ModalShell
        open={dialog !== null}
        title={
          dialog === "pause"
            ? "暂停接下来的检查？"
            : dialog === "finish"
              ? "提前结束托管？"
              : "修改检查节奏"
        }
        width={440}
        onClose={() => setDialog(null)}
      >
        {dialog === "frequency" ? (
          <div className="night-options">
            <p>保持 22:00 为起点。只调整后续检查，不改历史和 09:00 的交付。</p>
            {([1, 6, 24] as const).map((f) => (
              <label key={f}>
                <input
                  name="frequency"
                  type="radio"
                  checked={frequency === f}
                  onChange={() => setFrequency(f)}
                />
                {cadence(f)}一次
              </label>
            ))}
            <p>
              下一次检查 · {upcoming(paused ? resume(proposed) : proposed)}
              {paused ? "（若现在恢复）" : ""}
            </p>
            <Button disabled={s.plan.frequency === frequency} onClick={() => apply(proposed)}>
              保存规则
            </Button>
          </div>
        ) : (
          dialog && (
            <ConfirmDialog
              title={dialog === "pause" ? "暂停期间会留下空缺" : "停止后续检查与定时交付"}
              tone={dialog === "pause" ? "default" : "danger"}
              description={
                dialog === "pause"
                  ? "恢复后从下一期继续，不补查。明早 09:00 仍会交报告并注明空缺。"
                  : "当前没有正在执行的检查。已有记录与已完成的操作将保留，未决申请失效。" +
                    (ready ? "已生成的报告保留，不再送达。" : "不会再生成晨报。")
              }
              confirmText={dialog === "pause" ? "暂停检查" : "确认结束"}
              onCancel={() => setDialog(null)}
              onConfirm={() => apply(dialog === "pause" ? pause(s) : finish(s))}
            />
          )
        )}
      </ModalShell>
    </>
  );
}

export default function OvernightWork({
  draft,
  onReset,
}: {
  draft: DelegationDraft;
  onReset: () => void;
}) {
  const [session, setSession] = useState(() => loadRun(draft));
  const [failed, setFailed] = useState(false);
  const [reset, setReset] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const open = session?.status === "active" || session?.status === "paused";
  useEffect(() => {
    if (!session) return;
    try {
      sessionStorage.setItem(nightRunKey, JSON.stringify(session));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [session]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "start" });
  }, [open]);
  return (
    <article className="workspace-page-body night-work" aria-label="晨报托管">
      <header className="night-head">
        <Link to="/">
          <ArrowLeft size={15} />
          工作台
        </Link>
        <span>本地演示 · 上海时间</span>
      </header>
      <h1 ref={heading} tabIndex={-1}>
        {session?.plan.subject ?? "AI 行业晨报"}
      </h1>
      {failed && <p role="alert">无法保存演示进度，请保持本页打开。</p>}
      {session ? (
        <>
          <div className="night-clock">
            {session.now < 30 * 60 ? <MoonStar size={16} /> : <Sunrise size={16} />}{" "}
            {session.now < 24 * 60 ? "今晚" : "次日"} {timeLabel(session.now)} ·{" "}
            {open ? "演示时钟" : session.status === "ended" ? "已提前结束" : "托管已结束"}
          </div>
          {open && <RunningWork session={session} update={setSession} />}
          {session.report === "cancelled" && (
            <p className="night-notice">未生成晨报。已有记录已保留，未授权的摘要不会发出。</p>
          )}
          <OvernightReport session={session} />
          <Timeline session={session} />
          <details className="night-detail">
            <summary>回看委托与原话</summary>
            <OvernightAgreement draft={draft} />
          </details>
        </>
      ) : (
        <p role="alert">本页记录不完整，请重新体验。</p>
      )}
      <Button variant="ghost" onClick={() => setReset(true)}>
        <RotateCcw size={14} />
        重新体验
      </Button>
      <ModalShell open={reset} title="重新体验" width={408} onClose={() => setReset(false)}>
        <ConfirmDialog
          title="清除本次演示记录？"
          description="本标签页的晨报、检查和批注会一起清除。其他工作不受影响。"
          confirmText="重新开始"
          onCancel={() => setReset(false)}
          onConfirm={() => {
            try {
              sessionStorage.removeItem(nightRunKey);
              onReset();
            } catch {
              setFailed(true);
            }
            setReset(false);
          }}
        />
      </ModalShell>
    </article>
  );
}
