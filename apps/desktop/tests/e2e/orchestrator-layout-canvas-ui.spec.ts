import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { closePromptHub, launchPromptHub, setAppLanguage } from "./helpers/electron";

const OUTPUT_DIR = path.resolve(__dirname, "../../../../outputs/prompt-new-branch1s-20261128");

test("the layout canvas fits the visible area and starts empty", async () => {
  test.setTimeout(600_000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-layout-fit-"));
  const profile = path.join(root, "profile");
  const report: Record<string, unknown> = {};
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  let app: Awaited<ReturnType<typeof launchPromptHub>>["app"] | null = null;
  try {
    const launched = await launchPromptHub(null, { userDataDir: profile });
    app = launched.app;
    const page = launched.page;
    await setAppLanguage(page, "en");
    await page.waitForLoadState("domcontentloaded");
    const entry = page.getByRole("button", { name: "Prompt Orchestrator", exact: true });
    if ((await entry.count()) > 0) await entry.click();
    await expect(page.getByTestId("orchestrator-writing-layer")).toBeVisible({ timeout: 60_000 });

    await page.getByRole("button", { name: "Who drives the draft" }).click();
    await page.getByRole("option", { name: /Term-driven/ }).click();
    const panel = page.getByTestId("orchestrator-config-panel");
    await panel.locator('button[aria-haspopup="listbox"][aria-label="Output format"]').click();
    await page.getByRole("option", { name: "Exact Layout JSON", exact: true }).click();
    await expect(page.getByTestId("moss-layout-editor")).toBeVisible({ timeout: 30_000 });

    await page.getByTestId("orchestrator-workspace-tab-canvas").click();
    const host = page.getByTestId("moss-layout-stage-host");
    const canvas = page.getByTestId("moss-layout-canvas");
    await expect(canvas).toBeVisible({ timeout: 30_000 });

    const measure = () =>
      page.evaluate(() => {
        const host = document.querySelector('[data-testid="moss-layout-stage-host"]') as HTMLElement;
        const canvas = document.querySelector('[data-testid="moss-layout-canvas"]') as HTMLElement;
        const hostBox = host.getBoundingClientRect();
        const canvasBox = canvas.getBoundingClientRect();
        return {
          hostWidth: Math.round(hostBox.width),
          hostHeight: Math.round(hostBox.height),
          canvasWidth: Math.round(canvasBox.width),
          canvasHeight: Math.round(canvasBox.height),
          ratio: Number((canvasBox.width / canvasBox.height).toFixed(3)),
        };
      });

    const first = await measure();
    report.first = first;
    // The stage sits inside the host and uses most of the limiting axis.
    expect(first.canvasWidth).toBeLessThanOrEqual(first.hostWidth);
    expect(first.canvasHeight).toBeLessThanOrEqual(first.hostHeight);
    expect(Math.max(first.canvasWidth, first.canvasHeight)).toBeGreaterThan(
      Math.min(first.hostWidth, first.hostHeight) * 0.85,
    );
    expect(first.ratio).toBeGreaterThan(0.9);
    expect(first.ratio).toBeLessThan(1.1);

    // A fresh workspace starts with no boxes at all.
    expect(await page.locator("[data-layout-box]").count()).toBe(0);

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(1100, 780);
    });
    await page.waitForTimeout(600);
    const second = await measure();
    report.second = second;
    expect(second.canvasWidth).toBeLessThanOrEqual(second.hostWidth);
    expect(second.canvasHeight).toBeLessThanOrEqual(second.hostHeight);
    expect(second.canvasWidth).not.toBe(first.canvasWidth);

    await page.getByTestId("layout-add-object").click();
    await page.getByTestId("layout-add-text").click();
    await page.getByTestId("layout-box-text").fill("PROMPTHUB LAYOUT");
    await page.getByTestId("layout-lint").click();
    const diagnostics = page.getByTestId("layout-diagnostics-panel");
    await expect(diagnostics).toBeVisible();
    await expect(diagnostics).toContainText("0 errors");
    const diagnosticText = await diagnostics.innerText();
    await page.getByTestId("layout-align").click();
    await expect(page.getByTestId("layout-tool-note")).toBeVisible();
    await page.getByTestId("layout-preview").click();
    await expect(page.getByTestId("layout-preview-dialog")).toBeVisible();
    await expect(page.getByTestId("layout-preview-image")).toHaveAttribute(
      "src",
      /^data:image\/svg\+xml/,
    );
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("layout-preview-dialog")).toHaveCount(0);
    report.tools = { diagnosticText, lint: true, align: true, preview: true };

    const shot = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const image = await win.webContents.capturePage();
      return image.toPNG().toString("base64");
    });
    fs.writeFileSync(path.join(OUTPUT_DIR, "layout-canvas-fit.png"), Buffer.from(shot, "base64"));
    report.ok = true;
  } finally {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUTPUT_DIR, "layout-canvas-fit.json"), JSON.stringify(report, null, 2));
    if (app) await closePromptHub(app, profile, { preserveUserDataDir: false });
  }
});