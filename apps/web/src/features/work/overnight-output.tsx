import "./overnight-output.css";
import { CheckCheck, Clock3 } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/mira-design/Button";
import { ModalShell } from "../../components/mira-design/Modal";
import { timeLabel, type Session } from "./overnight-model";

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
        title="发送前，等你决定"
        width={440}
        onClose={() => setOpen(false)}
        footer={
          <div className="overnight-decision-actions">
            <Button variant="ghost" onClick={() => decide("rejected")}>
              不发送
            </Button>
            <Button onClick={() => decide("returned")}>退回修改</Button>
            <Button variant="primary" onClick={() => decide("approved")}>
              允许一次
            </Button>
          </div>
        }
      >
        <div className="overnight-draft">
          <p>小林（虚构合作者） · 私信草稿 v1</p>
          <blockquote>
            {finding.title}，{finding.detail}
          </blockquote>
          <small>
            {timeLabel(finding.at)} · {finding.source}（模拟）
          </small>
          <p>授权只对这版摘要有效，限发给小林一次，不附带完整报告。改稿后需要重新确认。</p>
          <p>退回或拒绝都不会发送。早上 09:00 到期或提前结束时，申请自动失效。</p>
          <strong>本地演示，只记录选择，不会实际发出私信。</strong>
        </div>
      </ModalShell>
    </aside>
  );
}

const decisionNotes = {
  none: null,
  approved: "已按你的许可模拟发给小林一次，未实际发送。",
  rejected: "你选择了不发送，摘要留在这里。",
  returned: "摘要 v1 已退回修改，未发送。",
  pending: "摘要还在等你决定，未发送。",
};

export function OvernightReport({ session }: { session: Session }) {
  const { report, checks, decision } = session;
  if (report !== "ready" && report !== "delivered") return null;
  const delivered = report === "delivered";
  const ended = session.status === "ended";
  const receipt = ended
    ? "已提前结束 · 保留已生成的报告，未送达"
    : delivered
      ? "09:00 · 已送达本页（模拟）"
      : "08:55 · 已生成，等待 09:00 送达";
  const findings = checks.filter((check) => check.kind === "important");
  const skipped = checks.filter((check) => check.kind === "skipped");
  const gaps = checks.filter((check) => check.kind === "gap");
  const checked = checks.length - skipped.length;
  const quiet = checks.filter((check) => check.kind === "quiet").length;
  const decisionNote =
    (ended || delivered) && decision === "pending"
      ? "摘要申请已失效，未发送。"
      : decisionNotes[decision];

  return (
    <article className="overnight-report" aria-label="最终报告">
      <div className="overnight-receipt" role="status">
        {delivered ? <CheckCheck size={16} aria-hidden /> : <Clock3 size={16} aria-hidden />}
        {receipt}
      </div>
      <h3>最终报告</h3>
      {findings.length > 0 ? (
        findings.map(({ at, title, source, detail }) => (
          <section key={at} className="overnight-finding">
            <h4>{title}</h4>
            <p>{detail}</p>
            <p>
              {session.plan.makers
                ? "对独立开发者而言，离线处理可以省去托管录音的成本。"
                : "离线整理适合不便上传录音的团队。"}
              目前没有公开的准确率数据，建议等实测后再决定是否试用。
            </p>
            <small>
              证据 · {timeLabel(at)} · {source}（模拟）
            </small>
          </section>
        ))
      ) : (
        <p>
          {checked
            ? "在已核实的范围内，未发现重要变化。"
            : "没有可核实的记录，无法判断是否有变化。"}
        </p>
      )}
      <section className="overnight-coverage">
        <h4>实际覆盖与缺口</h4>
        <p>
          计划 {checks.length} 次，实际检查 {checked} 次，发现 {findings.length} 条重要动态。{quiet}{" "}
          次无重要变化。
        </p>
        {skipped.length > 0 && (
          <p>
            暂停期间跳过 {skipped.length} 次（{skipped.map(({ at }) => timeLabel(at)).join("、")}
            ），未补跑。
          </p>
        )}
        {gaps.map(({ at, detail }) => (
          <p key={at}>
            {timeLabel(at)} · {detail}
          </p>
        ))}
        {checked > 0 && <p>只核实了检查时可读的模拟公开资料，其他时段的变化可能遗漏。</p>}
        {decisionNote && <p>{decisionNote}</p>}
      </section>
    </article>
  );
}
