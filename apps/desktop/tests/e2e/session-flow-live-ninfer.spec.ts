import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type {
  LocalLlamaEngineConfig,
  LocalLlamaEngineStatus,
  PromptScriptFlow,
  PromptScriptStage,
  PromptSessionSkill,
  PromptSessionSummary,
} from "@prompthub/shared/types";
import {
  captureAppPage,
  closePromptHub,
  launchPromptHub,
  setAppLanguage,
} from "./helpers/electron";

/**
 * Task 11a: five real single-unit flow runs against the local NInfer engine.
 *
 * The spec imports a disposable synthetic skill, runs outline -> script ->
 * storyboard -> unit five times with different material branches, stops one
 * script run, records whether any stage reported truncation, then closes and
 * reopens the app to prove the session flows and their versions restore.
 *
 * Set PROMPTHUB_SESSION_FLOW_LIVE=1 to run it. PROMPTHUB_SESSION_FLOW_LIVE_RUNS
 * limits the run count for a smoke pass; the acceptance evidence uses all five.
 * Only the five-run pass asserts the full aggregate: all four material modes,
 * a named missing slot blocking its run, and a stopped run without a version.
 * A smoke pass asserts the invariants every run count can satisfy: one recorded
 * run per plan, all four stages at version 1, the basedOn chain, and restore.
 */
const REPO_ROOT = path.resolve(__dirname, "../../../..");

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
const SOURCE_DB = profileSource("profile/data/prompthub.db");
const STAMP = new Date().toISOString().replace(/[:.]/g, "-");
const OUTPUT_DIR = path.join(REPO_ROOT, "outputs", `session-flow-live-${STAMP}`);
const SKILL_NAME = "Session Flow Acceptance";
/** Pack name comes from the SKILL.md frontmatter; skill names stay slug-shaped. */
const SKILL_PACK_NAME = "session-flow-acceptance";
const LOCAL_MODEL_ID = "model_local_llama_cpp";
const CONTEXT_TOKENS = 32768;
const STAGE_ORDER: readonly PromptScriptStage[] = [
  "outline",
  "script",
  "storyboard",
  "unit",
];
const STAGE_TIMEOUT_MS = 45 * 60 * 1000;
const RUN_COUNT = Math.min(
  5,
  Math.max(1, Number.parseInt(process.env.PROMPTHUB_SESSION_FLOW_LIVE_RUNS ?? "5", 10) || 5),
);

type MaterialMode = "text" | "first-frame" | "first-last" | "references";

interface StageRecord {
  version: number;
  basedOn: Partial<Record<PromptScriptStage, number>> | null;
  chars: number;
  truncated: boolean;
  elapsedMs: number;
}

interface RunPlan {
  kind: string;
  chatMessage: string;
  input: string;
  materialMode: MaterialMode;
  fillSlots: boolean;
  durationSeconds: number;
  stopScript: boolean;
}

interface MaterialRecord {
  mode: MaterialMode;
  slotStatesAfterMode: string[];
  missingAtStart: string[];
  blockedRun: boolean;
  blockerText: string;
  filledSlots: string[];
  missingAfterFill: string[];
}

interface RunRecord {
  index: number;
  kind: string;
  inputChars: number;
  chatChars: number;
  sessionId: string;
  totalElapsedMs: number;
  chat: { replyChars: number; elapsedMs: number; error?: string };
  stages: Partial<Record<PromptScriptStage, StageRecord>>;
  material: MaterialRecord;
  stop?: { stage: PromptScriptStage; streamedChars: number; draftKeptChars: number; versionWritten: boolean };
  unitRun?: {
    modelId: string;
    durationSeconds: number | null;
    budgetTotal: number | null;
    contextTokens: number | null;
    elapsedMs: number | null;
    truncated: boolean;
  };
  restore?: {
    sessionId: string;
    stagesDone: boolean;
    versionsMatch: boolean;
    versionNumbers: Partial<Record<PromptScriptStage, number>>;
  };
  error?: string;
}

interface LiveReport {
  stamp: string;
  startedAt: string;
  finishedAt?: string;
  status: "running" | "completed" | "failed";
  engine: { endpoint: string; model: string; kvPoolTokens: number | null } | null;
  skill: { name: string; imported: boolean };
  runs: RunRecord[];
  aggregates: {
    runCount: number;
    materialModes: MaterialMode[];
    allFourStagesDone: boolean;
    basedOnChains: boolean;
    blockedSlotNamed: boolean;
    stoppedRun: boolean;
    truncationObserved: boolean;
    restoreVerified: boolean;
  };
  failure?: string;
}

/** Synthetic, non-sensitive briefs: no user corpus text reaches the model. */
const SHORT_RUNS: RunPlan[] = [
  {
    kind: "multi-constraint",
    input:
      "多约束场景：凌晨四点的旧城区公交总站，末班车刚走，站台上只剩一个拎保温桶的女人和一只被遗落的红色手套。要求：30 秒内完成，6 个镜头；雨刚停，地面积水但不出现大雨；不要出现车辆行驶画面；只写可见动作与环境声，不写心理活动。",
    chatMessage:
      "多约束场景：凌晨四点的旧城区公交总站，末班车刚走，站台上只剩一个拎保温桶的女人和一只被遗落的红色手套。要求：30 秒内完成，6 个镜头；雨刚停，地面积水但不出现大雨；不要出现车辆行驶画面；只写可见动作与环境声，不写心理活动。",
    materialMode: "text",
    fillSlots: false,
    durationSeconds: 8,
    stopScript: false,
  },
  {
    kind: "identity",
    input:
      "身份固定：主角是夜班灯塔看守人林渡，男，42 岁，左眉一道旧疤，穿深蓝色油布雨衣，右手戴灰色手套；全段不得改变他的年龄、疤痕位置、雨衣颜色与手套。场景：台风前夜的灯塔旋梯，电压不稳，顶灯每三秒闪一次。要求：30 秒，6 个镜头，首帧是林渡推门进入旋梯。",
    chatMessage:
      "身份固定：主角是夜班灯塔看守人林渡，男，42 岁，左眉一道旧疤，穿深蓝色油布雨衣，右手戴灰色手套；全段不得改变他的年龄、疤痕位置、雨衣颜色与手套。场景：台风前夜的灯塔旋梯，电压不稳，顶灯每三秒闪一次。要求：30 秒，6 个镜头，首帧是林渡推门进入旋梯。",
    materialMode: "first-frame",
    fillSlots: true,
    durationSeconds: 6,
    stopScript: false,
  },
  {
    kind: "negation",
    input:
      "否定清单：不得出现任何动物；不得使用闪回或梦境；不得出现字幕、片名与标识；不得出现红色元素；不得使用推镜与摇镜，只能固定机位加一次横移。场景：清晨的自助洗衣店，三台机器同时进入脱水，窗外一辆空载公交驶过。30 秒，6 个镜头，尾帧是洗衣机全部停转。",
    chatMessage:
      "否定清单：不得出现任何动物；不得使用闪回或梦境；不得出现字幕、片名与标识；不得出现红色元素；不得使用推镜与摇镜，只能固定机位加一次横移。场景：清晨的自助洗衣店，三台机器同时进入脱水，窗外一辆空载公交驶过。30 秒，6 个镜头，尾帧是洗衣机全部停转。",
    materialMode: "first-last",
    fillSlots: true,
    durationSeconds: 10,
    stopScript: false,
  },
  {
    kind: "material-dependency",
    input:
      "素材依赖：本单元需要参考三张图，分别是人物定妆、洗衣店空景、机器特写；全段必须与这三张参考图保持同一人物、同一空间、同一机型，不得新增角色与道具。场景：午后的社区洗衣店，一台机器卡住，店员拆开面板清理滤网。30 秒，6 个镜头。",
    chatMessage:
      "素材依赖：本单元需要参考三张图，分别是人物定妆、洗衣店空景、机器特写；全段必须与这三张参考图保持同一人物、同一空间、同一机型，不得新增角色与道具。场景：午后的社区洗衣店，一台机器卡住，店员拆开面板清理滤网。30 秒，6 个镜头。",
    materialMode: "references",
    fillSlots: true,
    durationSeconds: 5,
    stopScript: false,
  },
];

/** Long synthetic brief: numbered beats of fixed constraints, no real prose. */
function longBrief(): string {
  const lines: string[] = [
    "长文本场景：跨江货轮在清晨靠岸，装卸区、引桥与值班室三个空间连续切换，人物只有值班员、吊车手与一位货主。",
    "硬性条件：全段不使用音乐；不使用航拍；不使用慢动作；所有光源必须来自现场灯具或天空；不出现任何品牌标识。",
  ];
  for (let beat = 1; beat <= 50; beat += 1) {
    const lane = beat % 3 === 0 ? "引桥" : beat % 3 === 1 ? "装卸区" : "值班室";
    lines.push(
      `第 ${beat} 拍：${lane}，固定机位或一次横移；画面内至少两个可见动作（第 ${beat} 号动作与第 ${beat + 1} 号动作），声音写清机械声、脚步与广播；本拍不超过两秒，不得使用闪回，不得出现第 ${beat} 拍以外的道具。`,
    );
  }
  lines.push(
    "输出要求：从第 1 拍写到第 50 拍，每一拍单独编号，逐拍写清机位、景别、动作、声音四行，每行不少于十二个字，不要省略、不要合并拍号、不要总结。",
  );
  return lines.join("\n");
}

function writeReport(report: LiveReport): void {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUTPUT_DIR, "report.json"),
    JSON.stringify(report, null, 2),
    "utf8",
  );
}

async function stubOpenDialog(app: ElectronApplication, filePath: string): Promise<void> {
  await app.evaluate(({ dialog }, selected) => {
    Reflect.set(dialog, "showOpenDialog", async () => ({
      canceled: false,
      filePaths: [selected],
    }));
  }, filePath);
}

async function readFlow(page: Page, scopeId: string): Promise<PromptScriptFlow | null> {
  return page.evaluate(async (id) => {
    const reply = await window.api.promptOrchestrator.getScriptFlow(id);
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  }, scopeId);
}

async function readHistory(page: Page): Promise<PromptSessionSummary[]> {
  return page.evaluate(async () => {
    const reply = await window.api.promptSession.listHistory();
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  });
}

async function readSkills(page: Page): Promise<PromptSessionSkill[]> {
  return page.evaluate(async () => {
    const reply = await window.api.promptSession.listSkills();
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  });
}

/** Last version of one stage, with only the fields the report needs. */
function stageRecord(
  flow: PromptScriptFlow | null,
  stage: PromptScriptStage,
  elapsedMs: number,
  truncated: boolean,
): StageRecord | null {
  const versions = flow?.versions[stage] ?? [];
  const last = versions[versions.length - 1];
  if (!last) return null;
  return {
    version: last.version,
    basedOn: last.basedOn ?? null,
    chars: last.text.length,
    truncated,
    elapsedMs,
  };
}

function missingSlotLabels(flow: PromptScriptFlow | null): string[] {
  const slots = flow?.settings?.materials?.slots ?? [];
  return slots.filter((slot) => !slot.fileName).map((slot) => `${slot.kind}:${slot.index ?? 0}`);
}

/** Slot label as the user reads it, from the DOM test id. */
function slotLabel(testId: string): string {
  const key = testId.replace("session-unit-slot-", "");
  if (key.startsWith("first-frame")) return "First frame";
  if (key.startsWith("last-frame")) return "Last frame";
  return `Reference ${key.split("-")[1] ?? ""}`.trim();
}

/** Current slot rows and their missing/provided state, read from the card. */
async function readSlotState(page: Page): Promise<Array<{ id: string; status: string }>> {
  const ids = await page
    .locator('[data-testid^="session-unit-slot-"]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-testid") ?? ""));
  const state: Array<{ id: string; status: string }> = [];
  for (const id of ids) {
    const status = await page
      .getByTestId(id)
      .locator("[data-status]")
      .getAttribute("data-status");
    state.push({ id, status: status ?? "unknown" });
  }
  return state;
}

/**
 * Starts the local engine the way the Session surface does. The Start button
 * also writes the engine's reported model id into settings, which the request
 * path needs: the stored profile still names the model from an older engine
 * build, so a start that skips the connection step sends an unknown model.
 */
async function startEngine(page: Page, config: LocalLlamaEngineConfig): Promise<LocalLlamaEngineStatus> {
  await page.evaluate(async (nextConfig) => {
    await window.api.localLlama.unload().catch(() => undefined);
    await window.api.localLlama.saveConfig(nextConfig);
  }, config);
  await page.getByRole("button", { name: "Session", exact: true }).click();
  await expect(page.getByTestId("session-local-engine-start")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("session-local-engine-start").click();
  const connected = page
    .getByTestId("session-local-engine-status")
    .filter({ hasText: "Connected" });
  const failed = page.getByTestId("session-local-engine-error");
  await expect(connected.or(failed)).toBeVisible({ timeout: 900_000 });
  if ((await failed.count()) > 0) {
    throw new Error(`local engine failed to start: ${await failed.innerText()}`);
  }
  return page.evaluate(() => window.api.localLlama.getStatus());
}

async function installSyntheticSkill(
  app: ElectronApplication,
  page: Page,
  skillDir: string,
): Promise<void> {
  await stubOpenDialog(app, skillDir);
  await page.getByTestId("session-install-skill").click();
  await expect
    .poll(async () => (await readSkills(page)).some((skill) => skill.name === SKILL_PACK_NAME), {
      timeout: 120_000,
      intervals: [1_000],
    })
    .toBe(true);
  // The import selects the new skill and starts a fresh conversation.
  await expect(page.getByRole("button", { name: "Skill", exact: true })).toContainText(
    SKILL_PACK_NAME,
    { timeout: 60_000 },
  );
}

/**
 * Length of one assistant bubble, read from the DOM instead of the nested text
 * test id. The bubble is appended before the first token, so its markdown block
 * has no height while the reply is still empty; a locator read would wait for a
 * visible element that does not exist yet and give up before the model answers.
 */
async function assistantReplyChars(page: Page): Promise<number> {
  const assistant = page.getByTestId("session-message-assistant").last();
  return assistant
    .evaluate((node) => {
      const textNode = node.querySelector('[data-testid="session-message-text"]');
      return ((textNode ?? node).textContent ?? "").trim().length;
    })
    .catch(() => 0);
}

/** One chat turn with the skill, keeping the error text when the engine refused it. */
async function sendChat(
  page: Page,
  text: string,
): Promise<{ replyChars: number; elapsedMs: number; error?: string }> {
  const beforeIds = new Set((await readHistory(page)).map((entry) => entry.id));
  await page.getByTestId("session-composer").fill(text);
  await expect(page.getByTestId("session-send")).toBeEnabled({ timeout: 60_000 });
  const startedAt = Date.now();
  await page.getByTestId("session-send").click();
  const assistant = page.getByTestId("session-message-assistant").last();
  const errorLine = page.getByTestId("session-error");
  await expect(page.getByTestId("session-skill-plan")).toBeVisible({ timeout: 300_000 });
  // The reply bubble or the error line is what the turn produces; waiting on
  // either one stops the run from hanging on a chat the engine refused.
  await expect(assistant.or(errorLine)).toBeVisible({ timeout: 900_000 });
  // Generation is finished once the stop button and the thinking line are gone.
  await expect(page.getByTestId("session-thinking")).toHaveCount(0, { timeout: 1_800_000 });
  await expect(page.getByTestId("session-stop")).toHaveCount(0, { timeout: 1_800_000 });
  const replyChars = await assistantReplyChars(page);
  const chatError = (await errorLine.innerText().catch(() => "")).trim().slice(0, 300);
  // The first save response creates the session row; polling proves it landed.
  await expect
    .poll(
      async () => (await readHistory(page)).filter((entry) => !beforeIds.has(entry.id)).length,
      { timeout: 60_000, intervals: [500] },
    )
    .toBeGreaterThan(0);
  return {
    replyChars,
    elapsedMs: Date.now() - startedAt,
    ...(chatError ? { error: chatError } : {}),
  };
}

/** The stage card's run error, empty when the run did not report one. */
async function stageErrorText(page: Page): Promise<string> {
  return (await page.getByTestId("session-stage-error").innerText().catch(() => "")).trim();
}

/**
 * Waits for one stage to reach "done", failing as soon as the card reports a
 * run error. A refused run writes no version, so waiting for the status alone
 * would sit on the full stage timeout with the reason already on screen.
 */
async function waitForStageDone(page: Page, stage: PromptScriptStage): Promise<void> {
  const tab = page.getByTestId(`session-flow-stage-${stage}`);
  const deadline = Date.now() + STAGE_TIMEOUT_MS;
  for (;;) {
    const error = await stageErrorText(page);
    if (error) throw new Error(`the ${stage} stage run failed: ${error}`);
    const status = await tab.getAttribute("data-status").catch(() => null);
    if (status === "done") return;
    if (Date.now() > deadline) {
      throw new Error(`the ${stage} stage did not finish: status ${status ?? "unknown"}`);
    }
    await page.waitForTimeout(1_000);
  }
}

async function generateStage(
  page: Page,
  stage: PromptScriptStage,
  expectedVersions: number,
  scopeId: string,
): Promise<{ elapsedMs: number; truncated: boolean }> {
  const button = page.getByTestId(
    stage === "unit" ? "session-unit-run" : "session-stage-generate",
  );
  await expect(button).toBeEnabled({ timeout: 120_000 });
  const startedAt = Date.now();
  await button.click();
  // A fast reply can finish before "Stop" is sampled; either state proves the
  // run started, and the version poll below proves it finished.
  await expect
    .poll(
      async () => {
        const label = await button.innerText().catch(() => "");
        const status = await page
          .getByTestId(`session-flow-stage-${stage}`)
          .getAttribute("data-status")
          .catch(() => null);
        return label.includes("Stop") || status === "done";
      },
      { timeout: 120_000, intervals: [500] },
    )
    .toBe(true);
  await waitForStageDone(page, stage);
  await expect
    .poll(async () => (await readFlow(page, scopeId))?.versions[stage].length ?? 0, {
      timeout: STAGE_TIMEOUT_MS,
      intervals: [1_000],
    })
    .toBe(expectedVersions);
  // The truncation mark is run state; it is cleared when the stage changes, so
  // it is read here rather than after switching tabs. Reading it inside the
  // stage card keeps the mark of an earlier stage out of this run's record.
  const truncated =
    (await page.getByTestId("session-stage-card").getByTestId("session-stage-truncated").count()) >
    0;
  return { elapsedMs: Date.now() - startedAt, truncated };
}

async function stopScriptRun(
  page: Page,
  scopeId: string,
): Promise<{ streamedChars: number; draftKeptChars: number; versionWritten: boolean }> {
  const button = page.getByTestId("session-stage-generate");
  await expect(button).toBeEnabled({ timeout: 60_000 });
  await button.click();
  // The local engine may return the whole reply without incremental deltas, so
  // the stop window is the running label, not text in the draft.
  await expect(button).toContainText("Stop", { timeout: 60_000 });
  const draft = page.getByTestId("session-stage-draft");
  const streamedChars = (await draft.inputValue().catch(() => "")).length;
  await button.click();
  await expect(button).not.toContainText("Stop", { timeout: 180_000 });
  const stoppedError = await stageErrorText(page);
  if (stoppedError) throw new Error(`the stopped script stage reported an error: ${stoppedError}`);
  const draftKeptChars = (await draft.inputValue().catch(() => "")).length;
  await page.waitForTimeout(1_500);
  const flow = await readFlow(page, scopeId);
  return {
    streamedChars,
    draftKeptChars,
    versionWritten: (flow?.versions.script.length ?? 0) > 0,
  };
}

/**
 * The source profile may carry draft flow settings from ordinary use. The
 * isolated copy starts from no draft flow, so run 1 owns every setting it sees.
 * The db renames the legacy "default" row to the draft id on startup, so both
 * names are removed and the draft id is the one read back.
 */
async function clearDraftFlow(page: Page): Promise<void> {
  await page.evaluate(async () => {
    for (const id of ["default", "draft"]) {
      const reply = await window.api.promptOrchestrator.deleteScriptFlow(id);
      if (reply.ok !== true) throw new Error(reply.error.message);
    }
  });
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const reply = await window.api.promptOrchestrator.getScriptFlow("draft");
          if (reply.ok !== true) throw new Error(reply.error.message);
          return reply.data === null;
        }),
      { timeout: 30_000, intervals: [500] },
    )
    .toBe(true);
}

/**
 * Types the run brief into the stage editor and proves it stays there. Changing
 * the flow scope (a chat turn turns the draft flow into the session's flow)
 * clears the editor, so the fill is repeated until it survives a settle window.
 */
async function fillOutlineDraft(page: Page, text: string): Promise<void> {
  const draft = page.getByTestId("session-stage-draft");
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await draft.fill(text);
    await page.waitForTimeout(600);
    if ((await draft.inputValue()) === text) return;
  }
  throw new Error("the outline draft did not stay in the stage editor");
}

async function chooseMaterialMode(page: Page, mode: MaterialMode): Promise<void> {
  await page.getByTestId(`session-unit-material-mode-${mode}`).click();
  await expect(page.getByTestId(`session-unit-material-mode-${mode}`)).toHaveAttribute(
    "data-active",
    "true",
  );
}

async function fillMissingSlots(page: Page): Promise<string[]> {
  const filled: string[] = [];
  for (;;) {
    const missing = page.locator(
      '[data-testid^="session-unit-slot-"] [data-status="missing"]',
    );
    if ((await missing.count()) === 0) return filled;
    const slot = page.locator('[data-testid^="session-unit-slot-"]').filter({
      has: page.locator('[data-status="missing"]'),
    }).first();
    const testId = await slot.getAttribute("data-testid");
    await slot.getByRole("button", { name: "Fill", exact: true }).click();
    const filledSlot = page.getByTestId(testId ?? "");
    await expect
      .poll(async () => filledSlot.locator('[data-status="provided"]').count(), {
        timeout: 60_000,
        intervals: [500],
      })
      .toBeGreaterThan(0);
    filled.push(testId ?? "unknown");
  }
}

async function openNewSession(page: Page): Promise<void> {
  await page.getByTestId("session-history-open").click();
  await expect(page.getByTestId("session-history")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("session-new").click();
  await expect(page.getByTestId("session-history")).toBeHidden({ timeout: 60_000 });
  await expect(page.getByTestId("session-flow-stage-outline")).toHaveAttribute(
    "data-status",
    "next",
    { timeout: 60_000 },
  );
}

function planRuns(): RunPlan[] {
  const runs = SHORT_RUNS.slice(0, Math.min(RUN_COUNT, SHORT_RUNS.length));
  if (RUN_COUNT > SHORT_RUNS.length) {
    const brief = longBrief();
    runs.push({
      kind: "long-input",
      input: brief,
      // The chat turn only prepares the skill; the long brief drives the flow
      // draft so the 32K budget is spent on the outline, not a duplicate chat.
      chatMessage: "长文本场景已准备好，请用一句话确认理解，不要展开。",
      materialMode: "text",
      fillSlots: false,
      durationSeconds: 12,
      stopScript: true,
    });
  }
  return runs;
}

function buildRunRecord(
  index: number,
  plan: RunPlan,
  sessionId: string,
  totalElapsedMs: number,
  chat: { replyChars: number; elapsedMs: number },
): RunRecord {
  return {
    index,
    kind: plan.kind,
    inputChars: plan.input.length,
    chatChars: plan.chatMessage.length,
    sessionId,
    totalElapsedMs,
    chat,
    stages: {},
    material: {
      mode: plan.materialMode,
      slotStatesAfterMode: [],
      missingAtStart: [],
      blockedRun: false,
      blockerText: "",
      filledSlots: [],
      missingAfterFill: [],
    },
  };
}

/**
 * Skipped: this live acceptance drives the deleted four-stage session UI
 * (`session-flow-strip`, `session-stage-*`). Task 9 replaces it with a live run
 * of the N-step workspace, so the spec is kept as its input instead of being
 * updated against a surface it no longer targets.
 */
test.skip("five live session unit-flow runs keep versions, materials and restore", async () => {
  test.setTimeout(4 * 60 * 60 * 1000);
  test.skip(
    process.env.PROMPTHUB_SESSION_FLOW_LIVE !== "1",
    "set PROMPTHUB_SESSION_FLOW_LIVE=1 to run the five live acceptance flows",
  );
  test.skip(
    !fs.existsSync(SOURCE_CONFIG) || !fs.existsSync(SOURCE_DB),
    "local NInfer profile is not available",
  );

  const source = JSON.parse(fs.readFileSync(SOURCE_CONFIG, "utf8")) as LocalLlamaEngineConfig;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-session-flow-live-"));
  const profile = path.join(root, "profile");
  const skillDir = path.join(root, "skills", "session-flow-acceptance");
  const imagePath = path.join(root, "frames", "seed.png");
  fs.mkdirSync(skillDir, { recursive: true });
  fs.mkdirSync(path.dirname(imagePath), { recursive: true });
  fs.writeFileSync(
    path.join(skillDir, "SKILL.md"),
    [
      "---",
      `name: ${SKILL_PACK_NAME}`,
      `description: ${SKILL_NAME}`,
      "version: 1.0.0",
      "tags:",
      "  - acceptance",
      "---",
      "",
      "# Session Flow Acceptance Skill",
      "",
      "Use plain text only. Follow the requested film-planning stage, keep the",
      "requested shot count and clip length, keep every stated identity, prop and",
      "negative constraint, and never add commentary, prefaces or markdown fences.",
      "",
    ].join("\n"),
    "utf8",
  );
  // A disposable 1x1 PNG; no user media is copied into this profile.
  fs.writeFileSync(
    imagePath,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mYgAQAAAAMBAJ0l0o0AAAAASUVORK5CYII=",
      "base64",
    ),
  );

  const report: LiveReport = {
    stamp: STAMP,
    startedAt: new Date().toISOString(),
    status: "running",
    engine: null,
    skill: { name: SKILL_NAME, imported: false },
    runs: [],
    aggregates: {
      runCount: 0,
      materialModes: [],
      allFourStagesDone: false,
      basedOnChains: false,
      blockedSlotNamed: false,
      stoppedRun: false,
      truncationObserved: false,
      restoreVerified: false,
    },
  };
  writeReport(report);

  let app: ElectronApplication | null = null;
  try {
    const initialized = await launchPromptHub(null, { userDataDir: profile });
    await setAppLanguage(initialized.page, "en");
    await initialized.app.close();

    fs.mkdirSync(path.join(profile, "config"), { recursive: true });
    fs.mkdirSync(path.join(profile, "data"), { recursive: true });
    fs.writeFileSync(
      path.join(profile, "config", "local-llama.json"),
      JSON.stringify(source, null, 2),
      "utf8",
    );
    fs.copyFileSync(SOURCE_DB, path.join(profile, "data", "prompthub.db"));

    const launched = await launchPromptHub(null, { userDataDir: profile });
    app = launched.app;
    const page = launched.page;
    await setAppLanguage(page, "en");
    await page.waitForLoadState("domcontentloaded");

    const status = await startEngine(page, source);
    report.engine = {
      endpoint: status.endpoint,
      model: status.models[0] ?? "",
      kvPoolTokens: status.kvPoolTokens ?? null,
    };
    writeReport(report);

    await expect(page.getByTestId("session-local-engine-status")).toContainText("Connected", {
      timeout: 300_000,
    });
    await installSyntheticSkill(app, page, skillDir);
    report.skill.imported = true;
    await clearDraftFlow(page);
    writeReport(report);

    const plans = planRuns();
    for (let index = 0; index < plans.length; index += 1) {
      const plan = plans[index];
      const runStartedAt = Date.now();
      try {
        if (index > 0) await openNewSession(page);
        const chat = await sendChat(page, plan.chatMessage);
        const history = await readHistory(page);
        const sessionId = history[0]?.id;
        if (!sessionId) throw new Error(`run ${index + 1} did not create a session`);
        const run = buildRunRecord(index + 1, plan, sessionId, 0, chat);
        report.runs.push(run);
        writeReport(report);

        // The chat turn prepares the skill; the brief itself enters the flow as
        // the outline draft, so the run prompt carries the actual scene input.
        await expect(page.getByTestId("session-flow-stage-outline")).toHaveAttribute(
          "data-status",
          "next",
          { timeout: 60_000 },
        );
        await fillOutlineDraft(page, plan.input);
        await expect(page.getByTestId("session-stage-draft")).toHaveValue(plan.input);

        // Outline -> script -> storyboard, each generated in the card.
        const outline = await generateStage(page, "outline", 1, sessionId);
        let flow = await readFlow(page, sessionId);
        const outlineRecord = stageRecord(flow, "outline", outline.elapsedMs, outline.truncated);
        if (!outlineRecord) throw new Error("outline version was not stored");
        run.stages.outline = outlineRecord;
        writeReport(report);

        await page.getByTestId("session-flow-stage-script").click();
        await expect(page.getByTestId("session-stage-card")).toContainText("Upstream material");
        if (plan.stopScript) {
          const stop = await stopScriptRun(page, sessionId);
          run.stop = { stage: "script", ...stop };
          if (stop.versionWritten) throw new Error("a stopped script run wrote a version");
        }
        const script = await generateStage(page, "script", 1, sessionId);
        flow = await readFlow(page, sessionId);
        const scriptRecord = stageRecord(
          flow,
          "script",
          script.elapsedMs,
          script.truncated,
        );
        if (!scriptRecord) throw new Error("script version was not stored");
        run.stages.script = scriptRecord;
        writeReport(report);

        await page.getByTestId("session-flow-stage-storyboard").click();
        await expect(page.getByTestId("session-stage-card")).toContainText("Upstream material");
        const storyboard = await generateStage(page, "storyboard", 1, sessionId);
        flow = await readFlow(page, sessionId);
        const storyboardRecord = stageRecord(
          flow,
          "storyboard",
          storyboard.elapsedMs,
          storyboard.truncated,
        );
        if (!storyboardRecord) throw new Error("storyboard version was not stored");
        run.stages.storyboard = storyboardRecord;
        writeReport(report);

        // Unit stage: material branch, blocked state and slot filling.
        await page.getByTestId("session-flow-stage-unit").click();
        await expect(page.getByTestId("session-unit-materials")).toBeVisible({ timeout: 60_000 });
        await page.getByTestId("session-unit-duration").fill(String(plan.durationSeconds));
        await chooseMaterialMode(page, plan.materialMode);
        const slotState = await readSlotState(page);
        run.material.slotStatesAfterMode = slotState.map((slot) => `${slot.id}:${slot.status}`);
        run.material.missingAtStart = slotState
          .filter((slot) => slot.status === "missing")
          .map((slot) => slotLabel(slot.id));
        if (run.material.missingAtStart.length > 0) {
          await expect(page.getByTestId("session-unit-run")).toBeDisabled();
          run.material.blockedRun = true;
          run.material.blockerText = await page.getByTestId("session-stage-blockers").innerText();
          for (const label of run.material.missingAtStart) {
            // The blocker text names each missing slot the way the user sees it.
            expect(run.material.blockerText).toContain(label);
          }
        }
        if (plan.fillSlots && run.material.missingAtStart.length > 0) {
          await stubOpenDialog(app, imagePath);
          run.material.filledSlots = await fillMissingSlots(page);
          await expect(page.getByTestId("session-unit-run")).toBeEnabled({ timeout: 60_000 });
        }
        run.material.missingAfterFill = (await readSlotState(page))
          .filter((slot) => slot.status === "missing")
          .map((slot) => slotLabel(slot.id));
        // The branch and its slots must have reached the stored flow, not only
        // the renderer state, before the unit version is written.
        await expect
          .poll(
            async () => {
              const stored = await readFlow(page, sessionId);
              return `${stored?.settings?.materials?.mode ?? ""}:${missingSlotLabels(stored).length}`;
            },
            { timeout: 30_000, intervals: [500] },
          )
          .toBe(`${plan.materialMode}:0`);

        const unit = await generateStage(page, "unit", 1, sessionId);
        flow = await readFlow(page, sessionId);
        const unitRecord = stageRecord(flow, "unit", unit.elapsedMs, unit.truncated);
        if (!unitRecord) throw new Error("unit version was not stored");
        run.stages.unit = unitRecord;
        writeReport(report);
        const unitVersion = flow?.versions.unit[0];
        if (unitVersion?.run) {
          run.unitRun = {
            modelId: unitVersion.run.modelId,
            durationSeconds: unitVersion.run.durationSeconds ?? null,
            budgetTotal: unitVersion.run.budgetTotal ?? null,
            contextTokens: unitVersion.run.contextTokens ?? null,
            elapsedMs: unitVersion.run.elapsedMs ?? null,
            truncated: unitVersion.run.truncated === true,
          };
        }

        // Stage contract assertions: every stage is done and carries basedOn.
        expect(run.stages.outline?.basedOn).toBeFalsy();
        expect(run.stages.script?.basedOn).toEqual({ outline: 1 });
        expect(run.stages.storyboard?.basedOn).toEqual({ script: 1 });
        expect(run.stages.unit?.basedOn).toEqual({ storyboard: 1 });
        expect(unitVersion?.materials?.mode).toBe(plan.materialMode);
        expect(unitVersion?.run?.contextTokens).toBe(CONTEXT_TOKENS);
        expect(unitVersion?.run?.durationSeconds).toBe(plan.durationSeconds);
        expect(unitVersion?.run?.budgetTotal ?? 0).toBeLessThanOrEqual(CONTEXT_TOKENS);
        for (const stage of STAGE_ORDER) {
          expect(run.stages[stage]?.chars ?? 0).toBeGreaterThan(20);
        }

        // Evidence: the unit versions drawer shows the stored text.
        await page.getByTestId("session-stage-history").click();
        await expect(page.getByTestId("session-stage-version-1")).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(400);
        await captureAppPage(
          app,
          page,
          path.join(OUTPUT_DIR, `run-${index + 1}-unit-versions.png`),
        );
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("session-stage-history-list")).toBeHidden({ timeout: 30_000 });

        run.totalElapsedMs = Date.now() - runStartedAt;
        writeReport(report);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        const current = report.runs.find((entry) => entry.index === index + 1);
        if (current) current.error = message;
        else report.failure = message;
        report.status = "failed";
        report.finishedAt = new Date().toISOString();
        writeReport(report);
        throw cause;
      }
    }

    // Close and reopen: every session flow and version must come back.
    await app.evaluate(() => window.api.localLlama.stop().catch(() => undefined)).catch(
      () => undefined,
    );
    await closePromptHub(app, profile, { preserveUserDataDir: true });
    app = null;

    const reopened = await launchPromptHub(null, { userDataDir: profile });
    app = reopened.app;
    const page2 = reopened.page;
    await setAppLanguage(page2, "en");
    await page2.waitForLoadState("domcontentloaded");
    const restoredNav = page2.getByRole("button", { name: "Session", exact: true });
    if (await restoredNav.isVisible().catch(() => false)) {
      await restoredNav.click().catch(() => undefined);
    }
    await expect(page2.getByTestId("session-flow-strip")).toBeVisible({ timeout: 120_000 });

    let restoreVerified = true;
    for (const run of report.runs) {
      await page2.getByTestId("session-history-open").click();
      await expect(page2.getByTestId("session-history")).toBeVisible({ timeout: 60_000 });
      const row = page2
        .getByTestId(`session-rename-${run.sessionId}`)
        .locator("xpath=ancestor::li");
      await expect(row).toBeVisible({ timeout: 60_000 });
      await row.getByRole("button").first().click();
      await expect(page2.getByTestId("session-history")).toBeHidden({ timeout: 60_000 });
      await expect(page2.getByTestId("session-flow-strip")).toBeVisible({ timeout: 120_000 });

      const statuses: string[] = [];
      for (const stage of STAGE_ORDER) {
        const tab = page2.getByTestId(`session-flow-stage-${stage}`);
        await expect
          .poll(async () => tab.getAttribute("data-status"), { timeout: 120_000, intervals: [1_000] })
          .toBe("done");
        statuses.push((await tab.getAttribute("data-status")) ?? "");
      }
      const restoredFlow = await readFlow(page2, run.sessionId);
      const versionNumbers: Partial<Record<PromptScriptStage, number>> = {};
      let versionsMatch = true;
      for (const stage of STAGE_ORDER) {
        const expected = run.stages[stage];
        const actual = restoredFlow?.versions[stage] ?? [];
        const last = actual[actual.length - 1];
        versionNumbers[stage] = last?.version ?? 0;
        if (!expected || !last) {
          versionsMatch = false;
          continue;
        }
        if (
          last.version !== expected.version ||
          last.text.length !== expected.chars ||
          JSON.stringify(last.basedOn ?? null) !== JSON.stringify(expected.basedOn ?? null)
        ) {
          versionsMatch = false;
        }
      }
      const stagesDone = statuses.every((value) => value === "done");
      run.restore = {
        sessionId: run.sessionId,
        stagesDone,
        versionsMatch,
        versionNumbers,
      };
      if (!stagesDone || !versionsMatch) restoreVerified = false;
      writeReport(report);
    }

    // One more restore proof through the drawer, on the first session's unit.
    await page2.getByTestId("session-history-open").click();
    await expect(page2.getByTestId("session-history")).toBeVisible({ timeout: 60_000 });
    const firstRun = report.runs[0];
    const firstRow = page2
      .getByTestId(`session-rename-${firstRun.sessionId}`)
      .locator("xpath=ancestor::li");
    await firstRow.getByRole("button").first().click();
    await expect(page2.getByTestId("session-history")).toBeHidden({ timeout: 60_000 });
    await page2.getByTestId("session-flow-stage-unit").click();
    await expect(page2.getByTestId("session-unit-materials")).toBeVisible({ timeout: 60_000 });
    await page2.getByTestId("session-stage-history").click();
    await expect(page2.getByTestId("session-stage-version-1")).toBeVisible({ timeout: 60_000 });
    await page2.waitForTimeout(400);
    await captureAppPage(app, page2, path.join(OUTPUT_DIR, "restore-unit-versions.png"));
    await page2.keyboard.press("Escape");

    const materialModes = [...new Set(report.runs.map((run) => run.material.mode))];
    report.aggregates = {
      runCount: report.runs.length,
      materialModes,
      allFourStagesDone: report.runs.every((run) =>
        STAGE_ORDER.every((stage) => run.stages[stage]?.version === 1),
      ),
      basedOnChains: report.runs.every(
        (run) =>
          !run.stages.outline?.basedOn &&
          run.stages.script?.basedOn?.outline === 1 &&
          run.stages.storyboard?.basedOn?.script === 1 &&
          run.stages.unit?.basedOn?.storyboard === 1,
      ),
      blockedSlotNamed: report.runs.some(
        (run) =>
          run.material.blockedRun &&
          run.material.missingAtStart.length > 0 &&
          run.material.missingAtStart.every((label) =>
            run.material.blockerText.includes(label),
          ) &&
          run.material.missingAfterFill.length === 0,
      ),
      stoppedRun: report.runs.some(
        (run) => run.stop !== undefined && !run.stop.versionWritten && run.stop.draftKeptChars > 0,
      ),
      truncationObserved: report.runs.some(
        (run) =>
          STAGE_ORDER.some((stage) => run.stages[stage]?.truncated === true) ||
          run.unitRun?.truncated === true,
      ),
      restoreVerified,
    };
    report.status = "completed";
    report.finishedAt = new Date().toISOString();
    writeReport(report);

    // Invariants every run count satisfies: one record per plan, four stages at
    // their first version with the upstream chain, and a restored profile.
    expect(report.aggregates.runCount).toBe(plans.length);
    expect(report.aggregates.allFourStagesDone).toBe(true);
    expect(report.aggregates.basedOnChains).toBe(true);
    expect(restoreVerified).toBe(true);
    // Acceptance-only assertions: the four material modes, a blocking missing
    // slot and a stopped run all come from the full five-run plan, so a smoke
    // pass over fewer runs must not require them.
    if (RUN_COUNT === 5) {
      expect(report.aggregates.materialModes).toEqual(
        expect.arrayContaining(["text", "first-frame", "first-last", "references"]),
      );
      expect(report.aggregates.blockedSlotNamed).toBe(true);
      expect(report.aggregates.stoppedRun).toBe(true);
    }
  } finally {
    const logPath = path.join(profile, "logs", "local-llama-engine.log");
    if (fs.existsSync(logPath)) {
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
      fs.copyFileSync(logPath, path.join(OUTPUT_DIR, "engine.log"));
    }
    if (report.status === "running") {
      report.status = "failed";
      report.finishedAt = new Date().toISOString();
      writeReport(report);
    }
    if (app) {
      await app.evaluate(() => window.api.localLlama.stop().catch(() => undefined)).catch(
        () => undefined,
      );
      await closePromptHub(app, profile).catch(() => undefined);
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});