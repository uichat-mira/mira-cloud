import "./overnight-output.css";
import { ArrowUpRight, BookOpen, MoonStar, Sunrise } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/mira-design/Button";
import { ModalShell } from "../../components/mira-design/Modal";
import { MiraBrandLogo } from "../workspace-shell/mira-brand";
import { Coast } from "./night/coast";
import { draftText, deadlineOf, timeLabel, type Check, type Session } from "./overnight-model";

type Answer = "approved" | "returned" | "rejected";

export function OvernightDecision({
  session,
  onDecide,
}: {
  session: Session;
  onDecide: (answer: Answer) => void;
}) {
  const [open, setOpen] = useState(false);
  const finding = session.checks.find((check) => check.kind === "important");
  if (
    !finding ||
    session.decision !== "pending" ||
    session.status === "completed" ||
    session.status === "ended"
  ) {
    return null;
  }

  function decide(answer: Answer) {
    setOpen(false);
    onDecide(answer);
  }

  return (
    <aside className="overnight-decision" aria-label="待你决定">
      <div>
        <strong>要把这条摘要发给小林吗？</strong>
        <p>待你决定 · 不影响检查和晨报</p>
      </div>
      <Button variant="primary" size="sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        审阅摘要
      </Button>
      <ModalShell
        open={open}
        title="这条摘要可以发吗？"
        width={440}
        onClose={() => setOpen(false)}
        footer={
          <div className="overnight-decision-actions">
            <Button variant="ghost" onClick={() => decide("rejected")}>
              不发送
            </Button>
            {!session.draftVersion && <Button onClick={() => decide("returned")}>退回修改</Button>}
            <Button variant="primary" onClick={() => decide("approved")}>
              允许一次
            </Button>
          </div>
        }
      >
        <div className="overnight-draft">
          <p>小林（虚构合作者） · 私信草稿 v{session.draftVersion ?? 1}</p>
          <blockquote>{draftText(finding, session.draftVersion)}</blockquote>
          <small>
            {timeLabel(finding.at)} · {finding.source}（模拟）
          </small>
          <p>授权只对这版摘要有效，限发给小林一次，不附带完整报告。改稿后需要重新确认。</p>
          <p>
            {session.draftVersion ? "已精简为一句话，上一版未发送。" : "退回或拒绝都不会发送。"}早上{" "}
            {timeLabel(deadlineOf(session.plan))} 到期或提前结束时，申请自动失效。
          </p>
          <strong>本地演示，只记录选择，不会实际发出私信。</strong>
        </div>
      </ModalShell>
    </aside>
  );
}

export const decisionNotes = {
  none: null,
  approved: "已按你的许可模拟发给小林一次，未实际发送。",
  rejected: "你选择了不发送，摘要留在这里。",
  returned: "摘要 v1 已退回修改，未发送。",
  pending: "摘要还在等你决定，未发送。",
};

function Finding({ check, subject }: { check: Check; subject?: string }) {
  const [open, setOpen] = useState(false);
  const Headline = subject ? "h1" : "h2";
  return (
    <section className="overnight-finding">
      <div className="overnight-kicker">
        {subject ? (
          <>
            <MoonStar size={15} aria-hidden />
            {subject} · {timeLabel(check.at)} 有新发现
          </>
        ) : (
          "值得留意的一件事"
        )}
      </div>
      <Headline>{check.title}</Headline>
      <p>{check.detail}</p>
      {check.why && <p>{check.why}</p>}
      <Button variant="link" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <BookOpen size={16} aria-hidden />
        查看原始记录
        <ArrowUpRight size={15} aria-hidden />
      </Button>
      <ModalShell
        open={open}
        title={check.source}
        width={440}
        onClose={() => setOpen(false)}
        closeText="回到正文"
      >
        <div className="overnight-draft">
          <small>检查时间 {timeLabel(check.at)} · 虚构来源</small>
          <blockquote>{check.original ?? check.detail}</blockquote>
          {check.why && (
            <>
              <h3>我的判断</h3>
              <p>{check.why}</p>
            </>
          )}
        </div>
      </ModalShell>
    </section>
  );
}

export function NightFinding({ session }: { session: Session }) {
  const finding = session.checks.find((check) => check.kind === "important");
  return finding ? <Finding check={finding} subject={session.plan.subject} /> : null;
}

export function OvernightReport({ session }: { session: Session }) {
  const { report, checks, decision } = session;
  if (report !== "ready" && report !== "delivered") return null;
  const delivered = report === "delivered";
  const ended = session.status === "ended";
  const deadline = deadlineOf(session.plan);
  const readyAt = timeLabel(deadline - 5);
  const due = timeLabel(deadline);
  const receipt = ended
    ? "已提前结束 · 保留已生成的报告，未送达"
    : session.deliveryIssue
      ? due + " 送达失败 · 原稿可读"
      : session.deliveredAt
        ? timeLabel(session.deliveredAt) +
          " 已补交 · 比约定晚 " +
          (session.deliveredAt - deadline) +
          " 分钟"
        : delivered
          ? due + " 已送达 · 仅自己可见"
          : readyAt + " 已生成，等待 " + due + " 送达";
  const findings = checks.filter((check) => check.kind === "important");
  const skipped = checks.filter((check) => check.kind === "skipped");
  const gaps = checks.filter((check) => check.kind === "gap");
  const checked = checks.length - skipped.length;
  const failed = checks.filter((c) => c.kind === "failed");
  const covered = checked - failed.length;
  const quiet = checks.filter((check) => check.kind === "quiet").length;
  const decisionNote =
    (ended || session.status === "completed") && decision === "pending"
      ? "摘要申请已失效，未发送。"
      : decisionNotes[decision];

  return (
    <article className="overnight-report" aria-label="最终报告">
      <header className="overnight-masthead">
        <div>
          <div className="overnight-kicker">
            <Sunrise size={16} aria-hidden />
            12 月 30 日 · 星期三
          </div>
          <h1>{session.plan.subject}</h1>
          <p role="status">{receipt}</p>
        </div>
        <Coast morning />
      </header>
      {findings.length ? (
        findings.map((check) => <Finding key={check.at} check={check} />)
      ) : (
        <section className="overnight-finding">
          <div className="overnight-kicker">昨晚的情况</div>
          <h2>{covered ? "已核实的资料里没有重要变化。" : "这一晚没有可核实的记录。"}</h2>
          <p>
            {covered
              ? "没有覆盖到的时段，仍可能有新动态。"
              : failed.length
                ? "来源未能核实，我无法判断期间发生了哪些变化。"
                : "检查一直处于暂停状态，我无法判断期间发生了哪些变化。"}
          </p>
        </section>
      )}
      <section className="overnight-coverage">
        <h2>昨晚的检查记录</h2>
        <p>
          共安排 {checks.length} 次，实际检查 {checked} 次。
          {quiet > 0 && <>其中 {quiet} 次没有重要变化。</>}
        </p>
        {skipped.length > 0 && (
          <p>
            暂停期间跳过 {skipped.length} 次（{skipped.map(({ at }) => timeLabel(at)).join("、")}
            ），没有补查。
          </p>
        )}
        {failed.map(({ at, title }) => (
          <p key={at}>
            {timeLabel(at)} · {title}，未补查。
          </p>
        ))}
        {gaps.map(({ at, detail }) => (
          <p key={at}>
            {timeLabel(at)} · 部分完成。{detail}
          </p>
        ))}
        {decisionNote && <p>{decisionNote}</p>}
        <footer className="overnight-byline">
          <MiraBrandLogo local />
          <span>
            Mira · {readyAt} 写好
            {delivered && "，" + timeLabel(session.deliveredAt ?? deadline) + " 送达工作台"}
          </span>
        </footer>
      </section>
    </article>
  );
}
