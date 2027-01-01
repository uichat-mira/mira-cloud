import { lazy, Suspense } from "react";
import { mount } from "./mount";
import { CloudApp } from "./pages/cloud";

const PrivateDesk = lazy(() => import("./features/desk/private-desk"));
const workspace = document.getElementById("root")?.dataset["workspace"];
mount(
  workspace === "private" || workspace === "cloud" ? (
    <Suspense fallback={<p role="status">正在打开工作台…</p>}>
      <PrivateDesk workspace={workspace} />
    </Suspense>
  ) : (
    <CloudApp />
  ),
);
