import { useState } from "react";
import { useNavigate } from "react-router";
import { BookOpen, NotebookPen } from "lucide-react";
import { Button } from "../../../components/mira-design/Button";
import { ModalShell } from "../../../components/mira-design/Modal";
import { saveAssignment, type Source } from "./jobs";

type Props = { source?: Source | undefined; close: () => void; created: (id: string) => void };
const periods = ["只做一次", "每小时", "每天", "每周"];

export function CreateWork({ source, close, created }: Props) {
  const navigate = useNavigate();
  const [intent, setIntent] = useState("");
  const [period, setPeriod] = useState("只做一次");
  const [condition, setCondition] = useState("");
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const recurring = period !== periods[0];
  const terms = [
    recurring ? period + "检查，直到你主动结束" : "只做一次，完成后结束",
    condition.trim() ? "提醒条件 · " + condition.trim() : "有重要变化才提醒",
    "只读，成果留在私人工作台，不外发、不付费",
  ];
  function submit() {
    let id: string;
    try {
      id = saveAssignment({
        title: intent.trim().slice(0, 36),
        intent: intent.trim(),
        terms,
        recurring,
        source,
      });
    } catch {
      setError("未能保存委托，请检查浏览器存储后重试。");
      return;
    }
    created(id);
  }
  return (
    <ModalShell
      open
      title={review ? "核对这份委托" : source ? "用这份成果继续" : "交代新工作"}
      onClose={close}
      width={510}
      bodyClassName="desk-panel job-create"
      footer={
        <>
          <Button variant="outline" onClick={review ? () => setReview(false) : close}>
            {review ? "返回修改" : "取消"}
          </Button>
          <Button
            variant="primary"
            disabled={intent.trim().length < 2}
            onClick={review ? submit : () => setReview(true)}
          >
            {review ? "确认并交代" : "核对安排"}
          </Button>
        </>
      }
    >
      {source && (
        <div className="job-source">
          <strong>
            <BookOpen size={16} />
            {source.title} · {source.version}
          </strong>
          <p>{source.excerpt}</p>
          <small>只引用以上内容，不沿用原委托的授权。</small>
        </div>
      )}
      {review ? (
        <>
          <h3>{intent.trim()}</h3>
          <ul>
            {terms.map((term) => (
              <li key={term}>{term}</li>
            ))}
          </ul>
          <p>本次仅演示托管过程，不会联网或实际推送。</p>
        </>
      ) : (
        <>
          <label>
            你想让我做什么？
            <textarea
              className="desk-input"
              maxLength={500}
              rows={3}
              value={intent}
              onChange={(e) => setIntent(e.target.value)}
              placeholder={
                source
                  ? "例如，接着上面的线索，列出需要进一步核实的问题。"
                  : "说说目标，或需要长期留意的事情。"
              }
            />
          </label>
          <fieldset>
            <legend>检查节奏</legend>
            <div className="job-period">
              {periods.map((p) => (
                <button key={p} aria-pressed={p === period} onClick={() => setPeriod(p)}>
                  {p}
                </button>
              ))}
            </div>
          </fieldset>
          <label>
            什么时候提醒我？
            <input
              className="desk-input"
              maxLength={100}
              value={condition}
              onChange={(e) => setCondition(e.target.value)}
              placeholder="有重要变化才提醒"
            />
          </label>
          {!source && (
            <button
              className="desk-tool"
              onClick={() =>
                navigate("/new?fresh=1", { state: { returnTo: "/", seedIntent: intent.trim() } })
              }
            >
              <NotebookPen size={16} />
              逐阶段审阅与批注
            </button>
          )}
          <small>
            {!source && "转入逐阶段审阅时只带入原话，节奏与提醒条件需重新核对。"}
            原话中的其他要求不会自动生效。
          </small>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </ModalShell>
  );
}
