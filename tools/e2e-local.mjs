#!/usr/bin/env node
/**
 * Local HTTP E2E: starts the real Worker in workerd against local D1/R2,
 * seeds an author, member and owner, then exercises the full author -> review -> public flow.
 *
 * Usage: node tools/e2e-local.mjs
 * HTTP-only smoke: node tools/e2e-local.mjs --http-only (does not verify browser journeys).
 * Requires: built apps/worker/web/dist and local D1 migrations.
 */
import { runAdminReviewChecks, runPolicyGateCheck } from "./e2e/browser-admin.mjs";
import {
  runAuthorCollectionCheck,
  runAuthoringDraftCheck,
  runAuthorReviseRejectedCheck,
  runWithdrawAndDeleteCheck,
} from "./e2e/browser-authoring.mjs";
import { runDeviceLoginCheck } from "./e2e/browser-device-login.mjs";
import { runDraftShortcutCheck } from "./e2e/browser-draft-shortcut.mjs";
import { runInstalledDialogScrollCheck, runInstalledSessionCheck } from "./e2e/browser-installed-session.mjs";
import { runBrowserPublicChecks } from "./e2e/browser-public.mjs";
import { runStartPackCheck } from "./e2e/browser-start-pack.mjs";
import { runTavernClientCheck } from "./e2e/browser-tavern-client.mjs";
import { runUploadRecoveryChecks } from "./e2e/browser-upload-recovery.mjs";
import { runWorldbookEstimateReceiptCheck } from "./e2e/browser-worldbook-estimate.mjs";
import { chromiumExecutable, createHarness } from "./e2e/harness.mjs";
import { runHttpChecks } from "./e2e/http-checks.mjs";

async function main() {
  const harness = createHarness();
  try {
    await harness.start();
    const state = await runHttpChecks(harness);

    const httpOnly = process.argv.includes("--http-only");
    const executablePath = httpOnly ? null : chromiumExecutable();
    if (!httpOnly && executablePath) {
      await harness.runWithBrowser(executablePath, async (browserCtx) => {
        // Schedule discovery before the embedded site can cache an empty home response.
        await runBrowserPublicChecks(browserCtx, state);
        await runTavernClientCheck(browserCtx, state.mixedProject);
        await runDeviceLoginCheck(browserCtx);
        await runAuthoringDraftCheck(browserCtx);
        await runWorldbookEstimateReceiptCheck(browserCtx);
        await runAdminReviewChecks(browserCtx, state);
        await runAuthorReviseRejectedCheck(browserCtx, state);
        await runPolicyGateCheck(browserCtx);
        await runAuthorCollectionCheck(browserCtx);
        await runWithdrawAndDeleteCheck(browserCtx);
        await runDraftShortcutCheck(browserCtx);
        await runStartPackCheck(browserCtx);
        await runUploadRecoveryChecks(browserCtx);
        await runInstalledSessionCheck(browserCtx, state.project.project.id);
        await runInstalledDialogScrollCheck(browserCtx, state.project.project.id);
      });
    } else if (!httpOnly) {
      throw new Error(
        "Browser E2E requires cached Chromium or PLAYWRIGHT_CHROMIUM_EXECUTABLE; refusing to skip journeys",
      );
    }

    console.log(`E2E ${harness.passed.length}/${harness.passed.length} passed`);
  } finally {
    harness.stop();
  }
}

main().catch((error) => {
  console.error(error.stack ?? error);
  process.exitCode = 1;
});
