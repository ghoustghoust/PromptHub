import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication } from "@playwright/test";
import { closePromptHub, launchPromptHub, setAppSettings } from "./helpers/electron";

test("session shows the flow strip, saves a draft and blocks a unit without materials", async () => {
  test.setTimeout(180_000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-session-flow-"));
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
      aiModels: [
        {
          id: "chat",
          type: "chat",
          provider: "openai",
          apiProtocol: "openai",
          apiKey: "test-key",
          apiUrl: "https://example.com/v1",
          model: "gpt-4o-mini",
          isDefault: true,
        },
      ],
    });
    await page.getByRole("button", { name: "Session", exact: true }).click();
    await expect(page.getByTestId("session-flow-strip")).toBeVisible();
    await expect(page.getByTestId("session-flow-stage-outline")).toHaveAttribute(
      "data-status",
      "next",
    );

    await page.getByTestId("session-stage-draft").fill("A courier crosses a wet market.");
    await page.getByTestId("session-stage-save").click();
    await expect(page.getByTestId("session-flow-stage-outline")).toHaveAttribute(
      "data-status",
      "done",
    );

    await page.getByTestId("session-flow-stage-unit").click();
    await expect(page.getByTestId("session-unit-materials")).toBeVisible();
    await page.getByTestId("session-unit-material-mode").click();
    await page.getByRole("option", { name: "First frame" }).click();
    await expect(page.getByTestId("session-unit-run")).toBeDisabled();
    await expect(page.getByTestId("session-stage-blockers")).toContainText("materials");

    // Electron takes the two bounds as numbers; an object literal reaches the
    // native binding as a single argument and throws.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(900, 1100);
    });
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});