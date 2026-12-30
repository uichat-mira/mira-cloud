import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Feather,
  MessageSquareText,
  MoonStar,
  ShieldCheck,
  SlidersHorizontal,
  Sunrise,
} from "lucide-react";
import { Button } from "../../../components/mira-design/Button";
import { ModalShell } from "../../../components/mira-design/Modal";
import { changeDocumentConfig, type DelegationDraft } from "../delegation-document";
import { DEADLINES, FREQUENCIES, timeLabel, deadlineOf } from "../overnight-model";
import { cadence, coverage, nightPlan } from "../overnight-plan";
import { exampleIntent, needsFocus, selectFocus } from "./record";
import "./brief.css";

type DraftProps = { draft: DelegationDraft; adjust: () => void };
const topics = ["独立开发者", "AI 产品", "开源工具"];

export function PlanSettings({
  draft,
  save,
  close,
}: {
  draft: DelegationDraft;
  save: (next: DelegationDraft) => void;
  close: () => void;
}) {
  const [next, setNext] = useState(draft);
  const goal = next.stages[0].config;
  const cadenceConfig = next.stages[1].config;
  const plan = nightPlan(next);
  const stats = plan && coverage(plan.frequency, deadlineOf(plan));
  const topic = needsFocus(next) ? -1 : goal["opensource"] ? 2 : goal["makers"] ? 0 : 1;
  return (
    <ModalShell
      open
      width={460}
      title="调整今晚的安排"
      onClose={close}
      bodyClassName="desk-panel brief-settings"
      footer={
        <>
          <Button variant="outline" onClick={close}>
            取消
          </Button>
          <Button variant="primary" disabled={!plan || needsFocus(next)} onClick={() => save(next)}>
            确认安排
          </Button>
        </>
      }
    >
      <fieldset>
        <legend>关注重点</legend>
        <div>
          {topics.map((t, i) => (
            <button
              key={t}
              aria-pressed={topic === i}
              onClick={() =>
                setNext(selectFocus(next, i === 0 ? "makers" : i === 2 ? "opensource" : "products"))
              }
            >
              {t}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>检查节奏</legend>
        <div>
          {FREQUENCIES.map((f) => (
            <button
              key={f}
              aria-pressed={cadenceConfig["frequency"] === f + "h"}
              onClick={() => setNext(changeDocumentConfig(next, 1, "frequency", f + "h"))}
            >
              {cadence(f)}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>明早交付 · 上海时间</legend>
        <div>
          {DEADLINES.map((t) => (
            <button
              key={t}
              aria-pressed={cadenceConfig["deadline"] === timeLabel(t)}
              onClick={() => setNext(changeDocumentConfig(next, 1, "deadline", timeLabel(t)))}
            >
              {timeLabel(t)}
            </button>
          ))}
        </div>
      </fieldset>
      <p role="status">
        {stats
          ? "今晚 22:00 开始，预计检查 " + stats.count + " 次，最后一次在" + stats.last + "。"
          : "请先选定检查节奏和交付时间。"}
      </p>
      <label>
        <input
          type="checkbox"
          checked={next.stages[2].config["allowDraft"] === true}
          onChange={(e) =>
            setNext(changeDocumentConfig(next, 2, "allowDraft", e.currentTarget.checked))
          }
        />
        演示一次外发申请
      </label>
      <small>只读公开资料。开启后仅拟一条摘要，等你单独决定，不会实际发送。</small>
    </ModalShell>
  );
}

export function Brief({
  draft,
  adjust,
  accept,
  review,
  back,
}: DraftProps & {
  accept: (verified: boolean) => void;
  review: (comment: boolean) => void;
  back: () => void;
}) {
  const [verifiedDraft, setVerifiedDraft] = useState<DelegationDraft>();
  const verified = verifiedDraft === draft;
  const custom = draft.intent !== exampleIntent;
  const plan = nightPlan(draft);
  const due = plan ? timeLabel(deadlineOf(plan)) : "待确认";
  const stats = plan && coverage(plan.frequency, deadlineOf(plan));
  const topic = needsFocus(draft)
    ? "请选择关注重点"
    : plan?.opensource
      ? "开源工具"
      : plan?.makers
        ? "独立开发者"
        : "AI 产品";
  const changed =
    plan &&
    (plan.frequency !== 1 || !plan.makers || plan.opensource || plan.allowDraft || due !== "09:00");
  return (
    <div className="desk-page brief">
      <div className="desk-row desk-sub">
        <button className="desk-tool" onClick={back}>
          <ArrowLeft />
          工作台
        </button>
        <button className="desk-tool" onClick={() => review(true)}>
          <MessageSquareText />
          加批注
        </button>
      </div>
      <blockquote>{draft.intent}</blockquote>
      <section aria-label="完整委托">
        <div className="desk-kicker">
          <Feather />
          Mira 的安排
        </div>
        <h1>
          今晚我替你留意<span>。</span>
        </h1>
        {stats && plan ? (
          <>
            <div className="brief-promise">
              <p>
                从今晚 22:00 起，我会<button onClick={adjust}>{cadence(plan.frequency)}</button>
                查看一次公开资料，重点关注<button onClick={adjust}>{topic}</button>
                。只有重要变化才会提醒你。
              </p>
              <p>
                <button onClick={adjust}>明早 {due}</button>
                ，我会把发现、来源和没能查到的部分，整理成一份晨报放在这里。
              </p>
            </div>
            <div className="brief-track" aria-hidden>
              <MoonStar />
              {Array.from({ length: stats.count - 1 }, (_, i) => (
                <i key={i} />
              ))}
              <Sunrise />
            </div>
            <div className="desk-row brief-end">
              <span>22:00 开始</span>
              <span>
                共 {stats.count} 次 · 末次 {stats.last.slice(-5)}
              </span>
              <span>{due} 交付</span>
            </div>
            <div className="brief-limits">
              <ShieldCheck size={17} />
              <div>
                只读公开资料，报告只交给你。
                {plan.allowDraft ? "另拟一条摘要，单次授权前不外发。" : "不外发。"}本次演示免费。
                <small>上海时间。末次为建议时刻，确认后按此执行。</small>
              </div>
            </div>
            {changed && !custom && (
              <p className="night-notice">安排已调整，请核对上方范围、节奏和交付时间。</p>
            )}
          </>
        ) : (
          <p role="alert" className="night-notice">
            还有约定没说清，请在「调整安排」里确认检查节奏和交付时间。
          </p>
        )}
        {custom &&
          (needsFocus(draft) ? (
            <p className="night-notice" role="status">
              原话已修改。请在「调整安排」中选择关注重点，核对时间。原型不会自动理解所有要求。
            </p>
          ) : (
            <label className="night-notice brief-verify">
              <input
                type="checkbox"
                checked={verified}
                onChange={(e) => setVerifiedDraft(e.currentTarget.checked ? draft : undefined)}
              />
              我已核对原话，以这里的范围、时间和权限为准。未列出的要求不会执行。
            </label>
          ))}
        <button className="desk-tool" onClick={() => review(false)}>
          逐阶段审阅与修订 <ArrowRight />
        </button>
      </section>
      <div className="brief-commit">
        <Button variant="outline" size="lg" onClick={adjust}>
          <SlidersHorizontal size={17} />
          调整安排
        </Button>
        <Button
          variant="primary"
          size="lg"
          disabled={!plan || needsFocus(draft) || (custom && !verified)}
          onClick={() => accept(verified)}
        >
          交给 Mira <ArrowRight size={16} />
        </Button>
      </div>
    </div>
  );
}
