import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  expect,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import type {
  LocalLlamaEngineStatus,
  PromptFlow,
  PromptSessionSkill,
  PromptSessionSummary,
} from "@prompthub/shared/types";

/**
 * Shared driving code for the live-NInfer flow specs. Both specs install a Skill
 * fixture in a throwaway profile, run steps through the real workspace controls
 * and reopen the app, so the same production paths are exercised here instead of
 * being copied per scenario. Anything a spec asserts about its own flow shape or
 * timings stays in that spec.
 */
export const LOCAL_MODEL_ID = "model_local_llama_cpp";

/**
 * The live profile may sit in the checkout or in the enclosing repository when a
 * spec runs from a worktree, so both layouts are probed before skipping.
 */
export function profileSource(repoRoot: string, relativePath: string): string {
  const candidates = [
    path.join(repoRoot, ".userdata", relativePath),
    path.join(path.resolve(repoRoot, "../.."), ".userdata", relativePath),
  ];
  return (
    candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0]
  );
}

/** A throwaway profile whose engine config is a copy of the live one. */
export function createIsolatedProfile(
  prefix: string,
  sourceConfigPath: string,
): { root: string; profile: string } {
  // Test-only cast: the helper copies the live config verbatim and never reads
  // its fields, so only the JSON object shape matters here.
  const source = JSON.parse(
    fs.readFileSync(sourceConfigPath, "utf8"),
  ) as Record<string, unknown>;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const profile = path.join(root, "profile");
  fs.mkdirSync(path.join(profile, "config"), { recursive: true });
  fs.writeFileSync(
    path.join(profile, "config", "local-llama.json"),
    JSON.stringify(source, null, 2),
    "utf8",
  );
  return { root, profile };
}

/** Points the native folder dialog at one directory for the next import. */
export async function stubOpenDialog(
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

export function readSkills(page: Page): Promise<PromptSessionSkill[]> {
  return page.evaluate(async () => {
    const reply = await window.api.promptSession.listSkills();
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  });
}

export function readHistory(page: Page): Promise<PromptSessionSummary[]> {
  return page.evaluate(async () => {
    const reply = await window.api.promptSession.listHistory();
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  });
}

export function readFlow(
  page: Page,
  sessionId: string | null,
): Promise<PromptFlow | null> {
  return page.evaluate(async (id) => {
    const reply = await window.api.promptSession.getFlow(id);
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  }, sessionId);
}

/** Rail status of one step, as the workspace shows it. */
export async function railStatus(page: Page, stepId: string): Promise<string> {
  const status = await page
    .getByTestId(`session-flow-step-${stepId}`)
    .getAttribute("data-status")
    .catch(() => null);
  return status ?? "unknown";
}

/** Opens the stored conversation from the history drawer. */
export async function openStoredSession(
  page: Page,
  sessionId: string,
): Promise<void> {
  // The app restores the last module, so Session may already be on screen and
  // its rail entry is not rendered.
  if (
    !(await page
      .getByTestId("session-mode-chat")
      .isVisible()
      .catch(() => false))
  ) {
    await page.getByRole("button", { name: "Session", exact: true }).click();
    await expect(page.getByTestId("session-mode-chat")).toBeVisible({
      timeout: 60_000,
    });
  }
  await page.getByTestId("session-history-open").click();
  await expect(page.getByTestId("session-history")).toBeVisible({
    timeout: 60_000,
  });
  const row = page
    .getByTestId(`session-rename-${sessionId}`)
    .locator("xpath=ancestor::li");
  await expect(row).toBeVisible({ timeout: 60_000 });
  await row.getByRole("button").first().click();
  await expect(page.getByTestId("session-history")).toBeHidden({
    timeout: 60_000,
  });
}

/** The visible step error, empty when the card reports none. */
export async function stepError(page: Page): Promise<string> {
  const locator = page.getByTestId("session-flow-step-error");
  if ((await locator.count()) === 0) return "";
  return (await locator.innerText().catch(() => "")).trim();
}

/** Waits for the stored flow to hold `count` versions of one step. */
export async function waitForVersions(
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
export async function startEngine(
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
export async function stopEngine(page: Page): Promise<void> {
  await page.evaluate(async () => {
    // Teardown is best effort: a window that is already closing rejects this
    // bridge call, and the caller only needs the engine to be gone.
    await window.api.localLlama.stop().catch(() => undefined);
  });
}

/** One chat turn that gives the flow a saved session owner. */
export async function sendPreparingChat(
  page: Page,
): Promise<{ chars: number; ms: number }> {
  const beforeIds = new Set((await readHistory(page)).map((entry) => entry.id));
  await page
    .getByTestId("session-composer")
    .fill("Reply with one short line: the stage is ready.");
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
  if (errorText)
    throw new Error(`the preparing chat failed: ${errorText.slice(0, 200)}`);
  const chars = await assistant.evaluate((node) => {
    const text = node.querySelector('[data-testid="session-message-text"]');
    return ((text ?? node).textContent ?? "").trim().length;
  });
  await expect
    .poll(
      async () =>
        (await readHistory(page)).filter((entry) => !beforeIds.has(entry.id))
          .length,
      { timeout: 60_000, intervals: [500] },
    )
    .toBeGreaterThan(0);
  return { chars, ms: Date.now() - startedAt };
}

/** Installs one Skill package through the workbench's own import path. */
export async function installSkill(
  app: ElectronApplication,
  page: Page,
  directory: string,
  packName: string,
): Promise<void> {
  await stubOpenDialog(app, directory);
  await page.getByTestId("session-install-skill").click();
  await expect
    .poll(
      async () =>
        (await readSkills(page)).some((skill) => skill.name === packName),
      { timeout: 120_000, intervals: [1_000] },
    )
    .toBe(true);
  // The import selects the new Skill.
  await expect(
    page.getByRole("button", { name: "Skill", exact: true }),
  ).toContainText(packName, { timeout: 60_000 });
}

/** Runs the step the editor shows and waits for its stored version. */
export async function runStep(
  page: Page,
  sessionId: string,
  stepId: string,
  timeoutMs: number,
): Promise<{ flow: PromptFlow; elapsedMs: number }> {
  await page.getByTestId(`session-flow-step-${stepId}`).click();
  await expect(page.getByTestId("session-flow-step-card")).toBeVisible();
  await expect(page.getByTestId("session-flow-step-blockers")).toHaveCount(0);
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

/** Saves typed text as one step version, without a model call. */
export async function saveTypedStep(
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
