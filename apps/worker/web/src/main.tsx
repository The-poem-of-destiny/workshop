import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { exposeWebBuildToHost } from "./lib/web-build";
import { observeWebErrors } from "./lib/web-diagnostics";
import { mountDebugBar } from "./preview/DebugBar";
import { AppErrorBoundary, renderStartupFailure } from "./shell/AppErrorBoundary";
import "./styles.css";

const report = observeWebErrors();

function removeHiddenCompatFallback(): void {
  const fallback = document.getElementById("cw-compat-fallback");
  if (!fallback || typeof window.getComputedStyle !== "function") return;
  if (window.getComputedStyle(fallback).display === "none") {
    fallback.remove();
  }
}

function renderApp(): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("Missing #root");
  removeHiddenCompatFallback();
  try {
    exposeWebBuildToHost((error) => {
      console.warn("[命定创意工坊] 无法通告网页版本", error);
      report("version", error);
    });
  } catch (error) {
    console.warn("[命定创意工坊] 无法通告网页版本", error);
    report("version", error);
  }
  createRoot(root).render(
    <StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </StrictMode>,
  );
}

async function start() {
  if (import.meta.env.DEV && import.meta.env.MODE === "local-preview") await mountDebugBar();
  renderApp();
}

void start().catch((error) => {
  console.error("[命定创意工坊] 网页初始化失败", error);
  report("startup", error);
  renderStartupFailure(error);
});
