import { lazy, Suspense } from "react";
import { Settings, Sunrise } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import { ConnectionPanel } from "../features/connection/connection-panel";
import { GeneralSettingsPage } from "../features/settings/general-settings";
import { Coast } from "../features/workspace-shell/coast";
import { DeskFrame, type Tab } from "../features/workspace-shell/desk-frame";

const AccountPage = lazy(() =>
  import("../features/account/account").then((m) => ({ default: m.AccountPage })),
);

const paths = { home: "/", work: "/tasks", library: "/artifacts" } as const;

function currentTab(path: string): Tab | null {
  if (path === "/") return "home";
  if (path === "/tasks" || path.startsWith("/tasks/")) return "work";
  if (path === "/artifacts" || path.startsWith("/artifacts/")) return "library";
  return null;
}

const headings = {
  home: "工作台",
  work: "我的委托",
  library: "我的成果",
};

// Cloud has no task provider yet. A URL or stored draft must never select a demo.
function EmptyDesk({ tab }: { tab: Tab | null }) {
  return (
    <div className="desk-hero">
      <div>
        <div className="desk-kicker">
          <Sunrise aria-hidden="true" />
          Oh My Mira!
        </div>
        <h1>
          {tab ? headings[tab] : "找不到此页"}
          <span>。</span>
        </h1>
        <p className="text-text-secondary">
          {tab ? "工作服务尚未接入，委托与成果暂不可用。" : "请返回工作台。"}
        </p>
        {tab && (
          <Link className="desk-tool mt-4 mr-4" to="/account">
            私人空间
          </Link>
        )}
        <Link className="desk-tool mt-4" to={tab ? "/diagnostics" : "/"}>
          {tab ? "连接诊断" : "返回工作台"}
        </Link>
      </div>
      <Coast morning />
    </div>
  );
}

export function CloudApp() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const active = currentTab(pathname);
  return (
    <DeskFrame
      active={active}
      onNavigate={(tab) => void navigate(paths[tab])}
      tools={
        <Link className="desk-tool justify-self-end" to="/settings/general">
          <Settings aria-hidden="true" />
          设置
        </Link>
      }
    >
      <main className="desk-wrap">
        {pathname === "/account" ? (
          <Suspense fallback={<p role="status">正在打开私人空间…</p>}>
            <AccountPage />
          </Suspense>
        ) : pathname === "/diagnostics" ? (
          <section className="mt-8">
            <h1 className="mb-4 text-xl font-semibold">连接诊断</h1>
            <ConnectionPanel />
          </section>
        ) : pathname === "/settings/general" ? (
          <GeneralSettingsPage />
        ) : (
          <EmptyDesk tab={active} />
        )}
      </main>
    </DeskFrame>
  );
}
