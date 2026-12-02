import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import {
  captureAppPage,
  closePromptHub,
  launchPromptHub,
  setAppLanguage,
} from "./helpers/electron";

/**
 * First-run contract for the bundled director-style catalog: a fresh profile
 * seeds 200 `builtin-ref-*` cards with managed thumbnails, and a restart neither
 * duplicates rows nor loses the images. The test never reads the developer's
 * real profile database.
 */

const EXPECTED_CARDS = 200;
const INSTALL_KEY = "references:director-style";
const OUTPUT_DIR = path.resolve(
  __dirname,
  "../../../../outputs/builtin-reference-seed-20261201",
);
const SEED_ENV = { PROMPTHUB_E2E_BUILTIN_SEED: "1" };

interface ReferenceRow {
  id: string;
  sourcePath: string;
  thumbnailPath: string | null;
}

interface InstallRecord {
  key: string;
  version: string;
}

interface ProfileSnapshot {
  rows: ReferenceRow[];
  install: InstallRecord | null;
  thumbnailFiles: string[];
}

function profileDatabasePath(profile: string): string {
  return path.join(profile, "data", "prompthub.db");
}

/** Reads the profile database while the app is closed; no other writer exists. */
function readProfileSnapshot(profile: string): ProfileSnapshot {
  const databasePath = profileDatabasePath(profile);
  if (!fs.existsSync(databasePath)) {
    throw new Error(`Fresh profile did not create ${databasePath}`);
  }
  const db = new DatabaseSync(databasePath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const rows = db
      .prepare(
        "SELECT id, source_path, thumbnail_path FROM prompt_reference_items ORDER BY id",
      )
      .all()
      .map((row) => ({
        id: String(row.id),
        sourcePath: String(row.source_path),
        thumbnailPath:
          row.thumbnail_path === null ? null : String(row.thumbnail_path),
      }));
    const install = db
      .prepare(
        "SELECT key, version FROM builtin_content_installs WHERE key = ?",
      )
      .get(INSTALL_KEY);
    return {
      rows,
      install: install
        ? { key: String(install.key), version: String(install.version) }
        : null,
      thumbnailFiles: listThumbnailFiles(profile),
    };
  } finally {
    db.close();
  }
}

function listThumbnailFiles(profile: string): string[] {
  const directory = path.join(
    profile,
    "data",
    "assets",
    "images",
    "references",
  );
  if (!fs.existsSync(directory)) return [];
  return fs
    .readdirSync(directory)
    .filter((name) => path.extname(name).toLowerCase() === ".jpg")
    .sort();
}

function assertSeededProfile(profile: string): ProfileSnapshot {
  const snapshot = readProfileSnapshot(profile);
  expect(snapshot.rows).toHaveLength(EXPECTED_CARDS);
  expect(snapshot.install?.key).toBe(INSTALL_KEY);
  expect(snapshot.install?.version ?? "").toMatch(/^sha256:[0-9a-f]{64}$/);
  expect(snapshot.thumbnailFiles).toHaveLength(EXPECTED_CARDS);

  // The install row is keyed by primary key, so it cannot reveal duplicate
  // seeding. Primary and catalog identities must each stay unique instead.
  expect(new Set(snapshot.rows.map((row) => row.id)).size).toBe(EXPECTED_CARDS);
  expect(new Set(snapshot.rows.map((row) => row.sourcePath)).size).toBe(
    EXPECTED_CARDS,
  );
  expect(new Set(snapshot.rows.map((row) => row.thumbnailPath)).size).toBe(
    EXPECTED_CARDS,
  );

  const imagesRoot = path.join(profile, "data", "assets", "images");
  for (const row of snapshot.rows) {
    const match = /^builtin-ref-([A-Za-z0-9][A-Za-z0-9_-]*)$/.exec(row.id);
    if (!match) throw new Error(`unexpected card id ${row.id}`);
    const directorId = match[1] ?? "";
    expect(row.sourcePath, `unexpected source ${row.sourcePath}`).toBe(
      `builtin:director-style/${directorId}`,
    );
    expect(row.thumbnailPath, `thumbnail not tied to ${directorId}`).toBe(
      `references/${directorId}.jpg`,
    );
    const thumbnail = path.join(imagesRoot, row.thumbnailPath ?? "");
    expect(fs.existsSync(thumbnail), `missing thumbnail ${thumbnail}`).toBe(
      true,
    );
  }
  return snapshot;
}

async function listReferenceIds(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const reply = await window.api.promptReference.list();
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data.map((item) => item.id);
  });
}

/**
 * The e2e window launches hidden, and a hidden Chromium window returns its last
 * painted frame to capturePage, so the evidence would show the view from before
 * the materials modal opened. Show the window for the capture, paint two frames,
 * then restore the hidden state.
 */
async function captureEvidence(
  app: ElectronApplication,
  page: Page,
  outputPath: string,
): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) return;
    window.webContents.setBackgroundThrottling(false);
    window.showInactive();
  });
  await page.evaluate(async () => {
    const pending = document
      .getAnimations()
      .filter(
        (animation) =>
          animation.effect?.getComputedTiming().endTime !== Infinity,
      )
      .map((animation) => animation.finished.catch(() => undefined));
    await Promise.all(pending);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
  try {
    await captureAppPage(app, page, outputPath);
  } finally {
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.hide();
    });
  }
}

/**
 * A restored profile may open on the Session view already, which hides the
 * Session nav button, so the click is only issued when the button exists.
 */
async function openReferences(page: Page): Promise<void> {
  const sessionNav = page.getByRole("button", { name: "Session", exact: true });
  if ((await sessionNav.count()) > 0) await sessionNav.click();
  await page.getByTestId("session-open-materials").click();
  await page.getByTestId("session-material-tab-references").click();
  await expect(page.getByTestId("orchestrator-reference-picker")).toBeVisible();
}

async function expectLoadedLibrary(page: Page): Promise<void> {
  await expect(page.getByTestId("reference-total-count")).toContainText(
    String(EXPECTED_CARDS),
    { timeout: 60_000 },
  );
  await expect(page.locator('[data-testid^="reference-card-"]')).toHaveCount(40, {
    timeout: 60_000,
  });
  await expect(
    page.locator('[data-testid^="reference-card-"] img'),
  ).toHaveCount(40);
  await expect
    .poll(
      async () =>
        page
          .locator('[data-testid^="reference-card-"] img')
          .evaluateAll(
            (images) =>
              images.filter(
                (image) =>
                  image instanceof HTMLImageElement && image.naturalWidth > 0,
              ).length,
          ),
      { timeout: 60_000 },
    )
    .toBe(40);
}

/**
 * Waits for the startup seed through the same IPC the picker uses, then opens
 * the materials modal on the running window. No reload is involved: the modal
 * must refresh the library itself, as it does on a real first launch.
 */
async function openSeededLibrary(page: Page): Promise<void> {
  await expect
    .poll(async () => (await listReferenceIds(page)).length, {
      timeout: 60_000,
    })
    .toBe(EXPECTED_CARDS);
  await openReferences(page);
  await expectLoadedLibrary(page);
}

test("a fresh profile seeds 200 built-in cards and keeps them across restart", async () => {
  test.setTimeout(300_000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-builtin-ref-"));
  const profile = path.join(root, "profile");
  let app: ElectronApplication | null = null;
  try {
    const first = await launchPromptHub(null, {
      userDataDir: profile,
      env: SEED_ENV,
    });
    app = first.app;
    await setAppLanguage(first.page, "en");
    await openSeededLibrary(first.page);

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    await captureEvidence(
      app,
      first.page,
      path.join(OUTPUT_DIR, "builtin-reference-seed-first-run.png"),
    );

    await closePromptHub(app, profile, { preserveUserDataDir: true });
    app = null;
    const firstRun = assertSeededProfile(profile);

    const restarted = await launchPromptHub(null, {
      userDataDir: profile,
      env: SEED_ENV,
    });
    app = restarted.app;
    await setAppLanguage(restarted.page, "en");
    await openSeededLibrary(restarted.page);
    await captureEvidence(
      app,
      restarted.page,
      path.join(OUTPUT_DIR, "builtin-reference-seed-restart.png"),
    );
    await closePromptHub(app, profile, { preserveUserDataDir: true });
    app = null;

    const secondRun = assertSeededProfile(profile);
    expect(secondRun.rows).toEqual(firstRun.rows);
    expect(secondRun.thumbnailFiles).toEqual(firstRun.thumbnailFiles);
    fs.writeFileSync(
      path.join(OUTPUT_DIR, "builtin-reference-seed-database.json"),
      `${JSON.stringify(
        {
          cards: secondRun.rows.length,
          builtinIds: secondRun.rows.filter((row) =>
            row.id.startsWith("builtin-ref-"),
          ).length,
          installVersion: secondRun.install?.version ?? null,
          thumbnails: secondRun.thumbnailFiles.length,
          firstId: secondRun.rows[0]?.id ?? null,
          lastId: secondRun.rows.at(-1)?.id ?? null,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
