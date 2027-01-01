import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { ArrowUp, Feather, Square } from "lucide-react";
import { Alert, Button } from "../../components/mira-design";
import { ModalShell } from "../../components/mira-design/Modal";
import type { Account } from "../account/use-account";
import { message, type Chat, type DeskClient } from "./client";

type Props = {
  account: Account;
  api: DeskClient;
  close: () => void;
  draft: (intent: string) => void;
};

function useConversation(api: DeskClient) {
  const [thread, setThread] = useState<Chat>();
  const [pending, setPending] = useState<"read" | "clear" | "send">();
  const [error, fail] = useState("");
  const active = useRef<AbortController | null>(null);
  const request = useCallback(
    async (edit?: { version: number; message?: string }) => {
      if (active.current) return false;
      const ctl = new AbortController();
      active.current = ctl;
      setPending(!edit ? "read" : edit.message ? "send" : "clear");
      fail("");
      try {
        const signal = AbortSignal.any([
          ctl.signal,
          AbortSignal.timeout(edit?.message ? 40000 : 15000),
        ]);
        const result = await api.conversation(signal, edit);
        if (active.current !== ctl) return false;
        setThread(result);
        return true;
      } catch (e) {
        if (active.current === ctl)
          fail(
            ctl.signal.aborted
              ? "已停止等待。请求可能已经计费，请重新读取对话并核对用量。"
              : message(e),
          );
        return false;
      } finally {
        if (active.current === ctl) {
          active.current = null;
          setPending(undefined);
        }
      }
    },
    [api],
  );
  useEffect(() => {
    void request();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [request]);
  return { thread, pending, error, request, stop: () => active.current?.abort() };
}

export function ChatDialog({ account, api, close, draft }: Props) {
  const { thread, pending, error, request, stop } = useConversation(api);
  const [text, setText] = useState("");
  const [clearing, confirmClear] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const latest = thread?.turns.at(-1);
  const enabled = account.chatProvider && account.chatModel && account.modelRevision !== undefined;
  const ready = !!thread && !pending && !error;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "nearest" });
  }, [thread, pending, error]);
  async function send() {
    if (!thread || !ready || !enabled || !text.trim() || clearing) return;
    if (await request({ version: thread.version, message: text.trim() })) {
      setText("");
      input.current?.focus();
    }
  }
  const settings = (
    <Link className="font-semibold text-primary underline" to="/settings/models">
      模型与推理
    </Link>
  );
  return (
    <ModalShell
      open
      title="和 Mira 聊聊"
      width={620}
      bodyClassName="desk-panel"
      {...(latest ? { height: "min(720px, 90dvh)" } : {})}
      onClose={close}
      maskClosable={!pending}
      footer={
        <div className="w-full min-w-0 space-y-2">
          {clearing && thread ? (
            <>
              <p className="text-sm">清空私人空间里的这段对话？已保存的委托和用量记录会保留。</p>
              <div className="flex justify-end gap-2">
                <Button variant="outline" disabled={!!pending} onClick={() => confirmClear(false)}>
                  取消
                </Button>
                <Button
                  disabled={!!pending}
                  onClick={async () => {
                    if (await request({ version: thread.version })) setText("");
                    confirmClear(false);
                  }}
                >
                  确认清空
                </Button>
              </div>
            </>
          ) : (
            <>
              {enabled ? (
                <>
                  <div className="break-all text-xs leading-5 text-text-secondary">
                    {account.chatProvider} · {account.chatModel} · 最多携带六轮对话
                  </div>
                  <textarea
                    aria-label="给 Mira 的消息"
                    ref={input}
                    rows={2}
                    maxLength={1000}
                    value={text}
                    readOnly={!!pending}
                    placeholder="先聊聊想法，也可以接着问。"
                    className="desk-input block w-full resize-none"
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing &&
                        !window.matchMedia?.("(pointer: coarse)").matches
                      ) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                  />
                </>
              ) : (
                <p className="text-sm leading-6">
                  在{settings}中分配模型并允许「私人对话」后，就可以发消息了。
                </p>
              )}
              <div className="flex items-center justify-between gap-2">
                {latest ? (
                  <Button variant="ghost" disabled={!ready} onClick={() => confirmClear(true)}>
                    清空对话
                  </Button>
                ) : (
                  <span className="text-xs text-text-secondary">仅自己可见</span>
                )}
                {pending === "send" ? (
                  <Button variant="outline" onClick={stop}>
                    <Square size={14} />
                    停止
                  </Button>
                ) : (
                  enabled && (
                    <Button
                      variant="primary"
                      disabled={!ready || !text.trim()}
                      onClick={() => void send()}
                    >
                      <ArrowUp size={16} />
                      发送
                    </Button>
                  )
                )}
              </div>
            </>
          )}
        </div>
      }
    >
      <p className="mb-4 text-xs text-text-secondary">
        私人空间保留最近 40 轮。聊天不会启动任务，转为委托后由你核对安排。
      </p>
      {thread && enabled && !latest && (
        <div className="my-7 space-y-3 text-center">
          <h3 className="text-lg font-semibold">我们从哪里开始？</h3>
          <p className="text-text-secondary">一起理清思路，或者把明早想看的内容定下来。</p>
          <Button
            variant="outline"
            disabled={!!pending}
            onClick={() => {
              setText("我想做一份明早九点看的晨报，帮我想想应该关注哪些变化？");
              input.current?.focus();
            }}
          >
            一起想想晨报选题
          </Button>
        </div>
      )}
      <div role="log" aria-label="私人对话记录" className="space-y-6 [overflow-wrap:anywhere]">
        {thread?.turns.map((t, i) => (
          <article key={thread.version - thread.turns.length + i} className="space-y-3">
            <p className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap rounded-ui-panel bg-surface-secondary px-3 py-2 leading-6">
              {t.question}
            </p>
            <p className="whitespace-pre-wrap leading-7">{t.answer}</p>
            <details className="text-xs text-text-secondary">
              <summary className="w-fit cursor-pointer py-2">{t.model} · 本轮用量</summary>
              参考 {t.contextTurns} 轮 · 输入 {t.input} / 输出 {t.output} tokens
            </details>
          </article>
        ))}
      </div>
      {latest && !pending && !error && (
        <div className="mt-4 space-y-2 border-t border-border pt-3 text-sm">
          {latest.modelRevision !== account.modelRevision && enabled && (
            <p>模型设置已变化。下一条消息将从新话题开始。</p>
          )}
          {account.planner ? (
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => draft(latest.intent || latest.question)}
            >
              <Feather size={15} />
              {latest.intent ? "转为委托" : "用最后的问题起草"}
            </Button>
          ) : (
            <p>如需起草委托，请在{settings}中单独启用委托起草。</p>
          )}
        </div>
      )}
      {pending && (
        <p role="status" className="mt-4">
          {pending === "send"
            ? "Mira 正在思考…"
            : pending === "clear"
              ? "正在清空…"
              : "正在读取对话…"}
        </p>
      )}
      {error && (
        <Alert variant="warning">
          {error}{" "}
          <Button variant="outline" onClick={() => void request()}>
            重新读取
          </Button>{" "}
          {settings}
        </Alert>
      )}
      <div ref={end} />
    </ModalShell>
  );
}
