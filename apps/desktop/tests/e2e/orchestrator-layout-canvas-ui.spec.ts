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

    const editor = page.getByTestId("moss-layout-editor");
    const canvasWidthInput = editor.getByLabel("Canvas width", { exact: true });
    const canvasHeightInput = editor.getByLabel("Canvas height", { exact: true });

    // Preview rectangles are top-left canvas pixels, the grid the Python
    // authority snaps, so every edge must be an exact 16px multiple.
    const previewEdges = async (): Promise<number[]> => {
      await page.getByTestId("layout-preview").click();
      const dialog = page.getByTestId("layout-preview-dialog");
      await expect(dialog).toBeVisible();
      const image = page.getByTestId("layout-preview-image");
      await expect(image).toHaveAttribute("src", /^data:image\/svg\+xml/);
      // The src attribute lands before the browser has decoded the SVG, so the
      // measured rects are only trustworthy once the image has real pixels.
      await expect
        .poll(async () => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
      const src = (await image.getAttribute("src")) ?? "";
      const svg = decodeURIComponent(src.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""));
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      const rects = [...svg.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/g)];
      expect(rects.length).toBeGreaterThan(0);
      return rects.flatMap((match) => {
        const [x, y, width, height] = match.slice(1).map(Number);
        return [x, y, x + width, y + height];
      });
    };
    const offGrid = (edges: number[]): number[] =>
      edges.filter(
        (edge) => Math.abs(edge - Math.round(edge)) > 1e-6 || Math.round(edge) % 16 !== 0,
      );

    await page.getByTestId("layout-lint").click();
    const diagnostics = page.getByTestId("layout-diagnostics-panel");
    await expect(diagnostics).toBeVisible();
    await expect(diagnostics).toContainText("0 errors");
    // Box 1 is the empty-caption object box, so the panel must name it instead
    // of showing a generic warning line.
    const captionFinding = diagnostics.getByRole("button", {
      name: /Box 1 has no visual description/,
    });
    await expect(captionFinding).toBeVisible();
    const diagnosticText = await diagnostics.innerText();
    expect(diagnosticText).toContain("Box 1 has no visual description.");

    // A diagnostic selects the box it talks about. The text box added last is
    // still selected, so its exact-text editor must disappear after the click.
    await expect(page.getByTestId("layout-box-text")).toHaveCount(1);
    await captionFinding.click();
    await expect(page.getByTestId("layout-box-caption")).toBeVisible();
    await expect(page.getByTestId("layout-box-caption")).toHaveValue("");
    await expect(page.getByTestId("layout-box-text")).toHaveCount(0);
    await expect(page.getByTestId("layout-box-1")).toHaveClass(/ring-primary/);
    await expect(page.getByTestId("layout-box-2")).not.toHaveClass(/ring-primary/);

    // 1024x1024: both extents are 32-multiples, so top-left edges land on 16 and
    // the center-origin compiled coordinates do too. No offset caveat here.
    await page.getByTestId("layout-align").click();
    const note = page.getByTestId("layout-tool-note");
    await expect(note).toBeVisible();
    // Aligning rewrites the boxes, so the lint result it invalidates closes.
    await expect(diagnostics).toHaveCount(0);
    const alignNote = await note.innerText();
    expect(alignNote).toMatch(/Aligned \d+ boxes/);
    await expect(page.getByTestId("layout-align-shift")).toContainText("px");
    await expect(page.getByTestId("layout-align-caveat")).toHaveCount(0);
    const squareOffGrid = offGrid(await previewEdges());
    expect(squareOffGrid).toEqual([]);

    // The toolbar offers the MOSS grid plus a coarser 32px step.
    const gridSelect = page.getByTestId("layout-align-grid");
    await expect(gridSelect).toContainText("16px");
    await gridSelect.locator("button").click();
    await page.getByRole("option", { name: "32px" }).click();
    await expect(gridSelect).toContainText("32px");
    await page.getByTestId("layout-align").click();
    await expect(note).toContainText("Aligned");

    // 1360x768: 1360 is a multiple of 16 but not 32, so the top-left grid still
    // lands on 16 while centered compiled coordinates are 8px off. The UI must
    // say so instead of implying a 16px centered grid.
    await gridSelect.locator("button").click();
    await page.getByRole("option", { name: "16px" }).click();
    await canvasWidthInput.fill("1360");
    await canvasHeightInput.fill("768");
    await page.getByTestId("layout-align").click();
    const caveat = page.getByTestId("layout-align-caveat");
    await expect(caveat).toBeVisible();
    await expect(caveat).toContainText("8px");
    const caveatText = await caveat.innerText();
    const wideNote = await note.innerText();
    const wideOffGrid = offGrid(await previewEdges());
    expect(wideOffGrid).toEqual([]);

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("layout-preview-dialog")).toHaveCount(0);
    report.tools = {
      diagnosticText,
      alignNote,
      wideNote,
      caveatText,
      offGrid: [...squareOffGrid, ...wideOffGrid],
      lint: true,
      align: true,
      preview: true,
    };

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