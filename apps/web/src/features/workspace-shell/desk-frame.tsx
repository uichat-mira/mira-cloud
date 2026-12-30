import type { ReactNode } from "react";
import { BookOpen, House, Layers } from "lucide-react";
import { MiraBrandLogo } from "./mira-brand";
import "./desk.css";
import "./home.css";

const tabs = [
  ["home", "工作台", House],
  ["work", "委托", Layers],
  ["library", "成果", BookOpen],
] as const;

export type Tab = (typeof tabs)[number][0];

interface DeskFrameProps {
  active: Tab | null;
  onNavigate: (tab: Tab) => void;
  tools: ReactNode;
  children: ReactNode;
  showBottom?: boolean;
}

export function DeskFrame({
  active,
  onNavigate,
  tools,
  children,
  showBottom = true,
}: DeskFrameProps) {
  const nav = tabs.map(([id, label, Icon]) => (
    <button
      key={id}
      aria-current={id === active ? "page" : undefined}
      onClick={() => onNavigate(id)}
    >
      <Icon />
      {label}
    </button>
  ));
  return (
    <div className="desk">
      <header className="desk-bar">
        <div>
          <button className="desk-brand" onClick={() => onNavigate("home")}>
            <MiraBrandLogo />
            <span>
              Oh My{" "}
              <em>
                Mira<i>!</i>
              </em>
            </span>
          </button>
          <nav aria-label="主导航">{nav}</nav>
          {tools}
        </div>
      </header>
      {children}
      {showBottom && (
        <nav className="desk-bottom" aria-label="底部导航">
          {nav}
        </nav>
      )}
    </div>
  );
}
