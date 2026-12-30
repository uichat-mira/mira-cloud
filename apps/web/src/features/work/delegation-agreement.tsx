import type { DelegationDraft } from "./delegation-document";
import {
  delegationScenarios,
  delegationSummary,
  type DelegationStage,
} from "./delegation-fixtures";
import "./delegation-agreement.css";

export function DelegationAgreement({
  draft,
  review,
}: {
  draft: DelegationDraft;
  review: (stage: DelegationStage) => void;
}) {
  const scenario = delegationScenarios[draft.scenarioId];
  return (
    <section className="delegation-agreement" aria-label="完整委托">
      <h3>
        {draft.acceptedCount === 3 && draft.editingHistorical === null
          ? "已接受的约定"
          : "交代前，核对整份约定"}
      </h3>
      <p>{draft.intent}</p>
      <dl>
        {([0, 1, 2] as const).map((index) => (
          <div key={index}>
            <dt>{scenario.stages[index]}</dt>
            <dd>{delegationSummary(draft.scenarioId, index, draft.stages[index].config)}</dd>
            {index < 2 && draft.editingHistorical === null && (
              <button
                type="button"
                className="delegation-text-action"
                aria-label={"回看" + scenario.stages[index]}
                onClick={() => review(index)}
              >
                回看
              </button>
            )}
          </div>
        ))}
        <div>
          <dt>材料</dt>
          <dd>仅使用你输入的内容和模拟材料。引用旧成果只带入标题和版本。</dd>
        </div>
        <div>
          <dt>执行范围</dt>
          <dd>仅在此标签页演示，结果留在工作台。不联网、不外发，不沿用旧授权。</dd>
        </div>
        <div>
          <dt>费用</dt>
          <dd>本次演示免费，不调用付费模型。</dd>
        </div>
      </dl>
    </section>
  );
}
