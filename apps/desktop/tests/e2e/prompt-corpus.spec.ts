import { expect, test, type ElectronApplication } from "@playwright/test";
import fs from "fs";
import os from "os";
import path from "path";

import {
  closePromptHub,
  launchPromptHub,
  setAppSettings,
} from "./helpers/electron";

interface CorpusFixture {
  root: string;
  folder: string;
  expectedCount: number;
  firstTitle: string;
  firstPositive: string;
  uniquePositive: string;
}

function writeFixturePack(folder: string): CorpusFixture {
  const pack = {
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
        characterPrompts: [{ label: "char1", prompt: "girl, smile" }],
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
  };
  fs.writeFileSync(path.join(folder, "fixture-pack.json"), JSON.stringify(pack), "utf8");
  return {
    root: path.dirname(folder),
    folder,
    expectedCount: 2,
    firstTitle: "Alpha entry",
    firstPositive: "positive alpha, solo",
    uniquePositive: "needle two, duo",
  };
}

function liveFixture(): CorpusFixture | null {
  const folder = process.env.PROMPTHUB_CORPUS_FOLDER;
  if (!folder) return null;
  const count = Number(process.env.PROMPTHUB_CORPUS_COUNT ?? "0");
  return {
    root: path.dirname(folder),
    folder,
    expectedCount: Number.isFinite(count) && count > 0 ? count : 1,
    firstTitle: "",
    firstPositive: "",
    uniquePositive: "",
  };
}

test("imports corpus packs and inserts a positive prompt into the composer", async () => {
  test.setTimeout(180_000);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-corpus-e2e-"));
  const fixtureFolder = path.join(tempRoot, "packs");
  fs.mkdirSync(fixtureFolder, { recursive: true });
  const fixture = liveFixture() ?? writeFixturePack(fixtureFolder);
  const profile = path.join(tempRoot, "profile");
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

    await app.evaluate(({ dialog }, selectedPath) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [selectedPath],
      });
    }, fixture.folder);

    await page.getByRole("button", { name: "Session", exact: true }).click();
    await expect(page.getByTestId("session-composer")).toBeVisible();
    await page.getByTestId("session-open-materials").click();
    await page.getByTestId("session-material-tab-corpus").click();
    await expect(page.getByTestId("session-corpus-picker")).toBeVisible();
    await expect(page.getByTestId("corpus-empty")).toBeVisible();

    await page.getByTestId("session-corpus-import").click();
    await expect(page.getByTestId("session-corpus-total")).toContainText(
      `${fixture.expectedCount}`,
      { timeout: 60_000 },
    );
    if (fixture.firstTitle) {
      await expect(page.getByText(fixture.firstTitle, { exact: true })).toBeVisible();
    } else {
      await expect(page.locator('[data-testid^="corpus-card-"]').first()).toBeVisible();
    }

    if (fixture.uniquePositive) {
      await page.getByTestId("corpus-search").fill("needle");
      await expect(page.getByText("Beta entry", { exact: true })).toBeVisible();
      await expect(page.getByText("Alpha entry", { exact: true })).toHaveCount(0);
      await page.getByTestId("corpus-search").fill("");
    }

    if (fixture.firstPositive) {
      const alphaCard = page.locator('[data-testid="corpus-card-fixture-pack:alpha"]');
      await alphaCard.getByText(fixture.firstTitle, { exact: true }).click();
      await expect(alphaCard.getByText(fixture.firstPositive, { exact: true })).toBeVisible();
      await alphaCard
        .locator('[data-testid="corpus-insert-expanded-fixture-pack:alpha"]')
        .click();
      await expect(page.getByTestId("session-composer")).toHaveValue(
        new RegExp(fixture.firstPositive.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      );
    }

  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});