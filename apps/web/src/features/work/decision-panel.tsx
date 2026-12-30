import { useState } from "react";
import { Link } from "react-router";
import { Button } from "../../components/mira-design/Button";
import { TextArea } from "../../components/mira-design/Input";
import {
  decisionError,
  audienceLimit,
  recordDecision,
  type Decision,
  type DecisionTask,
} from "./decision-state";
import type { PreviewAttention } from "./fixture-data";
import "./decision-panel.css";

export function TaskDecision({
  attention,
  receipt,
}: {
  attention: PreviewAttention;
  receipt: DecisionTask["receipt"];
}) {
  const { taskId } = attention;
  const [reviewing, setReviewing] = useState(false);
  const [audience, setAudience] = useState("");
  const [failed, setFailed] = useState(false);
  if (receipt === undefined) return <p role="alert">{decisionError}</p>;
  const save = (decision: Decision) => setFailed(!recordDecision(decision));
  const label = receipt ? "处理记录" : "需要你处理";
  return (
    <section className="workbench-decision" aria-label={label}>
      <div className="workbench-zone-heading">
        <span>{label}</span>
        <Link to="/">返回工作台</Link>
      </div>
      {receipt ? (
        <p role="status">{receipt}</p>
      ) : (
        <>
          <h2>{attention.title}</h2>
          <p>{attention.context}</p>
          {taskId === "market-research" ? (
            <>
              <blockquote>拟分享的原文「已完成东南亚市场初筛，准入条件仍在核对中。」</blockquote>
              <p>
                仅向合作伙伴小林分享上述摘录一次，不含原始资料或附件。无费用，不开放工作访问权限。
              </p>
              {reviewing ? (
                <>
                  <strong>确认允许小林查看这段摘录？对方可以保留副本。</strong>
                  <div className="workbench-decision-actions">
                    <Button variant="secondary" onClick={() => setReviewing(false)}>
                      取消
                    </Button>
                    <Button onClick={() => save({ taskId, choice: "approved" })}>
                      确认批准本次分享
                    </Button>
                  </div>
                </>
              ) : (
                <div className="workbench-decision-actions">
                  <Button onClick={() => setReviewing(true)}>审阅并批准</Button>
                  <Button variant="secondary" onClick={() => save({ taskId, choice: "rejected" })}>
                    拒绝本次分享
                  </Button>
                </div>
              )}
            </>
          ) : taskId === "brand-direction" ? (
            <>
              <TextArea
                label="目标受众示例"
                value={audience}
                onChange={setAudience}
                rows={2}
                placeholder="例如，第一次独立开店、希望减少备货时间的店主"
                {...(audience.trim().length > audienceLimit && {
                  error: "请精简到 " + audienceLimit + " 字以内。",
                })}
              />
              <div className="workbench-decision-actions">
                <Button
                  disabled={!audience.trim() || audience.trim().length > audienceLimit}
                  onClick={() => save({ taskId, choice: audience })}
                >
                  确认补充资料
                </Button>
                <span>仅用于这项工作的下一版，不向外分享。</span>
              </div>
            </>
          ) : null}
          {failed && (
            <p role="alert">未能保存，待处理状态保持不变。请检查此标签页的存储权限后重试。</p>
          )}
        </>
      )}
      <small>原型演示 · 只在本标签页保存，不会实际发送或执行。</small>
    </section>
  );
}
