import { lazy, Suspense } from "react";
import { mount } from "./mount";
import { CloudApp } from "./pages/cloud";

const PrivateDesk = lazy(() => import("./features/desk/private-desk"));
mount(
  document.getElementById("root")?.dataset["workspace"] === "private" ? (
    <Suspense fallback={<p role="status">正在打开工作台…</p>}>
      <PrivateDesk />
    </Suspense>
  ) : (
    <CloudApp />
  ),
);
