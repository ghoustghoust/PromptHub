import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  closePromptHub,
  launchPromptHub,
  setAppSettings,
} from "./helpers/electron";

interface CorpusFixture {
  folder: string;
  expectedCount: number;
  firstTitle: string;
  firstPositive: string;
}

function writeFixturePack(folder: string): CorpusFixture {
  fs.writeFileSync(
    path.join(folder, "fixture-pack.json"),
    JSON.stringify({
      id: "fixture-pack",
      type: "pack",
      title: "Fixture pack",
      entries: [
        {
          id: "alpha",
          title: "Alpha entry",
          tags: "positive alpha, solo",
          negative: "negative alpha",
          rating: "safe",
          path: ["Fixture", "常规"],
          note: "Steps: 28",
        },
        {
          id: "beta",
          title: "Beta entry",
          tags: "needle two, duo",
          negative: "negative beta",
          rating: "r18",
          path: ["Fixture", "NSFW"],
        },
      ],
    }),
    "utf8",
  );
  return {
    folder,
    expectedCount: 2,
    firstTitle: "Alpha entry",
    firstPositive: "positive alpha, solo",
  };
}

async function openOrchestrator(page: Page): Promise<void> {
  const entry = page.getByRole("button", { name: "Prompt Orchestrator", exact: true });
  if ((await entry.count()) > 0) await entry.click();
  await expect(page.getByTestId("orchestrator-workspace")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Who drives the draft" }).click();
  await page.getByRole("option", { name: "Term-driven · human decides" }).click();
  await page.getByTestId("orchestrator-workspace-tab-picker").click();
  await page.getByTestId("orchestrator-open-corpus").click();
  await expect(page.getByTestId("orchestrator-corpus-assembly")).toBeVisible();
  await expect(page.getByTestId("orchestrator-corpus-workspace")).toBeVisible();
}

const SEEDED_TERM_ID = "e2e-term";
const SEEDED_ENTRY_ID = "e2e-fixture:e2e-alpha";
const SEEDED_POSITIVE = "e2e example positive, soft light";

/** Seeds one vocabulary term, one corpus prompt, and the link between them. */
function seedTermWithExample(profile: string): void {
  const database = new DatabaseSync(path.join(profile, "data", "prompthub.db"));
  const now = Date.now();
  try {
    database
      .prepare(
        `INSERT INTO prompt_terms (
           id, category, subcategory, en, zh, series, template, "function",
           applicable_task, applicable_models, source, domain, validation_status, created_at
         ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, '[]', ?, 'shared', 'unvalidated', ?)`,
      )
      .run(SEEDED_TERM_ID, "lighting", "light", "e2e backlighting", "E2E 逆光", "e2e-fixture", now);
    database
      .prepare(
        `INSERT OR IGNORE INTO term_aliases
           (term_id, alias, alias_key, kind, origin, created_at)
         VALUES (?, ?, ?, 'zh', 'derived', ?)`,
      )
      .run(SEEDED_TERM_ID, "E2E 逆光", "e2e 逆光", now);
    database
      .prepare(
        `INSERT INTO prompt_corpus_entries (
           id, source_id, source_title, entry_id, title, positive, negative, rating,
           category_path, serial_title, note, character_prompts_json,
           image_name, width, height, imported_at
         ) VALUES (?, ?, ?, ?, ?, ?, '', 'safe', 'E2E/Test', NULL, '', '[]', NULL, NULL, NULL, ?)`,
      )
      .run(SEEDED_ENTRY_ID, "e2e-fixture", "E2E fixture", "e2e-alpha", "E2E example entry", SEEDED_POSITIVE, now);
    database
      .prepare(
        `INSERT INTO prompt_corpus_term_links (entry_id, term_id, weight, position)
         VALUES (?, ?, NULL, 0)`,
      )
      .run(SEEDED_ENTRY_ID, SEEDED_TERM_ID);
  } finally {
    database.close();
  }
}

test("uses a corpus prompt as the base draft and keeps vocabulary in the same workspace", async () => {
  test.setTimeout(180_000);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-corpus-e2e-"));
  const folder = path.join(tempRoot, "packs");
  fs.mkdirSync(folder, { recursive: true });
  const liveFolder = process.env.PROMPTHUB_CORPUS_FOLDER;
  const fixture = liveFolder
    ? {
        folder: liveFolder,
        expectedCount: Number(process.env.PROMPTHUB_CORPUS_COUNT ?? "1"),
        firstTitle: "",
        firstPositive: "",
      }
    : writeFixturePack(folder);
  const profile = path.join(tempRoot, "profile");
  let app: Awaited<ReturnType<typeof launchPromptHub>>["app"] | null = null;
  try {
    const launched = await launchPromptHub(null, { userDataDir: profile });
    app = launched.app;
    const page = launched.page;
    await setAppSettings(page, { language: "en", autoCheckUpdate: false });
    await openOrchestrator(page);

    await app.evaluate(({ dialog }, selectedPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedPath] });
    }, fixture.folder);
    await page.getByTestId("session-corpus-import").click();
    await expect(page.getByTestId("session-corpus-total")).toContainText(
      `${fixture.expectedCount}`,
      { timeout: 60_000 },
    );

    if (fixture.firstTitle) {
      await page.locator('[data-testid="corpus-card-fixture-pack:alpha"]').click();
      await page.locator('[data-testid="corpus-draft-fixture-pack:alpha"]').click();
      await expect(page.getByTestId("orchestrator-draft-bar")).toContainText(fixture.firstTitle);
      await expect(page.getByTestId("orchestrator-merged-preview")).toContainText(
        fixture.firstPositive,
      );
      const intent = page.getByTestId("orchestrator-intent");
      if (await intent.isVisible()) {
        await expect(intent).toHaveValue(new RegExp(fixture.firstPositive));
      }
      await page.getByTestId("corpus-search").fill("needle");
      await expect(page.getByText("Beta entry", { exact: true })).toBeVisible();
      await expect(page.getByText("Alpha entry", { exact: true })).toHaveCount(0);
    } else {
      const firstCard = page.locator('[data-testid^="corpus-card-"]').first();
      await firstCard.click();
      await page.locator('[data-testid^="corpus-draft-"]').first().click();
      await expect(page.getByTestId("orchestrator-draft-bar")).toBeVisible();
      await expect(page.getByTestId("orchestrator-merged-preview")).toContainText(/\S/);
    }
    await test.info().attach("corpus-assembly", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("opens real corpus examples for a selected term and applies one", async () => {
  test.setTimeout(180_000);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-corpus-examples-"));
  const profile = path.join(tempRoot, "profile");
  let app: Awaited<ReturnType<typeof launchPromptHub>>["app"] | null = null;
  try {
    const initial = await launchPromptHub(null, { userDataDir: profile });
    await setAppSettings(initial.page, { language: "en", autoCheckUpdate: false });
    await closePromptHub(initial.app, profile, { preserveUserDataDir: true });

    seedTermWithExample(profile);

    const launched = await launchPromptHub(null, { userDataDir: profile });
    app = launched.app;
    const page = launched.page;
    await openOrchestrator(page);

    const workspace = page.getByTestId("orchestrator-corpus-workspace");
    await workspace.getByTestId("term-picker-search").fill("e2e backlighting");
    const chip = workspace.locator('[data-testid^="term-chip-"]').first();
    await expect(chip).toBeVisible({ timeout: 30_000 });
    await chip.click();

    const examplesButton = workspace.locator('[data-testid^="term-examples-"]').first();
    await expect(examplesButton).toBeVisible();
    await examplesButton.click();
    await expect(page.getByTestId("term-examples-panel")).toBeVisible();
    const example = page.locator(`[data-testid="term-example-${SEEDED_ENTRY_ID}"]`);
    await expect(example).toBeVisible({ timeout: 30_000 });
    await expect(example).toContainText("E2E example entry");

    await page.locator(`[data-testid="term-example-draft-${SEEDED_ENTRY_ID}"]`).click();
    await expect(page.getByTestId("orchestrator-draft-bar")).toContainText("E2E example entry");
    await expect(page.getByTestId("orchestrator-merged-preview")).toContainText(SEEDED_POSITIVE);

    await test.info().attach("term-examples", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});