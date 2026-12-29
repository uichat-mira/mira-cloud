import "./overnight.css";
import { DEADLINE, deadlineOf, timeLabel } from "./overnight-model";
import type { DelegationDraft } from "./delegation-document";
import type { DelegationStage } from "./delegation-fixtures";
import { cadence, coverage, nightPlan, overnight } from "./overnight-plan";

export function OvernightAgreement({
  draft,
  review,
  checked,
  onCheck,
}: {
  draft: DelegationDraft;
  review?: (stage: DelegationStage) => void;
  checked?: boolean;
  onCheck?: (value: boolean) => void;
}) {
  const plan = nightPlan(draft);
  if (!plan) return <p role="alert">请回到检查节奏，确认频率。</p>;
  const deadline = deadlineOf(plan);
  const { count, last } = coverage(plan.frequency, deadline);
  const rows = [
    ["关注", plan.subject + (plan.makers ? "及独立开发者社区" : "，不看开发者社区")],
    ["检查", "今晚 22:00 起，" + cadence(plan.frequency) + "一次，重要变化才提醒。"],
    ["交付", "明早 " + timeLabel(deadline) + "，报告只交到我的工作台。"],
  ] as const;
  const custom = draft.intent !== overnight.intent;
  return (
    <section className="night-agreement" aria-label="完整委托">
      <h3>{review ? "交代前，核对整份约定" : "最初的约定"}</h3>
      <p className="night-quote">{draft.intent}</p>
      <dl>
        {rows.map(([label, text], i) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{text}</dd>
            {review && i < 2 && (
              <button
                type="button"
                aria-label={"回看" + label}
                onClick={() => review(i as DelegationStage)}
              >
                回看
              </button>
            )}
          </div>
        ))}
        <div>
          <dt>边界</dt>
          <dd>
            只读公开资料。{plan.allowDraft ? "可拟稿，单次授权前不外发。" : "不拟稿、不外发。"}
          </dd>
        </div>
      </dl>
      <p className="night-hint">
        上海时间 · 推算共 {count} 次，末次{last}。{timeLabel(deadline)} 不再检查。
      </p>
      {review && (
        <>
          {custom && (
            <p className="night-notice">
              这是固定的 AI 晨报演示。原话仅供核对，时间、对象和权限以上面列出的约定为准。
            </p>
          )}
          {(!plan.makers || plan.opensource || plan.frequency !== 1 || deadline !== DEADLINE) && (
            <p className="night-notice">
              与初始示例不同，{plan.opensource ? "改看开源工具。" : ""}
              {deadline !== DEADLINE ? "交付改为明早 " + timeLabel(deadline) + "。" : ""}
              {!plan.makers ? "不再查看开发者社区。" : ""}
              {plan.frequency !== 1 ? "检查节奏改为" + cadence(plan.frequency) + "一次。" : ""}
            </p>
          )}
          <label className="night-check">
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => onCheck?.(event.currentTarget.checked)}
            />
            确认以上约定和末次检查时间
          </label>
        </>
      )}
    </section>
  );
}
