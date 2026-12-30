import mark from "./mira-mark.png";
import { Sparkles } from "lucide-react";
import { useState } from "react";

export interface MiraBrandLogoProps {
  className?: string;
}

export function MiraBrandLogo({ className = "" }: MiraBrandLogoProps) {
  const [unavailable, setUnavailable] = useState(false);
  if (unavailable) return <Sparkles className={className} aria-hidden="true" size={20} />;
  return (
    <img
      src={mark}
      onError={() => setUnavailable(true)}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={["workspace-brand-logo", className].filter(Boolean).join(" ")}
    />
  );
}
