import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { ErrorBoundary } from "./components/mira-design/ErrorBoundary";
import type { ReactNode } from "react";
import "./styles/globals.css";

export function mount(app: ReactNode) {
  const root = document.getElementById("root");
  if (!root) throw new Error("Mira Cloud root element not found");
  createRoot(root).render(
    <StrictMode>
      <BrowserRouter>
        <ErrorBoundary>{app}</ErrorBoundary>
      </BrowserRouter>
    </StrictMode>,
  );
}
