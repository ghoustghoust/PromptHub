import fs from "node:fs";
import path from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type {
  LocalLlamaEngineConfig,
  PromptFlow,
  PromptSessionSummary,
} from "@prompthub/shared/types";
import {
  captureAppPage,
  closePromptHub,
  launchPromptHub,
  setAppSettings,
} from "./helpers/electron";
import {
  LOCAL_MODEL_ID,
  createIsolatedProfile,
  installSkill,
  openStoredSession,
  profileSource,
  railStatus,
  readFlow,
  readHistory,
  runStep,
  sendPreparingChat,
  startEngine,
  stopEngine,
} from "./helpers/session-flow-live";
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
const STAMP = new Date().toISOString().replace(/[:.]/g, "-");
const OUTPUT_DIR = path.join(REPO_ROOT, "outputs", `session-dual-mode-${STAMP}`);
const STEP_TIMEOUT_MS = 20 * 60 * 1000;

/** Synthetic brief: a scene and its constraints, no user material. */
const BRIEF =
  "场景：清晨的旧码头，薄雾未散，一艘空货轮正在靠岸。约束：30 秒；4 个镜头；不出现人物正脸；不出现字幕与品牌；只写可见动作与环境声。请列出这一段的制作要点。";

const SOURCE_CONFIG = profileSource(
  REPO_ROOT,
  "profile-ninfer/config/local-llama.json",
);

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
    // Test-only cast: the live profile wrote this file, so the spec trusts its
    // shape instead of re-validating a config it does not own.
    const source = JSON.parse(
      fs.readFileSync(SOURCE_CONFIG, "utf8"),
    ) as LocalLlamaEngineConfig;
    const { root, profile } = createIsolatedProfile(
      "prompthub-flow-live-",
      SOURCE_CONFIG,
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

      await installSkill(app, page, SKILL_DIR, SKILL_PACK_NAME);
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
        // Teardown must not replace the failure being reported, so its own
        // errors are dropped; the temp profile is removed either way.
        if (livePage) await stopEngine(livePage).catch(() => undefined);
        await closePromptHub(app, profile).catch(() => undefined);
      }
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
