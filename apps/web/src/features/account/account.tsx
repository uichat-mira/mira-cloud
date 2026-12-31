import { Overnight } from "./overnight";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { z } from "zod";
import { Button, Alert } from "../../components/mira-design/index.ts";

const session = z.object({
  epoch: z.string().min(1),
  subject: z.string().min(1),
  expiresAt: z.iso.datetime(),
  isolatedHost: z.boolean().optional(),
  hosting: z.enum(["none", "active", "refreshing", "pending", "reconnect"]),
});
const list = z.object({
  services: z.array(
    z.object({
      appId: z.string(),
      appName: z.string(),
      serviceId: z.string(),
      name: z.string(),
      status: z.enum(["available", "unsupported"]),
      reason: z.string(),
    }),
  ),
});
type Account = z.infer<typeof session>;
type View =
  | "loading"
  | "disabled"
  | "guest"
  | "unavailable"
  | { account: Account; services: z.infer<typeof list>["services"] | null };
const text = {
  none: "仅本次登录。需要关页后继续工作时，可在 Mira ID 确认离线托管。",
  active: "已确认离线托管。退出当前设备后，托管仍然有效。",
  pending: "下次执行前会复核托管资格。",
  refreshing: "正在续期托管凭据。",
  reconnect: "托管已暂停。请重新在 Mira ID 确认。",
};

export function AccountPage() {
  const [query, setQuery] = useSearchParams();
  const [notice, setNotice] = useState(
    query.get("result") === "failed" ? "未完成确认。请检查 Mira ID 账号并重试。" : "",
  );
  const [view, setView] = useState<View>("loading");
  const channel = useRef<BroadcastChannel | null>(null);
  const current = useRef<AbortController | null>(null);
  const reset = useCallback(() => {
    current.current?.abort();
    current.current = null;
    setView("loading");
  }, []);
  const run = useCallback(
    async (action?: "login" | "logout" | "offline" | "stop", epoch?: string) => {
      reset();
      const controller = new AbortController();
      current.current = controller;
      const { signal } = controller;
      const request = (path: string, key?: string, method = "GET") =>
        fetch("/api/v1/" + path, {
          method,
          signal,
          redirect: "error",
          cache: "no-store",
          credentials: "same-origin",
          headers: { "x-omm-request": "1", ...(key ? { "x-omm-session": key } : {}) },
        });
      try {
        if (action) {
          setNotice("");
          const response = await request("auth/" + action, epoch, "POST");
          if (signal.aborted) return;
          if (action === "stop" || action === "logout") {
            channel.current?.postMessage("changed");
            if (!response.ok) setNotice("未能确认操作结果。请在 Mira ID 的账户安全中核对会话。");
          } else {
            if (!response.ok) throw new Error();
            const { url } = z
              .object({ url: z.url({ protocol: /^https$/ }) })
              .parse(await response.json());
            if (!signal.aborted) window.location.assign(url);
            return;
          }
        }
        const response = await request("session");
        if (signal.aborted) return;
        if (response.status === 401) {
          setView("guest");
          return;
        }
        if (!response.ok) throw new Error();
        const raw: unknown = await response.json();
        if (signal.aborted) return;
        if (z.object({ enabled: z.literal(false) }).safeParse(raw).success) {
          setView("disabled");
          return;
        }
        const account = session.parse(raw);
        setView({ account, services: null });
        const catalog = await request("services", account.epoch);
        if (signal.aborted) return;
        if (catalog.status === 401) {
          setView("guest");
          return;
        }
        if (!catalog.ok) throw new Error();
        const { services } = list.parse(await catalog.json());
        if (!signal.aborted) setView({ account, services });
      } catch {
        if (!signal.aborted) setView("unavailable");
      }
    },
    [reset],
  );
  useEffect(() => {
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("omm-session");
      channel.current.onmessage = () => {
        if (document.hidden) reset();
        else void run();
      };
    }
    if (query.has("result")) {
      channel.current?.postMessage("changed");
      setQuery({}, { replace: true });
    }
    const show = () => {
      if (document.hidden) reset();
      else void run();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) show();
    };
    window.addEventListener("pagehide", reset);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", show);
    if (!query.has("result")) show();
    return () => {
      current.current?.abort();
      channel.current?.close();
      channel.current = null;
      window.removeEventListener("pagehide", reset);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", show);
    };
  }, [run, reset, query, setQuery]);
  const expiration = typeof view === "object" ? view.account.expiresAt : null;
  useEffect(() => {
    if (!expiration) return;
    const timer = setTimeout(
      () => {
        reset();
        setView("guest");
      },
      Math.max(0, Date.parse(expiration) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiration, reset]);
  return (
    <section className="mx-auto mt-8 max-w-2xl space-y-6 pb-10">
      <Link to="/" className="desk-tool">
        返回工作台
      </Link>
      <h1 className="text-2xl font-semibold">私人空间</h1>
      {notice && (
        <Alert variant="warning" onClose={() => setNotice("")}>
          {notice}
        </Alert>
      )}
      {view === "loading" && <p role="status">正在核对会话…</p>}
      {view === "disabled" && <p>此环境尚未开放私人空间。</p>}
      {view === "guest" && (
        <>
          <p className="text-text-secondary">
            登录后即可查看你在 Mira ID 已授权的服务。离线托管需单独确认。
          </p>
          <Button onClick={() => void run("login")}>使用 Mira ID 登录</Button>
        </>
      )}
      {view === "unavailable" && (
        <>
          <Alert variant="warning">暂时无法核对账号或服务。请稍后重试。</Alert>
          <Button variant="secondary" onClick={() => void run()}>
            重新检查
          </Button>
        </>
      )}
      {typeof view === "object" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="break-all">Mira ID · {view.account.subject}</p>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void run("logout", view.account.epoch)}
            >
              退出当前设备
            </Button>
          </div>
          <div className="space-y-3">
            <h2 className="font-semibold">离线托管</h2>
            <p className="text-text-secondary">{text[view.account.hosting]}</p>
            <div className="flex flex-wrap gap-2">
              {["none", "reconnect"].includes(view.account.hosting) && (
                <Button size="sm" onClick={() => void run("offline", view.account.epoch)}>
                  前往 Mira ID 确认托管
                </Button>
              )}
              {view.account.hosting !== "none" && (
                <Button
                  size="sm"
                  variant="danger-outline"
                  onClick={() => void run("stop", view.account.epoch)}
                >
                  停止托管
                </Button>
              )}
            </div>
          </div>
          {view.account.isolatedHost && (
            <Overnight
              key={view.account.epoch}
              epoch={view.account.epoch}
              enabled={["pending", "active"].includes(view.account.hosting)}
            />
          )}
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">已授权的服务</h2>
              <Button size="sm" variant="ghost" onClick={() => void run()}>
                刷新
              </Button>
            </div>
            {!view.services ? (
              <p role="status">正在读取服务…</p>
            ) : view.services.length === 0 ? (
              <p className="text-text-secondary">Mira ID 暂无已授权服务。</p>
            ) : (
              <ul>
                {view.services.map((s) => (
                  <li
                    key={JSON.stringify([s.appId, s.serviceId])}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-3"
                  >
                    <div className="min-w-0 break-all">
                      <p>
                        {s.appName} · {s.name}
                      </p>
                      <p className="text-xs text-text-secondary">
                        {s.appId} / {s.serviceId}
                      </p>
                    </div>
                    <span className="text-sm text-text-secondary">
                      {s.status === "available"
                        ? "云端兼容"
                        : s.reason === "target_restricted"
                          ? "仅限指定终端"
                          : "云端暂不支持"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
