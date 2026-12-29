import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ShieldCheck } from "lucide-react";
import { Button } from "../../../components/mira-design/Button";
import "./availability.css";

const examples = [
  ["source", "来源中断"],
  ["handoff", "桌面交接"],
  ["link", "受限链接"],
] as const;
type Example = (typeof examples)[number][0];
type Access = "denied" | "sample" | "revoked" | "reopened";

// Isolated fixtures. No account data, private work references or permission
// mutations are needed to show what an unavailable source looks like.
export function AvailabilityExamples() {
  const panelId = useId();
  const panel = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [example, setExample] = useState<Example>("source");
  const [retries, setRetries] = useState(0);
  const [declined, setDeclined] = useState(false);
  const [access, setAccess] = useState<Access>("denied");

  useEffect(() => {
    if (open) panel.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, example, access]);

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        <ShieldCheck aria-hidden="true" />
        交接、断连与权限示例
        {open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
      </button>
      <section
        id={panelId}
        ref={panel}
        className="desk-availability"
        hidden={!open}
        aria-label="可用性演示"
      >
        {open && (
          <>
            <small>独立演示，仅用虚构数据。不连接设备、不修改真实权限。</small>
            <div className="desk-availability-picker" role="group" aria-label="选择示例">
              {examples.map(([value, label]) => (
                <Button
                  key={value}
                  size="sm"
                  variant="ghost"
                  aria-pressed={value === example}
                  onClick={() => setExample(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
            {example === "source" && (
              <>
                <h3>来源已断开，最新进展未知</h3>
                <p>
                  最后核实于上海时间 <time dateTime="22:00">22:00</time>，当时已核对 2
                  条发布记录。之后是否有变化，暂时无法确认。
                </p>
                <p role="status">
                  {retries > 0 && `已重试 ${retries} 次，仍未收到来源回执。保留上次记录。`}
                </p>
                <Button variant="outline" onClick={() => setRetries((n) => n + 1)}>
                  重试更新
                </Button>
              </>
            )}
            {example === "handoff" && (
              <>
                <h3 role="status">{declined ? "桌面端已拒绝接收" : "等待桌面端接收"}</h3>
                <p>
                  仅申请交接云端摘要 v1 的引用。
                  {declined ? "交接已结束，云端原件仍保留。" : "尚未收到接收回执。"}
                  桌面端没有开始执行。
                </p>
                <Button variant="outline" onClick={() => setDeclined(!declined)}>
                  {declined ? "回到待接收示例" : "模拟拒绝回执"}
                </Button>
              </>
            )}
            {example === "link" && <LinkExample access={access} change={setAccess} />}
          </>
        )}
      </section>
    </>
  );
}

function LinkExample({ access, change }: { access: Access; change: (next: Access) => void }) {
  if (access === "sample") {
    return (
      <>
        <h3>可访问的示例链接</h3>
        <p>
          春季活动清单 · v1
          <br />
          示例摘录：周末有两场分享会。
        </p>
        <Button variant="outline" onClick={() => change("revoked")}>
          模拟撤销访问
        </Button>
      </>
    );
  }
  return (
    <>
      <h3 role="status">
        {access === "denied"
          ? "当前账号无权访问"
          : access === "revoked"
            ? "访问已撤销，当前账号无权访问"
            : "再次打开，仍无权访问"}
      </h3>
      <p>无法预览、下载或引用。请向分享者核实访问范围。</p>
      {access === "denied" ? (
        <Button variant="outline" onClick={() => change("sample")}>
          体验访问被撤销
        </Button>
      ) : access === "revoked" ? (
        <Button variant="outline" onClick={() => change("reopened")}>
          再次打开链接
        </Button>
      ) : (
        <Button variant="outline" onClick={() => change("denied")}>
          回到受限链接示例
        </Button>
      )}
    </>
  );
}
