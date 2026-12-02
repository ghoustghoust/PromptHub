import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sqlite3Wasm from "node-sqlite3-wasm";
import {
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import type {
  PromptFlow,
  PromptSessionSkill,
} from "@prompthub/shared/types";
import { closePromptHub, launchPromptHub, setAppSettings } from "./helpers/electron";

/**
 * A stored v1 four-stage flow opened in the dual-mode UI. The row is seeded as
 * raw v1 JSON after the app has created the database, so the read boundary —
 * not the save API — is what migrates it. The migrated steps, versions, scene
 * settings and `basedOn` chain must all be visible, the flow must accept a new
 * version, and writing it back must store v2.
 */
const FLOW_SKILL_DIR = path.resolve(__dirname, "../fixtures/session-flow-skill");
const FLOW_PACK_NAME = "session-flow-demo";
const CHAT_MODEL_ID = "chat";
const SESSION_TITLE = "Legacy four-stage session";

const OUTLINE_TEXT = "Legacy outline: a rain-soaked platform at dawn.";
const SCRIPT_TEXT = "Legacy script beat one: the last bus pulls away.";
const STORYBOARD_TEXT = "Legacy storyboard shot one: wide, fixed camera.";
const UNIT_TEXT = "Legacy unit: wide shot, 8 seconds, no dialogue.";
const REVISED_OUTLINE = "Revised legacy outline: the platform at first light.";

/** A v1 flow: no schemaVersion, four version chains and scene settings. */
function legacyFlowRow(): Record<string, unknown> {
  const at = "2026-12-01T00:00:00.000Z";
  return {
    versions: {
      outline: [{ version: 1, text: OUTLINE_TEXT, createdAt: at }],
      script: [
        { version: 1, text: SCRIPT_TEXT, createdAt: at, basedOn: { outline: 1 } },
      ],
      storyboard: [
        {
          version: 1,
          text: STORYBOARD_TEXT,
          createdAt: at,
          basedOn: { script: 1 },
        },
      ],
      unit: [
        {
          version: 1,
          text: UNIT_TEXT,
          createdAt: at,
          basedOn: { storyboard: 1 },
          materials: { mode: "text", slots: [] },
          run: {
            modelId: "legacy-model",
            durationSeconds: 8,
            contextTokens: 32768,
            elapsedMs: 1200,
            generatedAt: at,
          },
        },
      ],
    },
    settings: { shotCount: 6, durationSeconds: 8 },
  };
}

interface LegacyWorkbench {
  app: ElectronApplication;
  page: Page;
  root: string;
  profile: string;
  sessionId: string;
}

async function stubOpenDialog(
  app: ElectronApplication,
  directory: string,
): Promise<void> {
  await app.evaluate(({ dialog }, selected) => {
    Reflect.set(dialog, "showOpenDialog", async () => ({
      canceled: false,
      filePaths: [selected],
    }));
  }, directory);
}

function readSkills(page: Page): Promise<PromptSessionSkill[]> {
  return page.evaluate(async () => {
    const reply = await window.api.promptSession.listSkills();
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  });
}

function readFlow(page: Page, sessionId: string): Promise<PromptFlow | null> {
  return page.evaluate(async (id) => {
    const reply = await window.api.promptSession.getFlow(id);
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  }, sessionId);
}

/**
 * First launch: install the demo Skill through the workbench, store one
 * conversation for it, then close so the v1 flow row can be seeded.
 */
async function installSkillAndSession(): Promise<LegacyWorkbench> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-flow-legacy-"));
  const profile = path.join(root, "profile");
  const launched = await launchPromptHub(null, { userDataDir: profile });
  const { app, page } = launched;
  await setAppSettings(page, {
    language: "en",
    autoCheckUpdate: false,
    modelRouteDefaults: { mainText: CHAT_MODEL_ID },
    aiModels: [
      {
        id: CHAT_MODEL_ID,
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
  await stubOpenDialog(app, FLOW_SKILL_DIR);
  await page.getByTestId("session-install-skill").click();
  await expect
    .poll(
      async () => (await readSkills(page)).some((skill) => skill.name === FLOW_PACK_NAME),
      { timeout: 120_000, intervals: [1_000] },
    )
    .toBe(true);

  const sessionId = await page.evaluate(async (packName) => {
    const skills = await window.api.promptSession.listSkills();
    if (skills.ok !== true) throw new Error(skills.error.message);
    const skill = skills.data.find((entry) => entry.name === packName);
    if (!skill) throw new Error("the fixture Skill is not installed");
    const reply = await window.api.promptSession.saveHistory({
      title: "Legacy four-stage session",
      skillPackId: skill.id,
      llmModelId: "chat",
      messages: [
        { id: "m1", role: "user", content: "Open the stored four-stage flow." },
        { id: "m2", role: "assistant", content: "The flow is stored." },
      ],
      materials: { terms: [], referenceIds: [] },
    });
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data.id;
  }, FLOW_PACK_NAME);

  await closePromptHub(app, profile, { preserveUserDataDir: true });
  return { app, page, root, profile, sessionId };
}

/** Seeds the raw v1 row; the save API would migrate it before storing. */
function seedLegacyFlow(profile: string, sessionId: string): void {
  const database = new sqlite3Wasm.Database(
    path.join(profile, "data", "prompthub.db"),
  );
  try {
    const existing = database.all(
      "SELECT id FROM prompt_sessions WHERE id = ?",
      [sessionId],
    );
    expect(existing.length).toBe(1);
    database.run(
      "INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES (?, ?, ?)",
      [sessionId, JSON.stringify(legacyFlowRow()), Date.now()],
    );
  } finally {
    database.close();
  }
}

/** Raw stored JSON of the flow row, read after the app has written it. */
function storedFlowJson(profile: string, sessionId: string): unknown {
  const database = new sqlite3Wasm.Database(
    path.join(profile, "data", "prompthub.db"),
  );
  try {
    const row = database.get(
      "SELECT flow_json FROM prompt_script_flow WHERE id = ?",
      [sessionId],
    );
    if (row === null) throw new Error("the flow row is missing");
    const raw = row["flow_json"];
    if (typeof raw !== "string") throw new Error("the flow row has no JSON");
    const parsed: unknown = JSON.parse(raw);
    return parsed;
  } finally {
    database.close();
  }
}

/** Opens the Session surface and waits for the stored conversation to load. */
async function openLegacySession(page: Page, sessionId: string): Promise<void> {
  // The app restores the last module, so Session may already be on screen and
  // its rail entry is not rendered.
  if (!(await page.getByTestId("session-mode-chat").isVisible().catch(() => false))) {
    await page.getByRole("button", { name: "Session", exact: true }).click();
    await expect(page.getByTestId("session-mode-chat")).toBeVisible({
      timeout: 60_000,
    });
  }
  // The history lists the seeded session; opening it makes the flow id current.
  await page.getByTestId("session-history-open").click();
  await expect(page.getByTestId("session-history")).toBeVisible({ timeout: 60_000 });
  const row = page
    .getByTestId(`session-rename-${sessionId}`)
    .locator("xpath=ancestor::li");
  await expect(row).toBeVisible({ timeout: 60_000 });
  await row.getByRole("button").first().click();
  await expect(page.getByTestId("session-history")).toBeHidden({ timeout: 60_000 });
  await expect(page.getByTestId("session-mode-flow")).toBeVisible({
    timeout: 60_000,
  });
}

async function openFlowStep(page: Page, stepId: string): Promise<void> {
  await page.getByTestId(`session-flow-step-${stepId}`).click();
  await expect(page.getByTestId("session-flow-step-card")).toBeVisible();
}

async function expectVersionVisible(
  page: Page,
  version: number,
): Promise<void> {
  await page.getByTestId("session-flow-step-history").click();
  await expect(
    page.getByTestId(`session-flow-step-version-${version}`),
  ).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("session-flow-step-history-list")).toBeHidden({
    timeout: 30_000,
  });
}

test("a stored v1 four-stage flow opens, migrates and keeps its versions", async () => {
  test.setTimeout(300_000);
  const seeded = await installSkillAndSession();
  seedLegacyFlow(seeded.profile, seeded.sessionId);

  const relaunched = await launchPromptHub(null, {
    userDataDir: seeded.profile,
  });
  const { app, page } = relaunched;
  let closed = false;
  try {
    await openLegacySession(page, seeded.sessionId);
    await page.getByTestId("session-mode-flow").click();
    await expect(page.getByTestId("session-flow-workspace")).toBeVisible({
      timeout: 60_000,
    });

    // The stored legacy template wins over the Skill's three-step flow.json.
    const railSteps = page.locator(
      '[data-testid="session-flow-step-rail"] button[data-testid^="session-flow-step-"]',
    );
    await expect(railSteps).toHaveCount(4, { timeout: 60_000 });
    for (const stepId of ["outline", "script", "storyboard", "unit"]) {
      const step = page.getByTestId(`session-flow-step-${stepId}`);
      await expect(step).toBeVisible();
      // A migrated step stores its id as its title, so the label comes from the
      // four legacy stage names in the user's locale.
      await expect(step).toContainText(
        stepId.charAt(0).toUpperCase() + stepId.slice(1),
      );
      await expect(step).toHaveAttribute("data-status", "done");
    }

    // Every stage kept its first version, and the scene settings moved onto the
    // steps that own them.
    const migrated = await readFlow(page, seeded.sessionId);
    expect(migrated?.schemaVersion).toBe(2);
    expect(migrated?.template.id).toBe("legacy-four-stage");
    expect(migrated?.versions.outline[0]?.text).toBe(OUTLINE_TEXT);
    expect(migrated?.versions.script[0]?.basedOn).toEqual({ outline: 1 });
    expect(migrated?.versions.unit[0]?.run?.modelId).toBe("legacy-model");
    expect(migrated?.settings?.storyboard?.shotCount).toBe(6);
    expect(migrated?.settings?.unit?.durationSeconds).toBe(8);

    await openFlowStep(page, "outline");
    await expectVersionVisible(page, 1);

    // The flow operates: a new outline version writes through the v2 rules, and
    // the downstream script is reported as written against the older upstream.
    await page.getByTestId("session-flow-step-draft").fill(REVISED_OUTLINE);
    await page.getByTestId("session-flow-step-save").click();
    await expectVersionVisible(page, 2);
    await expect(page.getByTestId("session-flow-step-script")).toHaveAttribute(
      "data-status",
      "stale",
    );

    const rewritten = await readFlow(page, seeded.sessionId);
    expect(rewritten?.versions.outline.map((version) => version.version)).toEqual([
      1, 2,
    ]);
    expect(rewritten?.versions.outline[1]?.text).toBe(REVISED_OUTLINE);

    // Leaving and returning reads the stored flow again rather than the copy in
    // memory: both versions and the stale mark survive the round trip.
    await page.getByRole("button", { name: "Skills", exact: true }).click();
    await page.getByRole("button", { name: "Prompts", exact: true }).click();
    await expect(page.getByTestId("session-message-user").first()).toBeVisible({
      timeout: 60_000,
    });
    await page.getByTestId("session-mode-flow").click();
    await expect(page.getByTestId("session-flow-workspace")).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByTestId("session-flow-step-script")).toHaveAttribute(
      "data-status",
      "stale",
    );
    await openFlowStep(page, "outline");
    await expectVersionVisible(page, 2);

    // The row is only readable once the app has closed; a written flow is v2.
    await closePromptHub(app, seeded.profile, { preserveUserDataDir: true });
    closed = true;
    const stored = storedFlowJson(seeded.profile, seeded.sessionId);
    if (
      stored === null ||
      typeof stored !== "object" ||
      !("schemaVersion" in stored)
    ) {
      throw new Error("the stored flow is not a flow document");
    }
    expect(stored.schemaVersion).toBe(2);
  } finally {
    if (!closed) {
      await closePromptHub(app, seeded.profile, {
        preserveUserDataDir: true,
      }).catch(() => undefined);
    }
    fs.rmSync(seeded.root, { recursive: true, force: true });
  }
});