import { useState } from "react";
import { ChevronRight, RotateCcw, Send } from "lucide-react";
import { ModalShell } from "../../../components/mira-design/Modal";
import { Link } from "react-router";
import { AvailabilityExamples } from "./availability";
import { RecoveryControls, Resubmit } from "./recovery";
import {
  type Session,
  isOpen,
  advance,
  decide,
  milestones,
  start,
  timeLabel,
} from "../overnight-model";
import { nightPlan, overnightPath } from "../overnight-plan";
import { decisionNotes, OvernightDecision } from "../overnight-output";
import { canReviewTogether, exampleIntent, quickDraft, type NightRecord } from "./record";

export function Demo({
  record,
  open,
  close,
  reset,
  jump,
  review,
  update,
}: {
  record: NightRecord;
  open: () => void;
  close: () => void;
  reset: () => void;
  jump: (at: number) => void;
  review: () => void;
  update: (next: Session) => void;
}) {
  const { session, draft } = record;
  const plan = session?.plan ?? nightPlan(draft);
  const [sample, setSample] = useState(() => {
    const initial = nightPlan(quickDraft());
    return initial ? advance(start({ ...initial, allowDraft: true })) : null;
  });
  const [approval, setApproval] = useState(false);
  const template = quickDraft();
  const canJump = session
    ? isOpen(session)
    : canReviewTogether(draft) &&
      draft.intent === exampleIntent &&
      !plan?.allowDraft &&
      draft.stages.every((stage, i) => stage.revision === template.stages[i]?.revision);
  const stops = plan ? milestones(plan) : [];
  const labels = ["看第一次检查", "跨过午夜", "查看清晨进展", "晨报写好", "收到晨报"];
  return (
    <ModalShell
      open
      title="演示控制"
      onClose={close}
      width={450}
      bodyClassName="desk-panel desk-demo"
      footer={null}
    >
      <p>上海时间 · 手动推进，不会联网检查或真实发送。</p>
      <button onClick={open}>
        <time>{session ? timeLabel(session.now) : "21:50"}</time>
        {session ? "回到当前委托" : "确认今晚的安排"}
        <ChevronRight />
      </button>
      {canJump &&
        stops.map((at, i) => {
          if (session && session.now >= at) return null;
          if (!session && i !== 0 && i !== 4) return null;
          return (
            <button key={at} onClick={() => jump(at)}>
              <time>{timeLabel(at)}</time>
              {session ? labels[i] : i === 0 ? "预览托管时的新发现" : "预览次日晨报"}
              <ChevronRight />
            </button>
          );
        })}
      {!session && canJump && plan && <small>预览后续时刻会按当前安排模拟接手。</small>}
      {session && <RecoveryControls session={session} update={update} close={close} />}
      {sample && !approval && (
        <button onClick={() => setApproval(true)}>
          <Send />
          单次授权示例
          <ChevronRight />
        </button>
      )}
      {sample && approval && (
        <div className="desk-sample">
          <small>独立示例，不影响当前委托。</small>
          {sample.decision === "pending" ? (
            <OvernightDecision
              session={sample}
              onDecide={(answer) => setSample(decide(sample, answer))}
            />
          ) : sample.decision === "returned" ? (
            <Resubmit session={sample} update={setSample} />
          ) : (
            <p role="status">{decisionNotes[sample.decision]}</p>
          )}
        </div>
      )}
      <AvailabilityExamples />
      <button onClick={reset}>
        <RotateCcw />
        重新体验
        <ChevronRight />
      </button>
      {!session &&
        (record.pristine ? (
          <Link to={overnightPath}>打开逐阶段审阅</Link>
        ) : (
          <button onClick={review}>打开逐阶段审阅</button>
        ))}
      <Link to="/?night=archive" onClick={close}>
        仅余成果的工作台
      </Link>
      <Link to="/?scenario=active">完整工作空间</Link>
    </ModalShell>
  );
}
