import mark from "./mira-mark.png";
import { Sparkles } from "lucide-react";
import { useState } from "react";
export const MIRA_LOGO_URL = "https://assets.tomz.io/images/mira-logo.png";

export interface MiraBrandLogoProps {
  className?: string;
  local?: boolean;
}

export function MiraBrandLogo({ className = "", local = false }: MiraBrandLogoProps) {
  const [unavailable, setUnavailable] = useState(false);
  if (unavailable) return <Sparkles className={className} aria-hidden="true" size={20} />;
  return (
    <img
      src={local ? mark : MIRA_LOGO_URL}
      onError={() => setUnavailable(true)}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={["workspace-brand-logo", className].filter(Boolean).join(" ")}
    />
  );
}
