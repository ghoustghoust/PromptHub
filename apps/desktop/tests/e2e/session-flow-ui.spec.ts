import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication } from "@playwright/test";
import { closePromptHub, launchPromptHub, setAppSettings } from "./helpers/electron";

/** Narrow target the flow surface must fit without horizontal overflow. */
const NARROW_WIDTH = 900;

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
    const wideWidth = await page.evaluate(() => window.innerWidth);
    await app.evaluate(({ BrowserWindow }, width) => {
      BrowserWindow.getAllWindows()[0]?.setSize(width, 1100);
    }, NARROW_WIDTH);
    // The window carries a 1px resize border, so a 900px request lands the
    // renderer viewport on 901. Proving the resize narrowed the layout is what
    // makes the overflow number below meaningful.
    expect(wideWidth).toBeGreaterThan(NARROW_WIDTH + 1);
    await expect
      .poll(() => page.evaluate(() => window.innerWidth), {
        message: "window width should reach the 900px narrow target",
      })
      .toBeLessThanOrEqual(NARROW_WIDTH + 1);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
