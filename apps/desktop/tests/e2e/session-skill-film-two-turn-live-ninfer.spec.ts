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
const OUTPUT_DIR = path.resolve(__dirname, "../../../../outputs/session-skill-film-20261130");

test("Skill-Film keeps a second turn on the 32K window", async () => {
  test.setTimeout(1_500_000);
  test.skip(
    process.env.PROMPTHUB_SKILL_FILM_TWO_TURN !== "1",
    "set PROMPTHUB_SKILL_FILM_TWO_TURN=1 to run the two-turn Skill-Film probe",
  );
  test.skip(
    !fs.existsSync(SOURCE_CONFIG) || !fs.existsSync(SOURCE_DB),
    "real local profile is not available",
  );

  const source = JSON.parse(fs.readFileSync(SOURCE_CONFIG, "utf8")) as LocalLlamaEngineConfig;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-skill-film-"));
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
    await page.getByRole("option", { name: /Skill-Film/ }).click();
    await expect(page.getByTestId("session-view-original")).toBeVisible({ timeout: 60_000 });

    const firstPrompt =
      "做一段真人电影分镜：雨夜市场街，信使等待缺席的收信人，30 秒，6 个镜头。保留机位、景别和动作接续。";
    await page.getByTestId("session-composer").fill(firstPrompt);
    await page.getByTestId("session-send").click();
    await expect(page.getByTestId("session-skill-plan")).toBeVisible({ timeout: 300_000 });

    const firstAssistant = page.getByTestId("session-message-assistant").first();
    await expect(firstAssistant).toBeVisible({ timeout: 900_000 });
    const firstText = firstAssistant.getByTestId("session-message-text");
    await expect.poll(
      async () => (await firstText.innerText()).length,
      { timeout: 900_000, intervals: [1000] },
    ).toBeGreaterThan(500);
    await expect(page.getByTestId("session-thinking")).toHaveCount(0, { timeout: 900_000 });
    await expect(page.getByTestId("session-stop")).toHaveCount(0, { timeout: 900_000 });
    await page.waitForTimeout(500);
    const firstOutput = await firstText.innerText();
    expect(firstOutput).toMatch(/storyboard|camera|live[_-]?action|镜头|分镜/i);

    const budgetAfterFirst = await page.getByTestId("session-budget").innerText();
    expect(budgetAfterFirst).toContain("32768");
    expect(budgetAfterFirst).toContain("4096");

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    await captureAppPage(app, page, path.join(OUTPUT_DIR, "first-turn.png"));

    await page.getByTestId("session-composer").fill(
      "把镜头 1 的机位改为固定，镜头 2 增加雨水打伞特写，其余镜头保持不变；输出完整镜头参数。",
    );
    await expect(page.getByTestId("session-send")).toBeEnabled();
    await page.getByTestId("session-send").click();

    await expect.poll(
      async () => page.getByTestId("session-message-assistant").count(),
      { timeout: 900_000, intervals: [1000] },
    ).toBeGreaterThanOrEqual(2);
    const secondAssistant = page.getByTestId("session-message-assistant").last();
    const secondText = secondAssistant.getByTestId("session-message-text");
    await expect.poll(
      async () => (await secondText.innerText()).length,
      { timeout: 900_000, intervals: [1000] },
    ).toBeGreaterThan(300);
    await expect(page.getByTestId("session-thinking")).toHaveCount(0, { timeout: 900_000 });
    await expect(page.getByTestId("session-stop")).toHaveCount(0, { timeout: 900_000 });
    await page.waitForTimeout(600);
    await secondAssistant.scrollIntoViewIfNeeded();
    const secondOutput = await secondText.innerText();
    expect(secondOutput).toMatch(/storyboard|camera|live[_-]?action|镜头|分镜/i);

    const truncatedCount = await page.getByTestId("session-truncated").count();
    fs.writeFileSync(path.join(OUTPUT_DIR, "first-output.txt"), firstOutput, "utf8");
    fs.writeFileSync(path.join(OUTPUT_DIR, "second-output.txt"), secondOutput, "utf8");
    fs.writeFileSync(
      path.join(OUTPUT_DIR, "result.json"),
      JSON.stringify(
        {
          budgetAfterFirst,
          firstLength: firstOutput.length,
          secondLength: secondOutput.length,
          truncatedCount,
        },
        null,
        2,
      ),
      "utf8",
    );
    await captureAppPage(app, page, path.join(OUTPUT_DIR, "second-turn.png"));

    await page.waitForTimeout(1_200);
    await page.getByTestId("session-history-open").click();
    await expect(page.getByTestId("session-history").getByRole("listitem")).toHaveCount(1, {
      timeout: 60_000,
    });
    await page.waitForTimeout(500);
    await captureAppPage(app, page, path.join(OUTPUT_DIR, "history.png"));
    await page.keyboard.press("Escape");

    await page.reload();
    await page.waitForLoadState("domcontentloaded");
    const historyButton = page.getByTestId("session-history-open");
    await expect(historyButton.or(page.getByRole("button", { name: "Session", exact: true }))).toBeVisible({
      timeout: 60_000,
    });
    if (!(await historyButton.isVisible().catch(() => false))) {
      await page.getByRole("button", { name: "Session", exact: true }).click();
    }
    await expect(page.getByTestId("session-message-assistant")).toHaveCount(2, { timeout: 60_000 });
    await expect(page.getByTestId("session-messages")).toContainText(/storyboard|camera/i);
    await page.waitForTimeout(500);
    await captureAppPage(app, page, path.join(OUTPUT_DIR, "after-reload.png"));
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