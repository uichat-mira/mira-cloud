import { ChevronRight } from "lucide-react";
import { Button } from "../../../components/mira-design/Button";
import {
  advance,
  beginCheck,
  deadlineOf,
  failCheck,
  nextCheck,
  receiveCancellation,
  retryDelivery,
  reviseDraft,
  summarize,
  timeLabel,
  type Session,
} from "../overnight-model";

type Props = { session: Session; update: (next: Session) => void };

export function RecoveryControls({ session: s, update, close }: Props & { close: () => void }) {
  if (s.status !== "active" && s.status !== "paused") return null;
  const next = nextCheck(s);
  const due = deadlineOf(s.plan);
  function jump(next: Session) {
    update(next);
    close();
  }
  return (
    <>
      {next && !s.inFlight && (
        <button onClick={() => jump(beginCheck(s))}>
          <time>{timeLabel(next)}</time>
          停在检查中，试改规则或提前结束
          <ChevronRight />
        </button>
      )}
      {s.inFlight && (
        <button onClick={() => jump(failCheck(s))}>
          <time>{timeLabel(s.inFlight.at)}</time>
          模拟本期检查失败
          <ChevronRight />
        </button>
      )}
      <button onClick={() => jump(advance(s, due, "failed"))}>
        <time>{timeLabel(due)}</time>
        模拟送达失败
        <ChevronRight />
      </button>
    </>
  );
}

export function DeliveryRecovery({ session: s, update }: Props) {
  return (
    <div className="night-next">
      <div>
        <strong>工作台未收到晨报</strong>
        <p>投递时连接中断。原稿已保留，重试只补交这份报告，不会重新检查。</p>
      </div>
      <Button size="sm" onClick={() => update(retryDelivery(s))}>
        重试送达
      </Button>
    </div>
  );
}

export function Resubmit({ session: s, update }: Props) {
  return (
    <div className="night-next">
      <div>
        <strong>摘要 v1 已退回修改，未发送。</strong>
        <p>可以精简为一句话，再由你确认。</p>
      </div>
      <Button size="sm" onClick={() => update(reviseDraft(s))}>
        修改后再审
      </Button>
    </div>
  );
}

export function Closing({ session: s, update }: Props) {
  if (s.cancellation === "requested") {
    return (
      <section className="overnight-finding">
        <h1>已停止后续检查，等待取消回执。</h1>
        <p>已申请取消 {timeLabel(s.now)} 开始的检查。本期仍有可能完成。不会再交晨报。</p>
        <div className="night-advance">
          <span>模拟回执</span>
          <button className="desk-tool" onClick={() => update(receiveCancellation(s, "cancelled"))}>
            取消成功
          </button>
          <button className="desk-tool" onClick={() => update(receiveCancellation(s, "finished"))}>
            检查先完成
          </button>
        </div>
      </section>
    );
  }
  const skipped = s.checks.filter((c) => c.kind === "skipped").length;
  const failures = s.checks.filter((c) => c.kind === "failed").length;
  const gaps = s.checks.filter((c) => c.kind === "gap").length;
  const finding = s.checks.find((c) => c.kind === "important");
  return (
    <section className="overnight-finding">
      <h1>委托已提前结束。</h1>
      <p>
        {s.cancellation === "finished" && "取消未赶上，本期检查已完成。"}
        {s.cancellation === "cancelled" && "本期检查已取消。"}
        未生成晨报。检查记录已保留，未授权的摘要不会发出。
      </p>
      {s.summary ? (
        <section className="overnight-coverage" aria-label="结案摘要">
          <h2>结案摘要</h2>
          <p>
            截至 {timeLabel(s.now)}，检查 {s.checks.length - skipped} 次，跳过 {skipped} 次。
            {failures > 0 && failures + " 次检查失败。"}
            {gaps > 0 && gaps + " 次仅核实部分来源。"}
            {finding?.title ?? "没有可报告的重点发现。"}
            后续时段未覆盖。
          </p>
        </section>
      ) : (
        <Button variant="link" onClick={() => update(summarize(s))}>
          生成结案摘要
        </Button>
      )}
    </section>
  );
}
