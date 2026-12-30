import {
  Bell,
  BookOpen,
  Briefcase,
  CheckCircle2,
  Cloud,
  FileText,
  Layers3,
  LayoutDashboard,
  Plug,
  Plus,
  Settings2,
  Send,
  Workflow,
} from "lucide-react";
import type { WorkspaceSidebarSection } from "../workspace-shell/types";
import type { PreviewTask } from "./fixture-data";
import { taskStatus } from "./workspace-parts";
import type { PreviewLink } from "./workspace-routing";

const settingsSidebarSections = [
  {
    id: "settings",
    items: [
      {
        id: "general-settings",
        label: "通用",
        to: "/settings/general",
        icon: <Settings2 size={15} aria-hidden="true" />,
        end: true,
      },
      {
        id: "notification-preferences",
        label: "通知与送达",
        to: "/settings/notifications",
        icon: <Bell size={15} aria-hidden="true" />,
        end: true,
      },
      {
        id: "diagnostics",
        label: "连接诊断",
        to: "/diagnostics",
        icon: <Cloud size={15} aria-hidden="true" />,
        end: true,
      },
    ],
  },
] as const;

const notificationSidebarSections = [
  {
    id: "notifications",
    items: [
      {
        id: "notifications-inbox",
        label: "全部消息",
        to: "/notifications",
        icon: <Bell size={15} aria-hidden="true" />,
        end: true,
      },
      {
        id: "delivery-records",
        label: "送达记录",
        to: "/notifications/deliveries",
        icon: <Send size={15} aria-hidden="true" />,
        end: true,
      },
    ],
  },
] as const;

const pinnedCount = 2;
function workSections(to: PreviewLink, openDelegation: () => void, tasks: readonly PreviewTask[]) {
  const actions = [
    {
      id: "work-home",
      label: "工作台",
      to: to("/"),
      icon: <LayoutDashboard size={15} aria-hidden="true" />,
      end: true,
    },
    {
      id: "new-work",
      label: "交代工作",
      onSelect: openDelegation,
      icon: <Plus size={15} aria-hidden="true" />,
    },
    {
      id: "all-work",
      label: "全部工作",
      to: to("/tasks"),
      icon: <Layers3 size={15} aria-hidden="true" />,
      end: true,
    },
    {
      id: "attention",
      label: "待处理",
      to: to("/attention"),
      icon: <CheckCircle2 size={15} aria-hidden="true" />,
      end: true,
    },
    {
      id: "artifacts",
      label: "成果",
      to: to("/artifacts"),
      icon: <FileText size={15} aria-hidden="true" />,
      end: true,
    },
  ];
  const sidebarSections: WorkspaceSidebarSection[] = [{ id: "actions", items: actions }];
  const mobileSidebarSections: WorkspaceSidebarSection[] = [
    { id: "work", label: "工作", items: actions },
  ];
  if (tasks.length) {
    const links = tasks.map((task) => ({
      id: task.id,
      label: task.title,
      to: to("/tasks/" + task.id),
      meta: taskStatus[task.status].short,
    }));
    sidebarSections.push(
      { id: "pinned", label: "置顶", items: links.slice(0, pinnedCount) },
      {
        id: "recent",
        label: "最近",
        items: links.slice(pinnedCount).map((item) => ({ ...item, meta: "示例" })),
      },
    );
    mobileSidebarSections.push({
      id: "projects",
      label: "项目",
      meta: links.length + " 项",
      collapsible: true,
      items: links.map((item, index) => ({
        ...item,
        id: "project-" + item.id,
        meta: (index < pinnedCount ? "置顶" : "最近") + " · " + item.meta,
      })),
    });
  }
  return { sidebarSections, mobileSidebarSections };
}

export function workspaceNavigation(
  pathname: string,
  to: PreviewLink,
  openDelegation: () => void,
  tasks: readonly PreviewTask[],
) {
  const isSettings = pathname.startsWith("/settings/") || pathname === "/diagnostics";
  const isNotifications = pathname.startsWith("/notifications");
  const isWork = !isSettings && !isNotifications;

  const railItems = [
    {
      id: "work",
      label: "工作",
      icon: <Briefcase size={19} aria-hidden="true" />,
      active: isWork,
      to: to("/"),
    },
    {
      id: "knowledge",
      label: "知识",
      icon: <BookOpen size={19} aria-hidden="true" />,
      disabled: true,
    },
    {
      id: "automation",
      label: "自动化",
      icon: <Workflow size={19} aria-hidden="true" />,
      disabled: true,
    },
    {
      id: "connections",
      label: "连接",
      icon: <Plug size={19} aria-hidden="true" />,
      disabled: true,
    },
  ] as const;

  const globalItems = [
    {
      id: "notifications",
      label: "消息中心",
      icon: <Bell size={19} aria-hidden="true" />,
      active: isNotifications,
      to: "/notifications",
    },
    {
      id: "settings",
      label: "设置",
      icon: <Settings2 size={19} aria-hidden="true" />,
      active: isSettings,
      to: "/settings/general",
    },
  ] as const;

  const sections = isSettings
    ? settingsSidebarSections
    : isNotifications
      ? notificationSidebarSections
      : null;
  return {
    railItems,
    globalItems,
    sidebarTitle: isSettings ? "设置" : isNotifications ? "消息中心" : "工作",
    sidebarSubtitle: isSettings
      ? "Preferences"
      : isNotifications
        ? "Notifications"
        : "Personal Workspace",
    ...(sections
      ? { sidebarSections: sections, mobileSidebarSections: sections }
      : workSections(to, openDelegation, tasks)),
  };
}
