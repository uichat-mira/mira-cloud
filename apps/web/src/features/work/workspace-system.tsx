import { ArrowLeft, CircleHelp } from "lucide-react";
import { Link, Route, Routes } from "react-router";
import { ConnectionPanel } from "../connection/connection-panel";
import { GeneralSettingsPage } from "../settings/general-settings";
import { NotificationSettingsPage } from "../settings/notification-settings";
import {
  NotificationsInboxPage,
  NotificationDeliveriesPage,
} from "../notifications/notification-pages";
import { WorkbenchHeader } from "./workspace-parts";
import type { PreviewLink } from "./workspace-routing";

export default function WorkspaceSystemRoutes({ to }: { to: PreviewLink }) {
  return (
    <Routes>
      <Route path="/notifications" element={<NotificationsInboxPage />} />
      <Route path="/notifications/deliveries" element={<NotificationDeliveriesPage />} />
      <Route path="/settings/general" element={<GeneralSettingsPage />} />
      <Route path="/settings/notifications" element={<NotificationSettingsPage />} />
      <Route
        path="/diagnostics"
        element={
          <div className="workspace-page-body">
            <WorkbenchHeader
              eyebrow="System"
              title="连接诊断"
              summary="只检查真实基础服务，不代表账号登录和 Agent 执行。"
            />
            <ConnectionPanel />
            <Link to={to("/")} className="workbench-secondary-link mt-5">
              <ArrowLeft size={15} aria-hidden="true" /> 返回工作台
            </Link>
          </div>
        }
      />
      <Route
        path="*"
        element={
          <div className="workbench-empty">
            <CircleHelp size={24} aria-hidden="true" />
            <h1>没有找到这个页面</h1>
            <Link to={to("/")} className="workbench-secondary-link">
              返回工作台
            </Link>
          </div>
        }
      />
    </Routes>
  );
}
