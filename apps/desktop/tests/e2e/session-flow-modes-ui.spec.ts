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
  PromptSessionSkill,
  PromptSessionSummary,
} from "@prompthub/shared/types";
import { closePromptHub, launchPromptHub, setAppSettings } from "./helpers/electron";

/**
 * Dual-mode Session against a real window: a Skill that declares `flow.json`
 * offers the chat and the N-step flow, a Skill without one offers chat only, and
 * the chat survives moving between the two. The flow steps come from the Skill
 * template, never from the retired fixed four-stage list.
 */
const FLOW_SKILL_DIR = path.resolve(__dirname, "../fixtures/session-flow-skill");
/** Pack name comes from the SKILL.md frontmatter; skill names stay slug-shaped. */
const FLOW_PACK_NAME = "session-flow-demo";
const PLAIN_PACK_NAME = "session-flow-plain";
const CHAT_MODEL_ID = "chat";
/** Narrow target the two modes must fit without whole-page horizontal overflow. */
const NARROW_WIDTH = 900;

const SKILL_BUTTON = { name: "Skill", exact: true } as const;

interface Workbench {
  app: ElectronApplication;
  page: Page;
  root: string;
  profile: string;
}

/** Launches an empty profile with one cloud text model routed to chat. */
async function launchWorkbench(): Promise<Workbench> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-session-modes-"));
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

function readHistory(page: Page): Promise<PromptSessionSummary[]> {
  return page.evaluate(async () => {
    const reply = await window.api.promptSession.listHistory();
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

/** Leaves the Session surface and returns, so its history and flows reload. */
async function reopenSessionView(page: Page): Promise<void> {
  // The rail switches the whole module; the prompt view keeps its Session mode,
  // so coming back mounts a fresh workbench that reads the stored history.
  await page.getByRole("button", { name: "Skills", exact: true }).click();
  await page.getByRole("button", { name: "Prompts", exact: true }).click();
  await expect(page.getByTestId("session-mode-chat")).toBeVisible({
    timeout: 60_000,
  });
}

/** A temp Skill package without `flow.json`: it declares no production flow. */
function writePlainSkill(root: string): string {
  const directory = path.join(root, "skills", PLAIN_PACK_NAME);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, "SKILL.md"),
    [
      "---",
      `name: ${PLAIN_PACK_NAME}`,
      "description: Session Skill without a declared flow",
      "version: 1.0.0",
      "---",
      "",
      "# Plain Skill",
      "",
      "Answer in plain text.",
      "",
    ].join("\n"),
    "utf8",
  );
  return directory;
}

test("a Skill that declares flow.json offers both modes and its own steps", async () => {
  test.setTimeout(240_000);
  const workbench = await launchWorkbench();
  const { app, page, profile, root } = workbench;
  try {
    await openSessionView(page);
    await installSkill(app, page, FLOW_SKILL_DIR, FLOW_PACK_NAME);

    // The Skill's flow.json makes the second surface reachable; chat stays first.
    await expect(page.getByTestId("session-mode-flow")).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByTestId("session-composer")).toBeVisible();

    await page.getByTestId("session-mode-flow").click();
    await expect(page.getByTestId("session-flow-workspace")).toBeVisible({
      timeout: 60_000,
    });

    // The steps are the Skill's three, not the retired four-stage list.
    const railSteps = page.locator(
      '[data-testid="session-flow-step-rail"] button[data-testid^="session-flow-step-"]',
    );
    await expect(railSteps).toHaveCount(3, { timeout: 60_000 });
    for (const stepId of ["brief", "moodboard", "prompts"]) {
      await expect(page.getByTestId(`session-flow-step-${stepId}`)).toBeVisible();
    }

    // Flow mode locks the Skill switch: the flow belongs to this Skill.
    await expect(page.getByRole("button", SKILL_BUTTON)).toBeDisabled();

    // The optional step can be left out; the final step still waits for the
    // required brief it depends on.
    await page.getByTestId("session-flow-step-moodboard").click();
    await expect(page.getByTestId("session-flow-step-skip")).toBeVisible();
    await page.getByTestId("session-flow-step-skip").click();
    await expect(page.getByTestId("session-flow-step-moodboard")).toHaveAttribute(
      "data-status",
      "skipped",
    );
    await expect(page.getByTestId("session-flow-step-skipped")).toBeVisible();

    await page.getByTestId("session-flow-step-prompts").click();
    await expect(page.getByTestId("session-flow-step-blockers")).toBeVisible();
    await expect(page.getByTestId("session-flow-step-blockers")).toContainText(
      "Brief",
    );
    await expect(page.getByTestId("session-flow-step-run")).toBeDisabled();

    // Saving the brief under the v2 rules opens the final step.
    await page.getByTestId("session-flow-step-brief").click();
    await page.getByTestId("session-flow-step-draft").fill("A short brief.");
    await page.getByTestId("session-flow-step-save").click();
    await expect(page.getByTestId("session-flow-step-brief")).toHaveAttribute(
      "data-status",
      "done",
    );

    await page.getByTestId("session-flow-step-prompts").click();
    await expect(page.getByTestId("session-flow-step-blockers")).toHaveCount(0);
    await expect(page.getByTestId("session-flow-step-run")).toBeEnabled();
  } finally {
    await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a Skill without flow.json offers chat only", async () => {
  test.setTimeout(180_000);
  const workbench = await launchWorkbench();
  const { app, page, profile, root } = workbench;
  try {
    await openSessionView(page);
    await installSkill(app, page, writePlainSkill(root), PLAIN_PACK_NAME);

    // The selected Skill declares no flow, so the second surface stays hidden.
    await expect(page.getByTestId("session-mode-chat")).toBeVisible();
    await expect(page.getByTestId("session-mode-flow")).toHaveCount(0);
    await expect(page.getByTestId("session-flow-workspace")).toHaveCount(0);
    await expect(page.getByTestId("session-composer")).toBeVisible();
    await expect(page.getByRole("button", SKILL_BUTTON)).toBeEnabled();
  } finally {
    await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("chat survives a mode round-trip and both modes fit a 900px window", async () => {
  test.setTimeout(240_000);
  const workbench = await launchWorkbench();
  const { app, page, profile, root } = workbench;
  try {
    await openSessionView(page);
    await installSkill(app, page, FLOW_SKILL_DIR, FLOW_PACK_NAME);

    // One stored conversation, written through the same session store the
    // workbench saves to; no model call is needed to prove the chat is kept.
    const sessionId = await page.evaluate(async (packName) => {
      const skills = await window.api.promptSession.listSkills();
      if (skills.ok !== true) throw new Error(skills.error.message);
      const skill = skills.data.find((entry) => entry.name === packName);
      if (!skill) throw new Error("the fixture Skill is not installed");
      const reply = await window.api.promptSession.saveHistory({
        title: "Mode round trip",
        skillPackId: skill.id,
        llmModelId: "chat",
        messages: [
          { id: "m1", role: "user", content: "Keep this line across modes." },
          { id: "m2", role: "assistant", content: "Kept." },
        ],
        materials: { terms: [], referenceIds: [] },
      });
      if (reply.ok !== true) throw new Error(reply.error.message);
      return reply.data.id;
    }, FLOW_PACK_NAME);
    expect((await readHistory(page)).some((entry) => entry.id === sessionId)).toBe(true);

    // Reloading the surface opens the stored conversation from history.
    await reopenSessionView(page);
    const keptMessage = page.getByTestId("session-message-user").first();
    await expect(keptMessage).toContainText("Keep this line across modes.", {
      timeout: 60_000,
    });
    await expect(page.getByTestId("session-mode-flow")).toBeVisible({
      timeout: 60_000,
    });

    // Chat -> flow -> chat keeps the conversation on screen.
    await page.getByTestId("session-mode-flow").click();
    await expect(page.getByTestId("session-flow-workspace")).toBeVisible({
      timeout: 60_000,
    });
    await page.getByTestId("session-mode-chat").click();
    await expect(page.getByTestId("session-message-user").first()).toContainText(
      "Keep this line across modes.",
    );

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

    const pageOverflow = () =>
      page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
    const chatOverflow = await pageOverflow();
    expect(chatOverflow.scrollWidth).toBeLessThanOrEqual(chatOverflow.clientWidth + 1);

    await page.getByTestId("session-mode-flow").click();
    await expect(page.getByTestId("session-flow-workspace")).toBeVisible({
      timeout: 60_000,
    });
    const flowOverflow = await pageOverflow();
    expect(flowOverflow.scrollWidth).toBeLessThanOrEqual(flowOverflow.clientWidth + 1);
  } finally {
    await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
