import { ChevronRight, Ellipsis, Pause, Play, SlidersHorizontal, Square } from "lucide-react";
import { useCallback, useState } from "react";
import { Button } from "../../../components/mira-design/Button";
import ConfirmDialog from "../../../components/mira-design/ConfirmDialog";
import { ModalShell } from "../../../components/mira-design/Modal";
import {
  changeFrequency,
  deadlineOf,
  finish,
  FIRST,
  FREQUENCIES,
  nextCheck,
  pause,
  resume,
  timeLabel,
  type Session,
} from "../overnight-model";
import { cadence } from "../overnight-plan";
import "./management.css";

interface ManagementProps {
  session: Session;
  update: (next: Session) => void;
}

function ScheduleEditor({ session, update, close }: ManagementProps & { close: () => void }) {
  const [frequency, setFrequency] = useState(session.plan.frequency);
  const proposed = changeFrequency(session, frequency);
  const paused = session.status === "paused";
  const next = nextCheck(paused ? resume(proposed) : proposed);
  return (
    <>
      <p>
        {session.inFlight && `本期沿用规则 v${session.inFlight.version}。`}从 {timeLabel(FIRST)}{" "}
        起算。只改后续检查，保留已有记录，
        {timeLabel(deadlineOf(session.plan))} 照常交付。
      </p>
      <fieldset className="night-rates">
        <legend className="sr-only">检查频率</legend>
        {FREQUENCIES.map((rate) => (
          <label key={rate}>
            <input
              type="radio"
              name="frequency"
              checked={frequency === rate}
              onChange={() => setFrequency(rate)}
            />
            {cadence(rate)}一次
          </label>
        ))}
      </fieldset>
      <p className="night-rule-preview" aria-live="polite">
        {paused && "若现在恢复，"}
        {next === null ? "交付前不再安排检查。" : "下次检查在 " + timeLabel(next) + "。"}
      </p>
      <div className="flex gap-3">
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          disabled={frequency === session.plan.frequency}
          onClick={() => update(proposed)}
        >
          保存规则
        </Button>
      </div>
    </>
  );
}

const titles = {
  menu: "管理委托",
  pause: "暂停接下来的检查？",
  finish: "提前结束这份委托？",
  frequency: "修改检查节奏",
};

export function Management({ session, update }: ManagementProps) {
  const [panel, setPanel] = useState<keyof typeof titles | null>(null);
  const close = useCallback(() => setPanel(null), []);
  const paused = session.status === "paused";
  if (!paused && session.status !== "active") return null;
  const ready = session.report === "ready";
  const delivery = timeLabel(deadlineOf(session.plan));
  function apply(next: Session) {
    close();
    update(next);
  }
  return (
    <>
      <Button
        variant="ghost"
        className="desk-tool"
        aria-haspopup="dialog"
        onClick={() => setPanel("menu")}
      >
        <Ellipsis size={17} aria-hidden /> 管理委托
      </Button>
      {panel && (
        <ModalShell
          key={panel}
          open
          title={titles[panel]}
          width={440}
          bodyClassName="desk-panel night-management"
          onClose={close}
          footer={null}
        >
          {panel === "menu" && (
            <>
              <p>
                {session.plan.subject} · {ready ? "已生成" : cadence(session.plan.frequency)} ·{" "}
                {delivery} 交付
              </p>
              {!ready && (
                <>
                  <Button
                    variant="ghost"
                    className="night-manage-item"
                    aria-label={paused ? "恢复检查" : "暂停"}
                    onClick={() => (paused ? apply(resume(session)) : setPanel("pause"))}
                  >
                    {paused ? <Play size={18} /> : <Pause size={18} />}
                    <span>
                      {paused ? "恢复检查" : "暂停"}
                      <small>
                        {paused ? "从下次计划检查开始，不补查。" : "暂停检查，约定的晨报照常交付。"}
                      </small>
                    </span>
                    <ChevronRight size={16} />
                  </Button>
                  <Button
                    variant="ghost"
                    className="night-manage-item"
                    aria-label="修改规则"
                    onClick={() => setPanel("frequency")}
                  >
                    <SlidersHorizontal size={18} />
                    <span>
                      修改规则<small>只调整接下来的检查节奏。</small>
                    </span>
                    <ChevronRight size={16} />
                  </Button>
                </>
              )}
              <Button
                variant="danger-ghost"
                className="night-manage-item"
                aria-label="提前结束"
                onClick={() => setPanel("finish")}
              >
                <Square size={18} />
                <span>
                  提前结束
                  <small>
                    {ready ? "保留已生成的报告，取消定时送达。" : "停止检查，取消后续交付。"}
                  </small>
                </span>
                <ChevronRight size={16} />
              </Button>
            </>
          )}
          {panel === "frequency" && (
            <ScheduleEditor session={session} update={apply} close={close} />
          )}
          {panel === "pause" && (
            <ConfirmDialog
              title="暂停期间会留下空缺"
              tone="default"
              description={
                (session.inFlight ? "正在执行的本期检查会继续。" : "") +
                `恢复后从下一期继续，不补查。${delivery} 仍会交报告并注明空缺。`
              }
              confirmText="暂停检查"
              onCancel={close}
              onConfirm={() => apply(pause(session))}
            />
          )}
          {panel === "finish" && (
            <ConfirmDialog
              title="停止后续检查与定时交付"
              description={
                "已有记录和已完成的操作会保留，未决申请失效。" +
                (session.inFlight ? "会尝试取消本期检查，结果以回执为准。" : "") +
                (ready ? "已生成的报告保留，不再送达。" : "不会再生成晨报。")
              }
              confirmText="确认结束"
              onCancel={close}
              onConfirm={() => apply(finish(session))}
            />
          )}
        </ModalShell>
      )}
    </>
  );
}
