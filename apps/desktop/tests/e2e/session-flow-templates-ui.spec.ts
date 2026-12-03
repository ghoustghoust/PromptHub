import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
 * The three shipped flow templates opened in a real window. Each fixture Skill
 * is installed through the workbench's own dialog path in an isolated profile, so
 * the surfaces under test are the same ones a user gets: the template's steps,
 * the unit-only settings of two sibling units, and the owner binding a non-legacy
 * flow needs before a step may run. No model call is made; versions are written
 * from typed text and settings through the normal controls.
 */
const NOVEL_DIR = path.resolve(__dirname, "../fixtures/flow-novel-to-script");
const IMAGE_DIR = path.resolve(__dirname, "../fixtures/flow-image-prompt");
const FILM_DIR = path.resolve(__dirname, "../fixtures/flow-two-units");
const CHAT_MODEL_ID = "chat";

const SKILL_BUTTON = { name: "Skill", exact: true } as const;

interface Workbench {
  app: ElectronApplication;
  page: Page;
  root: string;
  profile: string;
}

/** Launches an empty profile with one cloud text model routed to chat. */
async function launchWorkbench(): Promise<Workbench> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-flow-templates-"));
  const profile = path.join(root, "profile");
  const launched = await launchPromptHub(null, { userDataDir: profile });
  await setAppSettings(launched.page, {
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
  return { app: launched.app, page: launched.page, root, profile };
}

async function openSessionView(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Session", exact: true }).click();
  await expect(page.getByTestId("session-mode-chat")).toBeVisible({
    timeout: 60_000,
  });
}

/** Points the native folder dialog at one directory for the next import. */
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

/** The stored flow of the unsaved conversation, which is what a fixture uses. */
function readFlow(page: Page): Promise<PromptFlow | null> {
  return page.evaluate(async () => {
    const reply = await window.api.promptSession.getFlow(null);
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  });
}

/** Installs one Skill package through the workbench's own import path. */
async function installSkill(
  app: ElectronApplication,
  page: Page,
  directory: string,
  packName: string,
): Promise<void> {
  await stubOpenDialog(app, directory);
  await page.getByTestId("session-install-skill").click();
  await expect
    .poll(async () => (await readSkills(page)).some((skill) => skill.name === packName), {
      timeout: 120_000,
      intervals: [1_000],
    })
    .toBe(true);
  // The import selects the new Skill and starts a fresh conversation.
  await expect(page.getByRole("button", SKILL_BUTTON)).toContainText(packName, {
    timeout: 60_000,
  });
}

/** Opens Flow mode, which creates the flow from the Skill template on first use. */
async function openFlowMode(page: Page): Promise<void> {
  await expect(page.getByTestId("session-mode-flow")).toBeVisible({
    timeout: 60_000,
  });
  await page.getByTestId("session-mode-flow").click();
  await expect(page.getByTestId("session-flow-workspace")).toBeVisible({
    timeout: 60_000,
  });
}

function railSteps(page: Page) {
  return page.locator(
    '[data-testid="session-flow-step-rail"] button[data-testid^="session-flow-step-"]',
  );
}

/** Saves one text step through the card, so later steps become runnable. */
async function saveTextStep(
  page: Page,
  stepId: string,
  text: string,
): Promise<void> {
  await page.getByTestId(`session-flow-step-${stepId}`).click();
  await expect(page.getByTestId("session-flow-step-card")).toBeVisible();
  await page.getByTestId("session-flow-step-draft").fill(text);
  await page.getByTestId("session-flow-step-save").click();
  await expect(page.getByTestId(`session-flow-step-${stepId}`)).toHaveAttribute(
    "data-status",
    "done",
    { timeout: 30_000 },
  );
}

/** Waits for one unit's stored settings, so a read cannot race the write. */
async function expectUnitSettings(
  page: Page,
  stepId: string,
  expected: Record<string, unknown>,
): Promise<void> {
  await expect
    .poll(async () => {
      const flow = await readFlow(page);
      return flow?.settings?.[stepId];
    })
    .toMatchObject(expected);
}

test("novel-to-script installs and renders its four text steps", async () => {
  test.setTimeout(240_000);
  const workbench = await launchWorkbench();
  const { app, page, profile, root } = workbench;
  try {
    await openSessionView(page);
    await installSkill(app, page, NOVEL_DIR, "novel-to-script");
    await openFlowMode(page);

    await expect(railSteps(page)).toHaveCount(4, { timeout: 60_000 });
    const expected: [string, string][] = [
      ["chapter", "Chapter"],
      ["beats", "Beats"],
      ["scenes", "Scenes"],
      ["dialogue", "Dialogue"],
    ];
    for (const [stepId, title] of expected) {
      const step = page.getByTestId(`session-flow-step-${stepId}`);
      await expect(step).toBeVisible();
      await expect(step).toContainText(title);
    }

    // A fresh template names its owning Skill, so the owner is already recorded.
    const flow = await readFlow(page);
    expect(flow?.template.id).toBe("novel-to-script");
    expect(flow?.template.steps.map((step) => step.id)).toEqual(
      expected.map(([stepId]) => stepId),
    );
    expect(flow?.ownerSkillId).toBeTruthy();
  } finally {
    await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("image-prompt installs and renders its three text steps", async () => {
  test.setTimeout(240_000);
  const workbench = await launchWorkbench();
  const { app, page, profile, root } = workbench;
  try {
    await openSessionView(page);
    await installSkill(app, page, IMAGE_DIR, "image-prompt");
    await openFlowMode(page);

    await expect(railSteps(page)).toHaveCount(3, { timeout: 60_000 });
    const expected: [string, string][] = [
      ["concept", "Concept"],
      ["prompt", "Prompt"],
      ["variants", "Variants"],
    ];
    for (const [stepId, title] of expected) {
      const step = page.getByTestId(`session-flow-step-${stepId}`);
      await expect(step).toBeVisible();
      await expect(step).toContainText(title);
    }

    const flow = await readFlow(page);
    expect(flow?.template.id).toBe("image-prompt");
    expect(flow?.template.steps.map((step) => step.id)).toEqual(
      expected.map(([stepId]) => stepId),
    );
  } finally {
    await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("film-two-units keeps each unit's settings and versions separate", async () => {
  test.setTimeout(300_000);
  const workbench = await launchWorkbench();
  const { app, page, profile, root } = workbench;
  try {
    await openSessionView(page);
    await installSkill(app, page, FILM_DIR, "film-two-units");
    await openFlowMode(page);

    await expect(railSteps(page)).toHaveCount(4, { timeout: 60_000 });
    for (const stepId of ["outline", "storyboard", "unit-a", "unit-b"]) {
      await expect(page.getByTestId(`session-flow-step-${stepId}`)).toBeVisible();
    }

    // Both units depend on the storyboard, so it must be complete first.
    await saveTextStep(page, "outline", "Outline: a rooftop chase at dusk.");
    await saveTextStep(
      page,
      "storyboard",
      "Storyboard: three shots, wide to close.",
    );

    // Unit A: a short clip planned from a first frame.
    await page.getByTestId("session-flow-step-unit-a").click();
    await expect(page.getByTestId("session-flow-step-card")).toBeVisible();
    await page.getByTestId("session-unit-duration").fill("6");
    await page.getByTestId("session-unit-shot-count").fill("4");
    await page.getByTestId("session-unit-material-mode-first-frame").click();
    await page.getByTestId("session-unit-dialogue-required").click();
    await page.getByTestId("session-unit-aspect-ratio").selectOption("9:16");
    await page.getByTestId("session-unit-resolution").fill("1080x1920");
    await expectUnitSettings(page, "unit-a", {
      durationSeconds: 6,
      shotCount: 4,
      materials: { mode: "first-frame" },
      dialogue: "required",
      aspectRatio: "9:16",
      resolution: "1080x1920",
    });

    // Unit B: a longer clip planned from references; it must not reuse A's own.
    await page.getByTestId("session-flow-step-unit-b").click();
    await expect(page.getByTestId("session-flow-step-card")).toBeVisible();
    await page.getByTestId("session-unit-duration").fill("10");
    await page.getByTestId("session-unit-shot-count").fill("2");
    await page.getByTestId("session-unit-material-mode-references").click();
    await expectUnitSettings(page, "unit-b", {
      durationSeconds: 10,
      shotCount: 2,
      materials: { mode: "references" },
    });

    // Returning to unit A restores its own settings, not B's.
    await page.getByTestId("session-flow-step-unit-a").click();
    await expect(page.getByTestId("session-unit-duration")).toHaveValue("6");
    await expect(page.getByTestId("session-unit-shot-count")).toHaveValue("4");
    await expect(
      page.getByTestId("session-unit-material-mode-first-frame"),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByTestId("session-unit-dialogue-required"),
    ).toHaveAttribute("aria-selected", "true");

    // Saving a version in unit A leaves unit B's history empty.
    await page.getByTestId("session-flow-step-draft").fill(
      "Unit A: the runner clears the gap.",
    );
    await page.getByTestId("session-flow-step-save").click();
    await expect(page.getByTestId("session-flow-step-unit-a")).toHaveAttribute(
      "data-status",
      "done",
      { timeout: 30_000 },
    );
    await expect
      .poll(async () => (await readFlow(page))?.versions?.["unit-a"]?.length ?? 0)
      .toBe(1);

    const saved = await readFlow(page);
    expect(saved?.versions?.["unit-a"]?.[0]?.text).toBe(
      "Unit A: the runner clears the gap.",
    );
    // The version kept the material branch it was planned with.
    expect(saved?.versions?.["unit-a"]?.[0]?.materials?.mode).toBe("first-frame");
    expect(saved?.versions?.["unit-a"]?.[0]?.dialogue).toBe("required");
    expect(saved?.versions?.["unit-a"]?.[0]?.aspectRatio).toBe("9:16");
    expect(saved?.versions?.["unit-a"]?.[0]?.resolution).toBe("1080x1920");
    expect(saved?.versions?.["unit-b"] ?? []).toHaveLength(0);

    // The unit B card still reports an empty history.
    await page.getByTestId("session-flow-step-unit-b").click();
    const unitBHistory = page.getByTestId("session-flow-step-history");
    await expect(unitBHistory.locator("span")).toHaveText("0");
    await unitBHistory.click();
    await expect(
      page.getByTestId("session-flow-step-history-list").locator("p"),
    ).toHaveText("No saved versions for this stage yet.");
  } finally {
    await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("an unowned Skill flow asks for its owner before a step can run", async () => {
  test.setTimeout(240_000);
  const workbench = await launchWorkbench();
  const { app, page, profile, root } = workbench;
  try {
    await openSessionView(page);
    await installSkill(app, page, NOVEL_DIR, "novel-to-script");
    const skills = await readSkills(page);
    const skill = skills.find((entry) => entry.name === "novel-to-script");
    if (!skill) throw new Error("the fixture Skill is not installed");

    // Seed the same template without an owner: an older draft, or a flow moved
    // before its Skill was known, is exactly what the bind prompt exists for.
    const templateId = await page.evaluate(async (packId) => {
      const templateReply = await window.api.promptSession.flowTemplate(packId);
      if (templateReply.ok !== true) throw new Error(templateReply.error.message);
      const template = templateReply.data;
      if (!template) throw new Error("the fixture Skill declares no flow");
      const versions = Object.fromEntries(
        template.steps.map((step) => [step.id, []]),
      );
      const saveReply = await window.api.promptSession.saveFlow(
        { schemaVersion: 2, template, versions },
        null,
      );
      if (saveReply.ok !== true) throw new Error(saveReply.error.message);
      return saveReply.data.template.id;
    }, skill.id);
    expect(templateId).toBe("novel-to-script");

    // Leaving and returning re-reads the conversation, so the seeded flow loads.
    await page.getByRole("button", { name: "Skills", exact: true }).click();
    await page.getByRole("button", { name: "Prompts", exact: true }).click();
    await openFlowMode(page);

    await expect(page.getByTestId("session-flow-bind-owner")).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByTestId("session-flow-step-run")).toBeDisabled();
    expect((await readFlow(page))?.ownerSkillId).toBeUndefined();

    await page.getByTestId("session-flow-bind-owner-action").click();

    // The binding is stored on the flow and the run gate opens.
    await expect
      .poll(async () => (await readFlow(page))?.ownerSkillId)
      .toBe(skill.id);
    await expect(page.getByTestId("session-flow-bind-owner")).toHaveCount(0, {
      timeout: 30_000,
    });
    await expect(page.getByTestId("session-flow-step-run")).toBeEnabled();
  } finally {
    await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
