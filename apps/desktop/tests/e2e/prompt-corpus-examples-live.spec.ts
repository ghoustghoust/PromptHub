import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";
import {
  captureAppPage,
  closePromptHub,
  launchPromptHub,
  setAppSettings,
} from "./helpers/electron";

/**
 * Uses the real vocabulary and corpus database in an isolated profile, so the
 * example pane is proven against actual links rather than fixtures.
 */
const LIVE = process.env.PROMPTHUB_CORPUS_EXAMPLES_LIVE === "1";
const SOURCE_DB = path.join(
  process.env.APPDATA ?? "",
  "PromptHub",
  "data",
  "prompthub.db",
);
const OUTPUT_DIR = path.resolve(__dirname, "../../../../outputs/corpus-examples-20261201");

interface LinkedTerm {
  id: string;
  en: string;
  category: string;
  links: number;
}

/**
 * Several vocabulary rows can share one word, and only some carry corpus links.
 * Resolve the linked row so the example pane is tested against real evidence.
 */
function seedIsolatedDatabase(profile: string): LinkedTerm {
  const dataDir = path.join(profile, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const target = path.join(dataDir, "prompthub.db");
  const snapshot = path.join(dataDir, "corpus-snapshot.db");
  const source = new DatabaseSync(SOURCE_DB, { readOnly: true });
  source.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
  source.close();
  fs.copyFileSync(snapshot, target);
  fs.rmSync(snapshot, { force: true });
  const database = new DatabaseSync(target);
  database.exec("DELETE FROM prompt_orchestrator_state");
  const row = database
    .prepare(
      `SELECT t.id AS id, t.en AS en, t.category AS category, COUNT(*) AS links
       FROM prompt_corpus_term_links l
       JOIN prompt_terms t ON t.id = l.term_id
       WHERE lower(t.en) = 'backlighting'
       GROUP BY t.id
       ORDER BY links DESC
       LIMIT 1`,
    )
    .get();
  database.close();
  if (
    !row ||
    typeof row.id !== "string" ||
    typeof row.en !== "string" ||
    typeof row.category !== "string" ||
    typeof row.links !== "number"
  ) {
    throw new Error("Seeded corpus database has no linked backlighting term.");
  }
  return { id: row.id, en: row.en, category: row.category, links: row.links };
}

async function openAssembly(page: Page): Promise<void> {
  const entry = page.getByRole("button", { name: "Prompt Orchestrator", exact: true });
  if ((await entry.count()) > 0) await entry.click();
  await expect(page.getByTestId("orchestrator-workspace")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Who drives the draft" }).click();
  await page.getByRole("option", { name: "Term-driven · human decides" }).click();
  await page.getByTestId("orchestrator-workspace-tab-picker").click();
  await page.getByTestId("orchestrator-open-corpus").click();
  await expect(page.getByTestId("orchestrator-corpus-workspace")).toBeVisible();
}

test("real corpus links power the term example pane", async () => {
  test.skip(!LIVE, "Set PROMPTHUB_CORPUS_EXAMPLES_LIVE=1 to run against the real database.");
  test.setTimeout(300_000);
  expect(fs.existsSync(SOURCE_DB), `Missing database: ${SOURCE_DB}`).toBe(true);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-corpus-examples-live-"));
  const profile = path.join(tempRoot, "profile");
  let app: Awaited<ReturnType<typeof launchPromptHub>>["app"] | null = null;
  try {
    const initial = await launchPromptHub(null, { userDataDir: profile });
    await setAppSettings(initial.page, { language: "en", autoCheckUpdate: false });
    await closePromptHub(initial.app, profile, { preserveUserDataDir: true });

    const term = seedIsolatedDatabase(profile);

    const launched = await launchPromptHub(null, { userDataDir: profile });
    app = launched.app;
    const page = launched.page;
    await setAppSettings(page, { language: "en", autoCheckUpdate: false });
    await openAssembly(page);

    const workspace = page.getByTestId("orchestrator-corpus-workspace");
    await workspace.getByTestId("term-picker-search").fill(term.en);
    // Search renders one field at a time; switch to the field that owns the term.
    await workspace.getByTestId(`term-category-${term.category}`).click();
    const chip = workspace.locator(`[data-testid="term-chip-${term.id}"]`);
    await expect(chip).toBeVisible({ timeout: 30_000 });
    await chip.click();

    const examplesButton = workspace.locator(`[data-testid="term-examples-${term.id}"]`);
    await expect(examplesButton).toBeVisible();
    await examplesButton.click();
    const panel = page.getByTestId("term-examples-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(term.en, { ignoreCase: true });

    const firstAppend = page.locator('[data-testid^="term-example-append-"]').first();
    await expect(firstAppend).toBeVisible({ timeout: 30_000 });
    const count = await page.locator('[data-testid^="term-example-append-"]').count();
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(5);
    const firstExample = panel.locator("article p").first();
    const exampleText = (await firstExample.innerText()).trim();
    expect(exampleText.length).toBeGreaterThan(0);

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    // capturePage returns the last painted frame; wait for the pane to paint.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await captureAppPage(app, page, path.join(OUTPUT_DIR, "term-examples-real.png"));

    const preview = page.getByTestId("orchestrator-merged-preview");
    const previewBefore = await preview.innerText();
    await firstAppend.click();
    await expect
      .poll(async () => (await preview.innerText()) !== previewBefore)
      .toBe(true);
    await expect(preview).toContainText(exampleText.slice(0, 24));
    fs.writeFileSync(
      path.join(OUTPUT_DIR, "result.json"),
      JSON.stringify(
        {
          term: term.en,
          termId: term.id,
          linkedPrompts: term.links,
          examplesShown: count,
          applied: true,
        },
        null,
        2,
      ),
    );
  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});