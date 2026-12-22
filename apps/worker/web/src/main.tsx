import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { exposeWebBuildToHost } from "./lib/web-build";
import { mountDebugBar } from "./preview/DebugBar";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root");

function renderApp(): void {
  exposeWebBuildToHost();
  createRoot(root!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

if (import.meta.env.DEV && import.meta.env.MODE === "local-preview") {
  void mountDebugBar().then(renderApp);
} else {
  renderApp();
}
