import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import {
  captureAppPage,
  closePromptHub,
  launchPromptHub,
  setAppLanguage,
} from "./helpers/electron";

const SOURCE_DB = path.join(process.env.APPDATA ?? "", "PromptHub", "data", "prompthub.db");
const SOURCE_IMAGES = path.join(
  process.env.APPDATA ?? "",
  "PromptHub",
  "data",
  "assets",
  "images",
  "references",
);
const OUTPUT_DIR = path.resolve(__dirname, "../../../../outputs/reference-library-200-20261201");

function copyTree(from: string, to: string): void {
  if (!fs.existsSync(from)) return;
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
}

function seedIsolatedProfile(profile: string): void {
  fs.mkdirSync(path.join(profile, "data", "assets", "images"), { recursive: true });
  fs.copyFileSync(SOURCE_DB, path.join(profile, "data", "prompthub.db"));
  copyTree(SOURCE_IMAGES, path.join(profile, "data", "assets", "images", "references"));
}

async function settlePaint(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

async function openReferences(page: Page): Promise<void> {
  // A restarted profile may already restore the Session view.
  const sessionNav = page.getByRole("button", { name: "Session", exact: true });
  if ((await sessionNav.count()) > 0) await sessionNav.click();
  await page.getByTestId("session-open-materials").click();
  await page.getByTestId("session-material-tab-references").click();
  await expect(page.getByTestId("orchestrator-reference-picker")).toBeVisible();
}

async function expectLoadedLibrary(page: Page): Promise<void> {
  await expect(page.getByTestId("reference-total-count")).toContainText("200", {
    timeout: 60_000,
  });
  await expect(page.locator('[data-testid^="reference-card-"]')).toHaveCount(40, {
    timeout: 60_000,
  });
  await expect(page.locator('[data-testid^="reference-card-"] img')).toHaveCount(40);
  await expect
    .poll(
      async () =>
        page
          .locator('[data-testid^="reference-card-"] img')
          .evaluateAll((images) =>
            images.filter((image) => (image as HTMLImageElement).naturalWidth > 0).length,
          ),
      { timeout: 60_000 },
    )
    .toBe(40);
}

test("reference library keeps 200 director cards across restart and data migration", async () => {
  test.setTimeout(300_000);
  test.skip(
    process.env.PROMPTHUB_REFERENCE_UI !== "1",
    "set PROMPTHUB_REFERENCE_UI=1 to run the reference library UI check",
  );
  test.skip(!fs.existsSync(SOURCE_DB), "real profile is not available");
  test.skip(!fs.existsSync(SOURCE_IMAGES), "real reference thumbnails are not available");

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-reference-ui-"));
  const profile = path.join(root, "profile");
  let app: ElectronApplication | null = null;
  try {
    const initialized = await launchPromptHub(null, { userDataDir: profile });
    await setAppLanguage(initialized.page, "en");
    await initialized.app.close();

    seedIsolatedProfile(profile);

    const launched = await launchPromptHub(null, { userDataDir: profile });
    app = launched.app;
    const page = launched.page;
    await setAppLanguage(page, "en");
    await openReferences(page);
    await expectLoadedLibrary(page);

    await page.locator('[data-testid^="reference-preview-"]').first().click();
    await expect(page.getByTestId("reference-preview-name")).not.toBeEmpty();
    await page.locator('[data-testid^="reference-toggle-"]').first().click();
    await expect(page.getByTestId("reference-selected-count")).toContainText("1 / 3");
    await expect(page.getByTestId("reference-selected-chips")).toBeVisible();

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    await settlePaint(page);
    await captureAppPage(app, page, path.join(OUTPUT_DIR, "reference-library-200.png"));

    await closePromptHub(app, profile, { preserveUserDataDir: true });
    app = null;

    const restarted = await launchPromptHub(null, { userDataDir: profile });
    app = restarted.app;
    await setAppLanguage(restarted.page, "en");
    await openReferences(restarted.page);
    await expectLoadedLibrary(restarted.page);
    await closePromptHub(app, profile, { preserveUserDataDir: true });
    app = null;

    const migrated = path.join(root, "profile-migrated");
    fs.mkdirSync(migrated, { recursive: true });
    copyTree(path.join(profile, "data"), path.join(migrated, "data"));
    // Moving user data re-signs the storage identity markers for the new root.
    const identity = createHash("sha256").update(path.resolve(migrated)).digest("hex");
    for (const name of [".layout-state.json", ".authority-state.json"]) {
      const file = path.join(migrated, "data", name);
      const state = JSON.parse(fs.readFileSync(file, "utf8")) as { rootIdentity: string };
      state.rootIdentity = identity;
      fs.writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    }
    const afterMigration = await launchPromptHub(null, { userDataDir: migrated });
    app = afterMigration.app;
    await setAppLanguage(afterMigration.page, "en");
    await openReferences(afterMigration.page);
    await expectLoadedLibrary(afterMigration.page);
  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});