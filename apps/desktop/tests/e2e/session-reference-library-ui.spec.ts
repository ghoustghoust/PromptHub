import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication } from "@playwright/test";
import {
  closePromptHub,
  launchPromptHub,
  setAppLanguage,
} from "./helpers/electron";

const SOURCE_DB = path.join(process.env.APPDATA ?? "", "PromptHub", "data", "prompthub.db");
const OUTPUT_DIR = path.resolve(__dirname, "../../../../outputs/reference-library-ui-20261130");

test("session shows the imported reference library", async () => {
  test.setTimeout(180_000);
  test.skip(
    process.env.PROMPTHUB_REFERENCE_UI !== "1",
    "set PROMPTHUB_REFERENCE_UI=1 to run the reference library UI check",
  );
  test.skip(!fs.existsSync(SOURCE_DB), "real profile is not available");

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-reference-ui-"));
  const profile = path.join(root, "profile");
  let app: ElectronApplication | null = null;
  try {
    const initialized = await launchPromptHub(null, { userDataDir: profile });
    await setAppLanguage(initialized.page, "en");
    await initialized.app.close();
    fs.mkdirSync(path.join(profile, "data"), { recursive: true });
    fs.copyFileSync(SOURCE_DB, path.join(profile, "data", "prompthub.db"));

    const launched = await launchPromptHub(null, { userDataDir: profile });
    app = launched.app;
    const page = launched.page;
    await setAppLanguage(page, "en");
    await page.waitForLoadState("domcontentloaded");
    await page.getByRole("button", { name: "Session", exact: true }).click();
    await page.getByTestId("session-open-materials").click();
    await page.getByTestId("session-material-tab-references").click();
    await expect(page.getByTestId("orchestrator-reference-picker")).toBeVisible();
    await expect(page.locator('[data-testid^="reference-card-"]')).toHaveCount(80, {
      timeout: 60_000,
    });
    await expect(page.locator('[data-testid^="reference-card-"] img').first()).toHaveAttribute(
      "src",
      /^local-reference-image:\/\/ref\//,
    );
    await page.waitForTimeout(800);
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(OUTPUT_DIR, "reference-library.png"),
      fullPage: false,
    });
  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});