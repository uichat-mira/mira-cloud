import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
const session = z.object({
  epoch: z.string().min(1),
  displayName: z.string().optional(),
  subject: z.string().min(1),
  expiresAt: z.iso.datetime(),
  chatModel: z.string().optional(),
  chatProvider: z.string().optional(),
  planner: z.string().optional(),
  modelCenter: z.boolean().optional(),
  planProvider: z.string().optional(),
  briefProvider: z.string().optional(),
  briefModel: z.string().optional(),
  modelRevision: z.int().nonnegative().optional(),
  collecting: z.boolean().optional(),
  briefing: z.boolean().optional(),
  metered: z.boolean().optional(),
  isolatedHost: z.boolean().optional(),
  privateHost: z.boolean().optional(),
  hosting: z.enum(["none", "active", "refreshing", "pending", "reconnect"]),
});
const count = z.int().nonnegative();
const counters = z.object({
  period: z.string().min(1),
  limit: count,
  used: count,
  held: count,
  input: count,
  output: count,
  calls: count,
  unknown: count,
});
export const meteredUsage = counters.extend({ moneyLimit: count, spent: count, heldMoney: count });
const usage = z.union([meteredUsage, counters]);
export type Usage = z.infer<typeof usage>;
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
export type Account = z.infer<typeof session>;
type View =
  | "loading"
  | "disabled"
  | "guest"
  | "unavailable"
  | { account: Account; services: z.infer<typeof list>["services"] | null; usage?: Usage | null };
export type WorkspaceMode = "private" | "cloud";
export function useAccount(catalogue = true, workspace?: WorkspaceMode, configuringModels = false) {
  const navigate = useNavigate();
  const [query, setQuery] = useSearchParams();
  const callback = query.get("result");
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
        // Do not open a workspace or request its catalog through a different host.
        if (
          workspace &&
          (workspace === "cloud"
            ? !account.privateHost || account.isolatedHost
            : !account.isolatedHost || account.privateHost)
        ) {
          setView("disabled");
          return;
        }
        setView({ account, services: null });
        if (!catalogue) return;
        const catalog = await request("services", account.epoch);
        if (signal.aborted) return;
        if (catalog.status === 401) {
          setView("guest");
          return;
        }
        if (!catalog.ok) throw new Error();
        const { services } = list.parse(await catalog.json());
        if (signal.aborted) return;
        setView({ account, services });
        if (account.metered !== true) return;
        try {
          const res = await request("usage", account.epoch);
          if (signal.aborted) return;
          if (res.status === 401) {
            setView("guest");
            return;
          }
          if (!res.ok) throw new Error();
          const data = usage.parse(await res.json());
          if (!signal.aborted) setView({ account, services, usage: data });
        } catch {
          if (!signal.aborted) setView({ account, services, usage: null });
        }
      } catch {
        if (!signal.aborted) setView("unavailable");
      }
    },
    [reset, catalogue, workspace],
  );
  // Leaving the model editor must refresh the bindings used by the desk.
  useEffect(() => {
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("omm-session");
      channel.current.onmessage = () => {
        if (document.hidden) reset();
        else void run();
      };
    }
    if (callback) {
      channel.current?.postMessage("changed");
      if (workspace && callback === "ok") void navigate("/", { replace: true });
      else setQuery({}, { replace: true });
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
    if (!callback) show();
    return () => {
      current.current?.abort();
      channel.current?.close();
      channel.current = null;
      window.removeEventListener("pagehide", reset);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", show);
    };
  }, [run, reset, callback, setQuery, workspace, navigate, configuringModels]);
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
  return { view, notice, setNotice, run, workspace };
}
