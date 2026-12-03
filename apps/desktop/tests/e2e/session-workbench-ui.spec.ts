import { expect, test, type ElectronApplication } from "@playwright/test";
import fs from "fs";
import os from "os";
import path from "path";

import {
  captureAppPage,
  closePromptHub,
  launchPromptHub,
  setAppSettings,
} from "./helpers/electron";

const SCREENSHOT_DIR = path.resolve(__dirname, "../../../../outputs/session-skill-20261130");

async function resize(
  app: ElectronApplication,
  width: number,
  height: number,
): Promise<void> {
  await app.evaluate(({ BrowserWindow }, size) => {
    const window = BrowserWindow.getAllWindows()[0];
    window?.setSize(size.width, size.height);
    window?.showInactive();
  }, { width, height });
}

test("session window opens the skill chat shell", async () => {
  test.setTimeout(120_000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-session-skill-"));
  const profile = path.join(root, "profile");
  let app: ElectronApplication | null = null;
  try {
    const launched = await launchPromptHub(null, { userDataDir: profile });
    app = launched.app;
    const page = launched.page;
    await setAppSettings(page, {
      language: "en",
      autoCheckUpdate: false,
      modelRouteDefaults: { mainText: "chat" },
      aiModels: [{
        id: "chat",
        type: "chat",
        provider: "openai",
        apiProtocol: "openai",
        apiKey: "test-key",
        apiUrl: "https://example.com/v1",
        model: "gpt-4o-mini",
        isDefault: true,
      }],
    });

    await page.getByRole("button", { name: "Session", exact: true }).click();
    await expect(page.getByTestId("session-composer")).toBeVisible();
    await expect(page.getByTestId("session-messages")).toBeVisible();
    await expect(page.getByTestId("session-budget")).toBeVisible();
    await expect(page.getByTestId("session-materials")).toBeVisible();
    await expect(page.getByTestId("session-attach")).toBeVisible();
    const contextTier = page.getByLabel("Context window");
    await expect(contextTier).toBeVisible();
    await contextTier.click();
    await page.getByRole("option", { name: "16K", exact: true }).click();
    await expect(contextTier).toContainText("16K");
    await expect(page.getByTestId("session-history-open")).toBeVisible();
    await expect(page.getByTestId("session-install-skill")).toBeVisible();
    await page.getByTestId("session-history-open").click();
    await expect(page.getByTestId("session-history")).toBeVisible();
    await expect(page.getByText("No saved sessions yet. Send a message to create one.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText("No skill registered yet.").first()).toBeVisible();
    await page.getByTestId("session-composer").fill("Write a four-beat outline.");
    await expect(page.getByTestId("session-send")).toBeDisabled();

    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await resize(app, 1440, 900);
    await page.waitForTimeout(300);
    await page.getByTestId("session-open-materials").click();
    await expect(page.getByTestId("term-picker")).toBeVisible();
    await page.waitForTimeout(500);
    await captureAppPage(app, page, path.join(SCREENSHOT_DIR, "03-materials-terms-1440.png"));
    await page.getByTestId("session-material-tab-knowledge").click();
    await expect(page.getByTestId("session-knowledge-picker")).toBeVisible();
    await page.getByTestId("session-material-tab-references").click();
    await expect(page.getByTestId("orchestrator-reference-picker")).toBeVisible();
    await expect(page.getByTestId("session-import-references")).toBeVisible();
    await page.waitForTimeout(500);
    await captureAppPage(app, page, path.join(SCREENSHOT_DIR, "04-materials-references-1440.png"));
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(page.getByTestId("term-picker")).toBeHidden();

    await resize(app, 1440, 900);
    await page.waitForTimeout(300);
    await captureAppPage(app, page, path.join(SCREENSHOT_DIR, "01-skill-session-1440.png"));
    await resize(app, 900, 1100);
    await page.waitForTimeout(300);
    await captureAppPage(app, page, path.join(SCREENSHOT_DIR, "02-skill-session-900.png"));
  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("session blocks a local run until the engine is started", async () => {
  test.setTimeout(120_000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-session-skill-local-"));
  const profile = path.join(root, "profile");
  let app: ElectronApplication | null = null;
  try {
    const launched = await launchPromptHub(null, { userDataDir: profile });
    app = launched.app;
    const page = launched.page;
    await setAppSettings(page, {
      language: "en",
      autoCheckUpdate: false,
      modelRouteDefaults: { mainText: "model_local_llama_cpp" },
      aiModels: [{
        id: "model_local_llama_cpp",
        type: "chat",
        provider: "llama",
        apiProtocol: "openai",
        apiKey: "",
        apiUrl: "http://127.0.0.1:8080/v1",
        model: "j27b",
        isDefault: true,
        capabilities: { chat: true },
      }],
    });

    await page.getByRole("button", { name: "Session", exact: true }).click();
    await expect(page.getByTestId("session-local-engine-start")).toBeVisible();
    await page.getByTestId("session-composer").fill("Write a four-beat outline.");
    await expect(page.getByTestId("session-send")).toBeDisabled();
  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});