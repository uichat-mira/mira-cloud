import { SourcePicker } from "./sources";
import { useEffect, useRef, useState } from "react";
import { Feather, LoaderCircle, Sparkles } from "lucide-react";
import { Button, Alert } from "../../components/mira-design/index.ts";
import { ModalShell } from "../../components/mira-design/Modal";
import { message, timing, title, type Candidate, type Completion } from "./client";
import type { ComposeProps } from "./compose";
import { blocked, limits, PlanTerms, Review } from "./terms";
import "./planner.css";

const examples = [
  ["给自己留言", "两分钟后提醒我带工牌和充电线。"],
  ["夜间检查", "今晚每两小时检查一次运行情况，明早九点给我检查摘要。"],
  ["拟一份晨报", "今晚帮我关注 AI 行业里独立开发者的新动向，明早九点给我一份晨报。"],
] as const;
const unchecked = [false, false, false];
type Props = ComposeProps & {
  collecting?: boolean;
  briefing?: boolean;
  model: string | undefined;
  planProvider?: string | undefined;
  writer?: string | undefined;
  manual: (text: string) => void;
};
export function Planner({
  editor: { draft, source, review, initialText },
  api,
  hosted,
  close,
  authorize,
  manual,
  collecting,
  briefing = false,
  model,
  planProvider,
  writer,
  isolated = true,
}: Props) {
  const initial = draft?.outline
    ? {
        outline: draft.outline,
        timing: draft.timing,
        intervalHours: draft.intervalHours,
        deadline: draft.deadline,
      }
    : undefined;
  const [occurrence] = useState(() => draft?.occurrence ?? "work-" + crypto.randomUUID());
  const [intent, setIntent] = useState(draft?.intent ?? initialText ?? "");
  const [current, setCurrent] = useState<Candidate | undefined>(initial);
  const [proposal, setProposal] = useState<Candidate>();
  const [reply, setReply] = useState("");
  const canReview = (p: Candidate) =>
    !blocked(p) &&
    (!p.outline.selection || collecting) &&
    (p.outline.deliverable !== "brief" || briefing);
  const [checking, reviewing] = useState(Boolean(review && initial && canReview(initial)));
  const [checked, mark] = useState(unchecked);
  const [busy, working] = useState(false);
  const [preview, show] = useState<string>();
  const [version, revision] = useState(draft?.version ?? 0);
  const [error, fail] = useState("");
  const [usage, measured] = useState<Completion["usage"]>();
  const [excerpt, setExcerpt] = useState("");
  const abort = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const generating = preview !== undefined;
  const sourceId = source?.occurrence ?? draft?.sourceId ?? null;
  useEffect(() => {
    mounted.current = true;
    const ctl = new AbortController();
    if (source)
      void api
        .read(source, ctl.signal)
        .then((t) => {
          if (!ctl.signal.aborted) setExcerpt(Array.from(t.body).slice(0, 300).join(""));
        })
        .catch((e) => {
          if (!ctl.signal.aborted) fail(message(e));
        });
    return () => {
      mounted.current = false;
      abort.current?.abort();
      ctl.abort();
    };
  }, [api, source]);
  function stop() {
    abort.current?.abort();
    abort.current = null;
    show(undefined);
  }
  function change(next: Candidate) {
    mark(unchecked);
    reviewing(false);
    setCurrent(next);
    fail("");
  }
  async function generate() {
    if (abort.current || busy || !model) return;
    const ctl = new AbortController();
    abort.current = ctl;
    const signal = AbortSignal.any([ctl.signal, AbortSignal.timeout(40000)]);
    show("");
    fail("");
    measured(undefined);
    const replies = current ? [...current.outline.replies, reply.trim()] : [];
    try {
      const result = await api.plan(
        {
          intent: intent.trim(),
          replies,
          sourceId,
          ...(current
            ? {
                previous: {
                  goal: current.outline.goal,
                  kind: current.outline.kind,
                  focus: current.outline.focus,
                  timing: current.timing,
                  deadline: current.deadline,
                  intervalHours: current.intervalHours,
                },
              }
            : {}),
        },
        signal,
        (t) => {
          if (!signal.aborted) show(t);
        },
      );
      signal.throwIfAborted();
      const next: Candidate = result.plan;
      if (current) {
        if (current.outline.selection && next.outline.kind === "research") {
          next.outline.selection = current.outline.selection;
          if (current.outline.deliverable) next.outline.deliverable = current.outline.deliverable;
          if (current.timing === "overnight" && current.deadline === next.deadline)
            next.timing = "overnight";
        }
        setProposal(next);
      } else change(next);
      measured(result.usage);
    } catch (e) {
      if (!ctl.signal.aborted) fail(signal.aborted ? "整理超时，原稿保留。" : message(e));
    } finally {
      if (abort.current === ctl && mounted.current) {
        abort.current = null;
        show(undefined);
      }
    }
  }
  async function persist(action: "save" | "review" | "send") {
    if (!current || busy || generating || proposal || !current.outline.goal.trim() || reply.trim())
      return;
    if (action !== "save" && !canReview(current)) return;
    if (action === "send" && !checked.every(Boolean)) return;
    fail("");
    working(true);
    try {
      const v = await api.save({
        occurrence,
        version,
        sourceId,
        intent: intent.trim(),
        ...current,
      });
      if (!mounted.current) return;
      revision(v);
      if (action === "save") {
        close();
        return;
      }
      if (action === "review") {
        mark(unchecked);
        reviewing(true);
        return;
      }
      if (!hosted) {
        authorize();
        return;
      }
      await api.control("confirm", occurrence, v, true);
      if (mounted.current) close(occurrence);
    } catch (e) {
      if (mounted.current) fail(message(e));
    } finally {
      if (mounted.current) working(false);
    }
  }
  const editable = current && !checking && !proposal && !generating;
  const canSave = Boolean(current?.outline.goal.trim() && !reply.trim() && !busy);
  const canGenerate = Boolean(model && intent.trim() && (!sourceId || excerpt) && !busy);
  return (
    <ModalShell
      open
      width={560}
      onClose={() => {
        if (!busy) {
          stop();
          close();
        }
      }}
      closable={!busy}
      maskClosable={false}
      title={
        checking
          ? "核对这份委托"
          : generating
            ? "Mira 正在整理"
            : proposal
              ? "核对修订"
              : current
                ? "委托草案"
                : "交代新工作"
      }
      bodyClassName="desk-panel job-create omm-plan"
      footer={
        generating ? (
          <Button variant="outline" onClick={stop}>
            停止整理
          </Button>
        ) : proposal ? (
          <>
            <Button variant="outline" onClick={() => setProposal(undefined)}>
              保留原稿
            </Button>
            <Button
              onClick={() => {
                change(proposal);
                setReply("");
                setProposal(undefined);
              }}
            >
              采用修订
            </Button>
          </>
        ) : checking ? (
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                mark(unchecked);
                reviewing(false);
              }}
            >
              返回修改
            </Button>
            <Button disabled={busy || !checked.every(Boolean)} onClick={() => void persist("send")}>
              {hosted ? "确认并交代" : "先确认离线托管"}
            </Button>
          </>
        ) : current ? (
          <>
            <Button variant="outline" disabled={!canSave} onClick={() => void persist("save")}>
              保存草稿
            </Button>
            {reply.trim() ? (
              <Button disabled={!canGenerate} onClick={() => void generate()}>
                根据补充修订
              </Button>
            ) : (
              <Button
                disabled={!canSave || !canReview(current)}
                onClick={() => void persist("review")}
              >
                核对安排
              </Button>
            )}
          </>
        ) : (
          <>
            <Button variant="outline" onClick={() => manual(intent)}>
              手动定时
            </Button>
            <Button disabled={!canGenerate} onClick={() => void generate()}>
              <Sparkles size={16} />让 Mira 整理
            </Button>
          </>
        )
      }
    >
      {error && <Alert variant="warning">{error}</Alert>}
      {planProvider && model && !checking && !generating && (
        <small className="break-all">
          起草和修订将把本次内容{source ? "和下方摘录" : ""}交给 {planProvider} · {model}。
        </small>
      )}
      {source && (
        <details className="plan-source">
          <summary>
            引用 · {title(source.outline?.goal || source.intent)} · 第 {source.version} 版
          </summary>
          <p>仅引用以下摘录，原委托和权限保持独立。</p>
          <blockquote>{excerpt || "正在读取…"}</blockquote>
        </details>
      )}
      {!current && !generating && (
        <>
          <label>
            想让我帮你安排什么？
            <textarea
              rows={4}
              className="desk-input"
              maxLength={1000}
              value={intent}
              onChange={(e) => setIntent(e.target.value)}
              placeholder="比如，明天下午三点提醒我去拿快递。"
            />
          </label>
          <div className="plan-examples">
            {collecting && (
              <button
                onClick={() =>
                  setIntent("两分钟后整理一份资料清单，范围以我选择的来源和筛选词为准。")
                }
              >
                试收资料
              </button>
            )}
            {examples.map(([name, sample]) => (
              <button key={name} onClick={() => setIntent(sample)}>
                {name}
              </button>
            ))}
          </div>
          <small>
            {collecting
              ? briefing
                ? "可从已授权服务只读采集。选好来源后，可选资料清单或由模型生成晨报。"
                : "可用已授权服务只读采集。当前交付资料清单，不生成分析报告，不外发。"
              : "模型只起草。定时留言和运行检查可以交代，资料采集与外发暂时只拟方案。"}
          </small>
        </>
      )}
      {generating && (
        <div role="status" className="plan-progress">
          <LoaderCircle className="animate-spin" size={20} />
          <p>{preview || "正在读你的原话…"}</p>
          <small>预览中，尚未保存或执行</small>
        </div>
      )}
      {current && !generating && (
        <>
          <details className="plan-source" open={!checking && !proposal}>
            <summary>你的原话{current.outline.replies.length ? "与补充" : ""}</summary>
            <blockquote>{intent}</blockquote>
            {current.outline.replies.map((answer, i) => (
              <blockquote key={i}>{answer}</blockquote>
            ))}
          </details>
          {proposal && (
            <>
              <p className="plan-revision">补充 · {reply}</p>
              {[current, proposal].map((item, i) => (
                <section className="plan-compare" key={i}>
                  <h3>{i === 0 ? "原安排" : "修订建议"}</h3>
                  <p>{item.outline.goal}</p>
                  <p>{item.outline.focus}</p>
                  <p>{timing(item)}</p>
                  <p>{limits(item, writer)}</p>
                  <p>{item.outline.question}</p>
                </section>
              ))}
            </>
          )}
          {editable && (
            <fieldset disabled={busy}>
              <PlanTerms writer={writer} plan={current} change={change} />
              {collecting && current.outline.kind === "research" && (
                <SourcePicker
                  writer={writer}
                  briefing={briefing}
                  api={api}
                  plan={current}
                  change={change}
                />
              )}
              {current.outline.replies.length < 5 && model && (
                <label className="plan-clarify">
                  <Feather size={16} />
                  {current.outline.question ||
                    (current.timing === "pending" ? "希望什么时候交付？" : "还有什么需要调整？")}
                  <textarea
                    rows={2}
                    maxLength={Math.min(
                      300,
                      1600 - intent.trim().length - current.outline.replies.join("").length,
                    )}
                    className="desk-input"
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder="补充一句，或直接修改上方安排"
                  />
                </label>
              )}
              {current.outline.replies.length >= 5 && <p>已补充五次，请保存当前版本或重新起草。</p>}
            </fieldset>
          )}
          {checking && (
            <>
              <p>逐项核对第 {version} 版，勾选后再交代。</p>
              <Review
                writer={writer}
                isolated={isolated}
                plan={current}
                checked={checked}
                mark={mark}
              />
              {!hosted && <p>草稿已保存。首次托管需要在 Mira ID 确认，返回后再核对并交代。</p>}
            </>
          )}
        </>
      )}
      {usage && !generating && !checking && (
        <small className="plan-usage">
          {planProvider ?? "自托管模型"} · {usage.model} · 输入 {usage.input} / 输出 {usage.output}
        </small>
      )}
    </ModalShell>
  );
}
