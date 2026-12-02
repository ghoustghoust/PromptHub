import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type {
  LocalLlamaEngineConfig,
  LocalLlamaEngineStatus,
  PromptFlow,
  PromptSessionSkill,
  PromptSessionSummary,
} from "@prompthub/shared/types";
import {
  captureAppPage,
  closePromptHub,
  launchPromptHub,
  setAppSettings,
} from "./helpers/electron";
import { buildFlowUpstream } from "../../src/renderer/components/prompt/session-flow-step-run";

/**
 * One real N-step flow against the local NInfer engine.
 *
 * The spec installs the demo Skill that declares a three-step `flow.json`
 * (brief → optional moodboard → prompts, where prompts depends on both), opens
 * a session through the chat surface so the flow gets a saved owner, runs the
 * brief, skips the optional moodboard, runs the prompts step, then closes and
 * reopens the app to prove the versions, the skip and the step states restore.
 * The final step must stay blocked while its optional dependency is open and
 * must be written against the brief once that dependency is skipped. Only
 * states, version numbers, text lengths and timings are recorded; no prompt or
 * reply text enters the report.
 *
 * Set PROMPTHUB_SESSION_FLOW_LIVE=1 to run it. Without the local engine profile
 * the spec skips instead of failing.
 */
const REPO_ROOT = path.resolve(__dirname, "../../../..");
const SKILL_DIR = path.resolve(__dirname, "../fixtures/session-flow-skill");
/** Pack name comes from the SKILL.md frontmatter; skill names stay slug-shaped. */
const SKILL_PACK_NAME = "session-flow-demo";
const LOCAL_MODEL_ID = "model_local_llama_cpp";
const STAMP = new Date().toISOString().replace(/[:.]/g, "-");
const OUTPUT_DIR = path.join(REPO_ROOT, "outputs", `session-dual-mode-${STAMP}`);
const STEP_TIMEOUT_MS = 20 * 60 * 1000;

/** Synthetic brief: a scene and its constraints, no user material. */
const BRIEF =
  "场景：清晨的旧码头，薄雾未散，一艘空货轮正在靠岸。约束：30 秒；4 个镜头；不出现人物正脸；不出现字幕与品牌；只写可见动作与环境声。请列出这一段的制作要点。";

/**
 * The live profile may sit in the checkout or in the enclosing repository when
 * this spec runs from a worktree, so both layouts are probed before skipping.
 */
function profileSource(relativePath: string): string {
  const candidates = [
    path.join(REPO_ROOT, ".userdata", relativePath),
    path.join(path.resolve(REPO_ROOT, "../.."), ".userdata", relativePath),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0];
}

const SOURCE_CONFIG = profileSource("profile-ninfer/config/local-llama.json");

interface StepRecord {
  version: number;
  basedOn: string[];
  chars: number;
  /** Context the step was given: title plus text of every live dependency. */
  upstreamChars?: number;
  elapsedMs: number;
}

interface LiveReport {
  stamp: string;
  startedAt: string;
  finishedAt?: string;
  status: "running" | "completed" | "failed";
  engine: {
    endpoint: string;
    model: string;
    kvPoolTokens: number | null;
    startMs: number;
  } | null;
  skill: { name: string; imported: boolean };
  sessionId: string | null;
  chat: { replyChars: number; elapsedMs: number } | null;
  stepCount: number;
  steps: Record<string, StepRecord>;
  skipped: string[];
  statusesAfterRun: Record<string, string>;
  restore: {
    statuses: Record<string, string>;
    versionNumbers: Record<string, number>;
    skipped: string[];
    versionsMatch: boolean;
  } | null;
  totalElapsedMs: number | null;
  failure?: string;
}

function writeReport(report: LiveReport): void {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUTPUT_DIR, "report.json"),
    JSON.stringify(report, null, 2),
    "utf8",
  );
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

async function readSkills(page: Page): Promise<PromptSessionSkill[]> {
  return page.evaluate(async () => {
    const reply = await window.api.promptSession.listSkills();
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  });
}

async function readHistory(page: Page): Promise<PromptSessionSummary[]> {
  return page.evaluate(async () => {
    const reply = await window.api.promptSession.listHistory();
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  });
}

async function readFlow(page: Page, sessionId: string): Promise<PromptFlow | null> {
  return page.evaluate(async (id) => {
    const reply = await window.api.promptSession.getFlow(id);
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  }, sessionId);
}

/** Rail status of one step, as the workspace shows it. */
async function railStatus(page: Page, stepId: string): Promise<string> {
  const status = await page
    .getByTestId(`session-flow-step-${stepId}`)
    .getAttribute("data-status")
    .catch(() => null);
  return status ?? "unknown";
}

/** Opens the stored conversation from the history drawer. */
async function openStoredSession(page: Page, sessionId: string): Promise<void> {
  // The app restores the last module, so Session may already be on screen and
  // its rail entry is not rendered.
  if (!(await page.getByTestId("session-mode-chat").isVisible().catch(() => false))) {
    await page.getByRole("button", { name: "Session", exact: true }).click();
    await expect(page.getByTestId("session-mode-chat")).toBeVisible({
      timeout: 60_000,
    });
  }
  await page.getByTestId("session-history-open").click();
  await expect(page.getByTestId("session-history")).toBeVisible({ timeout: 60_000 });
  const row = page
    .getByTestId(`session-rename-${sessionId}`)
    .locator("xpath=ancestor::li");
  await expect(row).toBeVisible({ timeout: 60_000 });
  await row.getByRole("button").first().click();
  await expect(page.getByTestId("session-history")).toBeHidden({ timeout: 60_000 });
}

/** The visible step error, empty when the card reports none. */
async function stepError(page: Page): Promise<string> {
  const locator = page.getByTestId("session-flow-step-error");
  if ((await locator.count()) === 0) return "";
  return (await locator.innerText().catch(() => "")).trim();
}

/** Waits for the stored flow to hold `count` versions of one step. */
async function waitForVersions(
  page: Page,
  sessionId: string,
  stepId: string,
  count: number,
  timeoutMs: number,
): Promise<PromptFlow> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const error = await stepError(page);
    if (error) throw new Error(`the ${stepId} step reported: ${error}`);
    const flow = await readFlow(page, sessionId);
    if ((flow?.versions[stepId]?.length ?? 0) >= count) return flow;
    if (Date.now() > deadline) {
      throw new Error(
        `the ${stepId} step did not store version ${count}; status ${await railStatus(page, stepId)}`,
      );
    }
    await page.waitForTimeout(1_000);
  }
}

/**
 * Starts the engine through its IPC. The header button is re-rendered by the
 * three-second status poll and detaches while the click is being retried, so the
 * shared start call is what the spec drives. The stored model settings already
 * name the endpoint the engine reports.
 */
async function startEngine(
  page: Page,
): Promise<{ status: LocalLlamaEngineStatus; startMs: number }> {
  const startedAt = Date.now();
  const status = await page.evaluate(async () => window.api.localLlama.start());
  if (status.phase !== "running") {
    throw new Error(
      `local engine did not reach running: ${status.phase} ${status.message}`,
    );
  }
  expect(status.models.length).toBeGreaterThan(0);
  return { status, startMs: Date.now() - startedAt };
}

/**
 * Stops the engine through the renderer bridge. The stop call lives on
 * `window.api`, so it runs in the page, not in the main process.
 */
async function stopEngine(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await window.api.localLlama.stop().catch(() => undefined);
  });
}

/** One chat turn that gives the flow a saved session owner. */
async function sendPreparingChat(page: Page): Promise<{ chars: number; ms: number }> {
  const beforeIds = new Set((await readHistory(page)).map((entry) => entry.id));
  await page.getByTestId("session-composer").fill(
    "Reply with one short line: the stage is ready.",
  );
  const send = page.getByTestId("session-send");
  await expect(send).toBeEnabled({ timeout: 60_000 });
  const startedAt = Date.now();
  await send.click();
  const assistant = page.getByTestId("session-message-assistant").last();
  const errorLine = page.getByTestId("session-error");
  await expect(assistant.or(errorLine)).toBeVisible({ timeout: 600_000 });
  await expect(page.getByTestId("session-thinking")).toHaveCount(0, {
    timeout: 600_000,
  });
  await expect(page.getByTestId("session-stop")).toHaveCount(0, {
    timeout: 600_000,
  });
  const errorText = (await errorLine.innerText().catch(() => "")).trim();
  if (errorText) throw new Error(`the preparing chat failed: ${errorText.slice(0, 200)}`);
  const chars = await assistant.evaluate((node) => {
    const text = node.querySelector('[data-testid="session-message-text"]');
    return ((text ?? node).textContent ?? "").trim().length;
  });
  await expect
    .poll(
      async () => (await readHistory(page)).filter((entry) => !beforeIds.has(entry.id)).length,
      { timeout: 60_000, intervals: [500] },
    )
    .toBeGreaterThan(0);
  return { chars, ms: Date.now() - startedAt };
}

/** Runs the step the editor shows and waits for its stored version. */
async function runStep(
  page: Page,
  sessionId: string,
  stepId: string,
  timeoutMs: number,
): Promise<{ flow: PromptFlow; elapsedMs: number }> {
  await page.getByTestId(`session-flow-step-${stepId}`).click();
  await expect(page.getByTestId("session-flow-step-card")).toBeVisible();
  const blockers = page.getByTestId("session-flow-step-blockers");
  await expect(blockers).toHaveCount(0);
  const run = page.getByTestId("session-flow-step-run");
  await expect(run).toBeEnabled({ timeout: 60_000 });
  const startedAt = Date.now();
  await run.click();
  // A fast reply may finish before "Stop" is sampled; the stored version below
  // is what proves the run finished.
  await expect
    .poll(
      async () =>
        (await run.innerText().catch(() => "")).includes("Stop") ||
        (await railStatus(page, stepId)) === "done",
      { timeout: 60_000, intervals: [500] },
    )
    .toBe(true);
  const flow = await waitForVersions(page, sessionId, stepId, 1, timeoutMs);
  return { flow, elapsedMs: Date.now() - startedAt };
}

test.describe("live N-step flow", () => {
  test.skip(
    process.env.PROMPTHUB_SESSION_FLOW_LIVE !== "1",
    "set PROMPTHUB_SESSION_FLOW_LIVE=1 to run the live N-step flow",
  );
  test.skip(
    !fs.existsSync(SOURCE_CONFIG),
    "local NInfer config is not available",
  );

  test("a three-step flow runs, skips its optional step and restores", async () => {
    test.setTimeout(90 * 60 * 1000);
    const source = JSON.parse(
      fs.readFileSync(SOURCE_CONFIG, "utf8"),
    ) as LocalLlamaEngineConfig;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-flow-live-"));
    const profile = path.join(root, "profile");
    fs.mkdirSync(path.join(profile, "config"), { recursive: true });
    fs.writeFileSync(
      path.join(profile, "config", "local-llama.json"),
      JSON.stringify(source, null, 2),
      "utf8",
    );

    const report: LiveReport = {
      stamp: STAMP,
      startedAt: new Date().toISOString(),
      status: "running",
      engine: null,
      skill: { name: SKILL_PACK_NAME, imported: false },
      sessionId: null,
      chat: null,
      stepCount: 0,
      steps: {},
      skipped: [],
      statusesAfterRun: {},
      restore: null,
      totalElapsedMs: null,
    };
    writeReport(report);

    let app: ElectronApplication | null = null;
    // The window of whichever launch is current, so the engine can be stopped
    // through the renderer bridge in the cleanup path.
    let livePage: Page | null = null;
    const startedAt = Date.now();
    try {
      const launched = await launchPromptHub(null, { userDataDir: profile });
      app = launched.app;
      const page = launched.page;
      livePage = page;
      await setAppSettings(page, {
        language: "en",
        autoCheckUpdate: false,
        modelRouteDefaults: { mainText: LOCAL_MODEL_ID },
        aiModels: [
          {
            id: LOCAL_MODEL_ID,
            type: "chat",
            provider: "llama",
            apiProtocol: "openai",
            apiKey: "",
            apiUrl: `http://127.0.0.1:${source.port}/v1`,
            model: source.inferModelId ?? "j27b",
            isDefault: true,
            capabilities: { chat: true, vision: false, imageGeneration: false },
          },
        ],
      });
      await page.getByRole("button", { name: "Session", exact: true }).click();
      await expect(page.getByTestId("session-local-engine-start")).toBeVisible({
        timeout: 120_000,
      });

      const started = await startEngine(page);
      report.engine = {
        endpoint: started.status.endpoint,
        model: started.status.models[0] ?? "",
        kvPoolTokens: started.status.kvPoolTokens ?? null,
        startMs: started.startMs,
      };
      writeReport(report);

      await stubOpenDialog(app, SKILL_DIR);
      await page.getByTestId("session-install-skill").click();
      await expect
        .poll(
          async () =>
            (await readSkills(page)).some((skill) => skill.name === SKILL_PACK_NAME),
          { timeout: 120_000, intervals: [1_000] },
        )
        .toBe(true);
      await expect(page.getByRole("button", { name: "Skill", exact: true })).toContainText(
        SKILL_PACK_NAME,
        { timeout: 60_000 },
      );
      report.skill.imported = true;
      await expect(page.getByTestId("session-mode-flow")).toBeVisible({
        timeout: 60_000,
      });

      // The chat turn owns the session, so the flow is stored under its id and
      // can be found again after a restart.
      const chatTurn = await sendPreparingChat(page);
      expect(chatTurn.chars).toBeGreaterThan(0);
      report.chat = {
        replyChars: chatTurn.chars,
        elapsedMs: chatTurn.ms,
      };
      const history = await readHistory(page);
      const sessionId = history[0]?.id;
      if (!sessionId) throw new Error("the session was not stored");
      report.sessionId = sessionId;
      writeReport(report);

      await page.getByTestId("session-mode-flow").click();
      await expect(page.getByTestId("session-flow-workspace")).toBeVisible({
        timeout: 60_000,
      });
      const railSteps = page.locator(
        '[data-testid="session-flow-step-rail"] button[data-testid^="session-flow-step-"]',
      );
      await expect(railSteps).toHaveCount(3, { timeout: 60_000 });
      report.stepCount = 3;

      await page.getByTestId("session-flow-step-brief").click();
      await page.getByTestId("session-flow-step-draft").fill(BRIEF);
      const brief = await runStep(page, sessionId, "brief", STEP_TIMEOUT_MS);
      const briefVersion = brief.flow.versions.brief[0];
      if (!briefVersion) throw new Error("the brief version was not stored");
      // A live reply, not an empty or stubbed run.
      expect(briefVersion.text.length).toBeGreaterThan(20);
      report.steps.brief = {
        version: briefVersion.version,
        basedOn: Object.keys(briefVersion.basedOn ?? {}).sort(),
        chars: briefVersion.text.length,
        elapsedMs: brief.elapsedMs,
      };
      writeReport(report);

      // The final step depends on both earlier steps, so the optional one holds
      // it back until it is either written or skipped.
      await page.getByTestId("session-flow-step-prompts").click();
      await expect(page.getByTestId("session-flow-step-card")).toBeVisible();
      await expect(page.getByTestId("session-flow-step-blockers")).toBeVisible();
      await expect(page.getByTestId("session-flow-step-run")).toBeDisabled();

      // The optional step leaves the run by being skipped; it stores no text.
      await page.getByTestId("session-flow-step-moodboard").click();
      await expect(page.getByTestId("session-flow-step-skip")).toBeVisible();
      await page.getByTestId("session-flow-step-skip").click();
      await expect(page.getByTestId("session-flow-step-moodboard")).toHaveAttribute(
        "data-status",
        "skipped",
      );
      const afterSkip = await readFlow(page, sessionId);
      expect(afterSkip?.skipped).toEqual(["moodboard"]);
      expect(afterSkip?.versions.moodboard ?? []).toEqual([]);
      report.skipped = afterSkip?.skipped ?? [];

      // Skipping the one open dependency is what makes the last step runnable.
      const prompts = await runStep(page, sessionId, "prompts", STEP_TIMEOUT_MS);
      const promptsVersion = prompts.flow.versions.prompts[0];
      if (!promptsVersion) throw new Error("the prompts version was not stored");
      expect(promptsVersion.text.length).toBeGreaterThan(20);
      // The skipped dependency contributes nothing; the brief still counts, so
      // the final step is written against the brief even without a moodboard.
      expect(promptsVersion.basedOn).toEqual({ brief: briefVersion.version });
      const promptsStep = prompts.flow.template.steps.find(
        (step) => step.id === "prompts",
      );
      if (!promptsStep) throw new Error("the prompts step is missing");
      const upstreamChars = buildFlowUpstream(prompts.flow, promptsStep).length;
      expect(upstreamChars).toBeGreaterThan(20);
      report.steps.prompts = {
        version: promptsVersion.version,
        basedOn: Object.keys(promptsVersion.basedOn ?? {}).sort(),
        chars: promptsVersion.text.length,
        upstreamChars,
        elapsedMs: prompts.elapsedMs,
      };
      writeReport(report);

      for (const stepId of ["brief", "moodboard", "prompts"]) {
        report.statusesAfterRun[stepId] = await railStatus(page, stepId);
      }
      expect(report.statusesAfterRun).toEqual({
        brief: "done",
        moodboard: "skipped",
        prompts: "done",
      });
      report.totalElapsedMs = Date.now() - startedAt;
      writeReport(report);
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
      await captureAppPage(app, page, path.join(OUTPUT_DIR, "flow-completed.png"));

      // Close and reopen: the stored flow must come back with the same states.
      await stopEngine(page);
      await closePromptHub(app, profile, { preserveUserDataDir: true });
      app = null;

      const reopened = await launchPromptHub(null, { userDataDir: profile });
      app = reopened.app;
      const page2 = reopened.page;
      livePage = page2;
      await openStoredSession(page2, sessionId);
      await expect(page2.getByTestId("session-mode-flow")).toBeVisible({
        timeout: 120_000,
      });
      await page2.getByTestId("session-mode-flow").click();
      await expect(page2.getByTestId("session-flow-workspace")).toBeVisible({
        timeout: 120_000,
      });
      const restoreStatuses: Record<string, string> = {};
      for (const stepId of ["brief", "moodboard", "prompts"]) {
        restoreStatuses[stepId] = await railStatus(page2, stepId);
      }
      const restored = await readFlow(page2, sessionId);
      const versionNumbers: Record<string, number> = {};
      let versionsMatch = true;
      for (const stepId of ["brief", "prompts"]) {
        const expected = report.steps[stepId];
        const stored = restored?.versions[stepId]?.[0];
        versionNumbers[stepId] = stored?.version ?? 0;
        if (
          !expected ||
          !stored ||
          stored.version !== expected.version ||
          stored.text.length !== expected.chars
        ) {
          versionsMatch = false;
        }
      }
      report.restore = {
        statuses: restoreStatuses,
        versionNumbers,
        skipped: restored?.skipped ?? [],
        versionsMatch,
      };
      writeReport(report);
      expect(restoreStatuses).toEqual({
        brief: "done",
        moodboard: "skipped",
        prompts: "done",
      });
      expect(report.restore.skipped).toEqual(["moodboard"]);
      expect(versionsMatch).toBe(true);
      // A freshly launched window paints on demand, so the captured frame can lag
      // the checks above. The mode is asserted again and a pointer move plus a
      // short settle make the screenshot show the restored flow, not the chat
      // frame painted when the session opened.
      await expect(page2.getByTestId("session-mode-flow")).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await page2.mouse.move(400, 300);
      await page2.waitForTimeout(500);
      await captureAppPage(app, page2, path.join(OUTPUT_DIR, "flow-restored.png"));

      report.status = "completed";
      report.finishedAt = new Date().toISOString();
      writeReport(report);
    } catch (cause) {
      report.status = "failed";
      report.failure = cause instanceof Error ? cause.message : String(cause);
      report.finishedAt = new Date().toISOString();
      writeReport(report);
      throw cause;
    } finally {
      const logPath = path.join(profile, "logs", "local-llama-engine.log");
      if (fs.existsSync(logPath)) {
        fs.mkdirSync(OUTPUT_DIR, { recursive: true });
        fs.copyFileSync(logPath, path.join(OUTPUT_DIR, "engine.log"));
      }
      if (app) {
        if (livePage) await stopEngine(livePage).catch(() => undefined);
        await closePromptHub(app, profile).catch(() => undefined);
      }
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
