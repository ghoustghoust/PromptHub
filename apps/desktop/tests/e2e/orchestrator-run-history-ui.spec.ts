import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { closePromptHub, launchPromptHub, setAppLanguage } from "./helpers/electron";

test("orchestrator opens the stored run history", async () => {
  test.setTimeout(180_000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-run-history-"));
  const profile = path.join(root, "profile");
  const { app, page } = await launchPromptHub(null, { userDataDir: profile });
  try {
    await setAppLanguage(page, "en");
    const entry = page.getByRole("button", { name: "Prompt Orchestrator", exact: true });
    if ((await entry.count()) > 0) await entry.click();
    await expect(page.getByTestId("orchestrator-writing-layer")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("orchestrator-compilation-report-open")).toBeDisabled();
    await page.getByTestId("orchestrator-run-history-open").click();
    await expect(page.getByTestId("orchestrator-run-history")).toBeVisible();
    await expect(
      page.getByText("No orchestration runs recorded yet."),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("orchestrator-run-history")).toBeHidden();
  } finally {
    await closePromptHub(app, profile, { preserveUserDataDir: false });
    fs.rmSync(root, { recursive: true, force: true });
  }
});
