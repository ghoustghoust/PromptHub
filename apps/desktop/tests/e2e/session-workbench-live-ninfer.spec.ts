import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication } from "@playwright/test";
import type { LocalLlamaEngineConfig } from "@prompthub/shared/types";
import {
  captureAppPage,
  closePromptHub,
  launchPromptHub,
  setAppLanguage,
} from "./helpers/electron";

const APP_DATA = path.join(process.env.APPDATA ?? "", "PromptHub");
const SOURCE_CONFIG = path.join(APP_DATA, "config", "local-llama.json");
const SOURCE_DB = path.join(APP_DATA, "data", "prompthub.db");
const OUTPUT_DIR = path.resolve(__dirname, "../../../../outputs/session-skill-live-20261130");

test("session loads the original skill and streams a richer answer", async () => {
  test.setTimeout(1_200_000);
  test.skip(!fs.existsSync(SOURCE_CONFIG) || !fs.existsSync(SOURCE_DB), "real profile is not available");

  const source = JSON.parse(fs.readFileSync(SOURCE_CONFIG, "utf8")) as LocalLlamaEngineConfig;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-session-skill-live-"));
  const profile = path.join(root, "profile");
  let app: ElectronApplication | null = null;
  try {
    const initialized = await launchPromptHub(null, { userDataDir: profile });
    await setAppLanguage(initialized.page, "en");
    await initialized.app.close();

    fs.mkdirSync(path.join(profile, "config"), { recursive: true });
    fs.mkdirSync(path.join(profile, "data"), { recursive: true });
    fs.writeFileSync(
      path.join(profile, "config", "local-llama.json"),
      JSON.stringify(source, null, 2),
      "utf8",
    );
    fs.copyFileSync(SOURCE_DB, path.join(profile, "data", "prompthub.db"));

    const launched = await launchPromptHub(null, { userDataDir: profile });
    app = launched.app;
    const page = launched.page;
    await setAppLanguage(page, "en");
    await page.waitForLoadState("domcontentloaded");
    await page.evaluate(async (config) => {
      await window.api.localLlama.unload().catch(() => undefined);
      await window.api.localLlama.saveConfig(config);
    }, source);

    await page.getByRole("button", { name: "Session", exact: true }).click();
    await expect(page.getByTestId("session-local-engine-start")).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("session-local-engine-start").click();
    const connected = page.getByTestId("session-local-engine-status").filter({ hasText: "Connected" });
    const failed = page.getByTestId("session-local-engine-error");
    await expect(connected.or(failed)).toBeVisible({ timeout: 300_000 });
    if ((await failed.count()) > 0) throw new Error(`Local engine failed to start: ${await failed.innerText()}`);

    await page.getByRole("button", { name: "Skill", exact: true }).click();
    await page.getByRole("option", { name: /斯坦尼/ }).click();
    await expect(page.getByTestId("session-view-original")).toBeVisible({ timeout: 60_000 });

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    await page.getByTestId("session-open-materials").click();
    await expect(page.getByTestId("term-picker")).toBeVisible({ timeout: 60_000 });
    await page.getByLabel("Search terms").fill("cinematic");
    const firstTerm = page
      .locator('[data-testid^="term-chip-"]')
      .filter({ hasText: /cinematic/i })
      .first();
    await expect(firstTerm).toBeVisible({ timeout: 60_000 });
    await firstTerm.click();
    await expect(page.locator('[data-testid^="session-material-term-"]')).toHaveCount(1);
    const materialsBudget = /materials (\d+)/.exec(
      await page.getByTestId("session-budget").innerText(),
    );
    expect(materialsBudget).not.toBeNull();
    expect(Number(materialsBudget?.[1] ?? 0)).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    await captureAppPage(app, page, path.join(OUTPUT_DIR, "materials-selected.png"));
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(page.getByTestId("term-picker")).toBeHidden();
    await expect(page.getByTestId("session-open-materials")).toBeVisible();
    await page.waitForTimeout(800);
    await captureAppPage(app, page, path.join(OUTPUT_DIR, "materials-budget.png"));

    await page.getByTestId("session-composer").fill(
      "写一个四拍大纲，每拍一句话：信使在雨夜市场街送一封密封的信，收信人不在，他决定等。",
    );
    await page.getByTestId("session-send").click();

    await expect(page.getByTestId("session-skill-plan")).toBeVisible({ timeout: 300_000 });
    const assistant = page.getByTestId("session-message-assistant").last();
    await expect(assistant).toBeVisible({ timeout: 900_000 });
    const assistantText = assistant.getByTestId("session-message-text");
    await expect.poll(
      async () => (await assistantText.innerText()).length,
      { timeout: 900_000, intervals: [1000] },
    ).toBeGreaterThan(300);
    // Wait for the stream to settle so the saved output is the complete answer.
    await expect(page.getByTestId("session-thinking")).toHaveCount(0, { timeout: 900_000 });
    const text = await assistantText.innerText();
    expect(text.length).toBeGreaterThan(300);
    expect(text).toMatch(/场景|节拍|动作流/);

    fs.writeFileSync(path.join(OUTPUT_DIR, "skill-output.txt"), text, "utf8");

    await page.getByTestId("session-save-message").last().click();
    await expect(page.getByTestId("session-save-message").last()).toContainText("Saved", {
      timeout: 30_000,
    });

    await assistant.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await captureAppPage(app, page, path.join(OUTPUT_DIR, "skill-chat-result.png"));
  } finally {
    const logPath = path.join(profile, "logs", "local-llama-engine.log");
    if (fs.existsSync(logPath)) {
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
      fs.copyFileSync(logPath, path.join(OUTPUT_DIR, "engine.log"));
    }
    if (app) {
      await app.evaluate(() => window.api.localLlama.stop().catch(() => undefined)).catch(() => undefined);
      await closePromptHub(app, profile).catch(() => undefined);
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});