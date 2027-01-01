import { Link } from "react-router";
import { Alert, Button } from "../../components/mira-design/index.ts";
import { useAccount, type Usage } from "./use-account";
const text = {
  none: "仅本次登录。需要关页后继续工作时，可在 Mira ID 确认离线托管。",
  active: "已确认离线托管。退出当前设备后，托管仍然有效。",
  pending: "下次执行前会复核托管资格。",
  refreshing: "正在续期托管凭据。",
  reconnect: "托管已暂停。请重新在 Mira ID 确认。",
};

export const yuan = (micro: number) =>
  (micro / 1_000_000).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });
const number = (value: number) => value.toLocaleString("zh-CN");
export function MonthlyUsage({ usage }: { usage: Usage | null | undefined }) {
  return (
    <div className="space-y-2 tabular-nums">
      {usage === undefined ? (
        <p role="status">正在读取用量…</p>
      ) : usage === null ? (
        <Alert variant="warning">暂时无法读取用量，请刷新重试。</Alert>
      ) : (
        <>
          <p>
            {usage.period} · 本空间余额{" "}
            <strong>{number(Math.max(0, usage.limit - usage.used - usage.held))}</strong> /{" "}
            {number(usage.limit)} tokens
          </p>
          <p className="text-sm text-text-secondary">
            已用 {number(usage.used)} · 输入 {number(usage.input)} · 输出 {number(usage.output)} ·
            暂占 {number(usage.held)}
          </p>
          <p className="text-sm text-text-secondary">
            模型调用 {number(usage.calls)} 次
            {usage.unknown > 0 && `。其中 ${number(usage.unknown)} 次用量待核实，暂占额度。`}
          </p>
          {"spent" in usage ? (
            <p className="text-sm text-text-secondary">
              估算费用 ¥{yuan(usage.spent)} / ¥{yuan(usage.moneyLimit)} · 暂占 ¥
              {yuan(usage.heldMoney)}。以服务商账单为准。
            </p>
          ) : null}
          <p className="text-sm text-text-secondary">每次调用先预留额度，完成后按实际用量结算。</p>
        </>
      )}
    </div>
  );
}
export function AccountPage() {
  const session = useAccount();
  return <AccountPanel session={session} />;
}
export function AccountPanel({ session }: { session: ReturnType<typeof useAccount> }) {
  const { notice, setNotice, view, run } = session;
  return (
    <section className="mx-auto mt-8 max-w-2xl space-y-6 pb-10">
      <Link to="/" className="desk-tool">
        返回工作台
      </Link>
      <h1 className="text-2xl font-semibold">私人空间</h1>
      {session.workspace === "cloud" && (
        <p className="text-sm text-text-secondary">私人空间 · 仅限已开通的 Mira ID</p>
      )}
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
            <p className="break-all">
              Mira ID · {view.account.displayName ?? view.account.subject}
            </p>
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
          {view.account.metered && (
            <section className="space-y-2">
              <h2 className="font-semibold">本月模型用量</h2>
              <MonthlyUsage usage={view.usage} />
            </section>
          )}
          {session.workspace && view.account.modelCenter && (
            <Link to="/settings/models" className="desk-tool omm-link">
              模型与推理
            </Link>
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
