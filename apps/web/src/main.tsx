import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { ErrorBoundary } from "./components/mira-design/ErrorBoundary";
import { PrototypeApp } from "./pages/workspace";
import "./styles/globals.css";

const root = document.getElementById("root");
if (!root) throw new Error("Mira Cloud root element not found");
createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <ErrorBoundary>
        <PrototypeApp />
      </ErrorBoundary>
    </BrowserRouter>
  </StrictMode>,
);
