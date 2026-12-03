import fs from "node:fs";
import path from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type {
  LocalLlamaEngineConfig,
  PromptFlow,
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
  readSkills,
  runStep,
  saveTypedStep,
  sendPreparingChat,
  startEngine,
  stopEngine,
} from "./helpers/session-flow-live";
import { buildFlowUpstream } from "../../src/renderer/components/prompt/session-flow-step-run";

/**
 * The shipped `novel-to-script` template as a real four-step run against the
 * local NInfer engine: a synthetic chapter is saved by hand, then beats, scenes
 * and dialogue are generated from it in order. Every later version must name the
 * version it was written against, and closing and reopening the app must bring
 * the four versions and their step states back unchanged. Only step ids, version
 * numbers, character counts and timings are recorded; no chapter, reply or
 * generated text enters the report.
 *
 * Set PROMPTHUB_SESSION_FLOW_LIVE=1 to run it. Without the local engine profile
 * the spec skips instead of failing.
 */
const REPO_ROOT = path.resolve(__dirname, "../../../..");
const SKILL_DIR = path.resolve(__dirname, "../fixtures/flow-novel-to-script");
const SKILL_PACK_NAME = "novel-to-script";
const STAMP = new Date().toISOString().replace(/[:.]/g, "-");
const OUTPUT_DIR = path.join(REPO_ROOT, "outputs", `session-phase2-${STAMP}`);
const STEP_TIMEOUT_MS = 20 * 60 * 1000;
const STEPS = ["chapter", "beats", "scenes", "dialogue"] as const;

/**
 * Synthetic chapter: an original harbour story written for this spec, so the run
 * never touches user material. It stays between 1,500 and 2,500 characters,
 * which is the length the template is meant for.
 */
const CHAPTER = [
  "雨从傍晚下到夜里，旧码头的灯只剩两盏。老陈把最后一张塑料袋裹在账本上，坐在仓库门口，听水沿着铁皮往下淌。江水比白天高了一截，浪头拍在水泥台阶上，溅起来的水珠落进他的鞋面。他在这条街上守了十九年，知道这个季节的潮水会在半夜涨到最高，也知道涨潮之前会有一段安静，安静里能听见远处渔船的柴油机，能听见谁家的窗子忘了关，风一吹就轻轻撞一下墙。",
  "仓库的卷帘门有一道锈，每年入夏都会卡住一次。老陈用一根铁棍撬了半辈子，撬出了固定的手法：先把棍尖顶进缝里，往左压两指，再用力往上一挑。他今天撬到一半，忽然停了手。这道锈让他想起刚来这里那年的第一场雨，想起上一个看仓的老头把这根铁棍交给他时说的话：守夜不难，难的是天亮以后还愿意把东西放回原处。",
  "那天夜里的安静来得比往常早。老陈把烟按灭，站起来伸了个懒腰，正要拉下卷帘门，忽然看见台阶下面有个东西。是一艘小船，船身被浪推到了石阶的拐角，卡在两块水泥之间。船上没有人，只有一个用塑料布包着的纸箱，箱子上压着一只旧运动鞋，鞋带在雨里散着。他站在雨里看了很久，先是想这船会不会是哪个孩子的玩具，又想这个季节不会有人下水，才慢慢走下去。",
  "纸箱里是几十本练习册，封面上写着同一个名字：林小雨。字迹很工整，每一本都包了书皮，书皮上用圆珠笔描了一圈波浪，波浪的弧线一笔一笔，看得出描了很多遍。练习册下面压着一张纸，纸上写着一行字：如果它们漂到别人手里，请帮我送到三号码头。老陈把纸折好，放回箱子，抬头看了看江面。这样的雨夜，没有人会把一箱练习册放到船上，除非他相信船会漂到该去的地方。",
  "他回到仓库，照着纸箱里一张旧名片上的号码，给三号码头打了电话。接电话的是个年纪很大的女人，声音很轻，问了两遍才听清老陈在说什么。老陈说清来意，女人沉默了一会儿，说三号码头十年前就拆了，现在那里是一片空地，只有一盏路灯还亮着，夏天会长满一种开白花的野草。她问老陈，那些练习册是不是还给一个叫小雨的孩子留着的。老陈说不知道，他只是替人看仓库，东西既然漂到他这里，他得问清楚该放在哪里。",
  "雨停的时候已经过了十二点。老陈把纸箱搬到仓库里的长桌上，一本一本摊开来晾。练习册里的字很满，中间夹着一些没有写完的段落，写到一半就停了，像被什么事情打断。有一页写到码头的灯，说灯亮起来的时候像有人在远处等他。有一本最后一页写着：今天爸爸说，等潮水退了就带我坐船去看海。老陈合上本子，坐了很久，然后去泡了一碗面。面吃完了，汤凉在桌上，他也没去倒。",
  "第二天清晨，那个女人来了。她撑着一把褪色的伞，站在仓库门口，没有进来。她说她是小雨的外婆，住在城北，坐早班车过来，路上换了两趟。小雨的父母很多年前离开了这座城，孩子跟着她长大。后来孩子病了，住了很久的院，写字成了她在病房里唯一能做的事。护士说她写得太多，手会疼，她就把本子藏在枕头下面，等没人了再写。外婆说，那些本子本来是要烧掉的，她舍不得，就把它们装进纸箱，放上了那条没人要的小船。",
  "老陈问她为什么要把船放到江里。外婆说，孩子一直想去三号码头看海，她答应过。这个承诺没能兑现。船顺着水漂到哪里，就算她把孩子的心愿送到了哪里。她说这话的时候没有哭，只是把伞收起来，抖了抖上面的水，然后从口袋里拿出一包糖，放在门口的台阶上，说是给看仓库的人。老陈没有推，他知道这种时候推来推去反而让人难受，就把糖收进了抽屉。",
  "外婆没有把纸箱带走。她说，这些本子留在有人值守的地方，比留在她家更像被收好了。她只拿走了那张写着字的纸。临走的时候，她指着仓库后面的江面问，那条船还在不在。老陈说，潮水退了，船卡在石阶上，一夜都没有动。她点点头，好像早就知道会是这样，又说了一句：那就让它在那儿待着吧，别急着拖走。",
  "那天傍晚，老陈把小船拖到仓库门口，用防水布盖好。他在船头用红漆写下三号码头四个字，字写得很歪，写完还补了一笔。有路过的人问他写这个做什么，他说，等下一个涨潮的夜里，让它再漂一次。别人笑他，说一条破船漂到哪儿都没人要。他也不争，只是把红漆桶盖好。潮水的事他说不准，可他记得这条街上每个人的样子，也记得有一箱练习册，曾经被一条没有人的船，认真地送到过一个旧码头。",
].join("\n\n");

const SOURCE_CONFIG = profileSource(
  REPO_ROOT,
  "profile-ninfer/config/local-llama.json",
);

interface StepRecord {
  version: number;
  basedOn: string[];
  chars: number;
  /** Context the step was given: title plus text of every live dependency. */
  upstreamChars: number;
  elapsedMs: number;
  /** The card's truncation mark after the run; a long reply is cut, not hidden. */
  truncatedShown: boolean;
  /** A text step stores no run snapshot; only unit steps do. */
  runStored: boolean;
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
  skill: { name: string; id: string | null; imported: boolean };
  sessionId: string | null;
  chat: { replyChars: number; elapsedMs: number } | null;
  template: { id: string; steps: string[]; ownerSkillId: string | null } | null;
  chapter: { chars: number; version: number; runFree: boolean } | null;
  steps: Record<string, StepRecord>;
  statusesAfterRun: Record<string, string>;
  restore: {
    statuses: Record<string, string>;
    ownerSkillId: string | null;
    versionNumbers: Record<string, number>;
    chaptersMatch: boolean;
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

test.describe("live novel-to-script flow", () => {
  test.skip(
    process.env.PROMPTHUB_SESSION_FLOW_LIVE !== "1",
    "set PROMPTHUB_SESSION_FLOW_LIVE=1 to run the live novel-to-script flow",
  );
  test.skip(
    !fs.existsSync(SOURCE_CONFIG),
    "local NInfer config is not available",
  );

  test("a chapter becomes beats, scenes and dialogue and restores after reopen", async () => {
    test.setTimeout(90 * 60 * 1000);
    // Test-only cast: the live profile wrote this file, so the spec trusts its
    // shape instead of re-validating a config it does not own.
    const source = JSON.parse(
      fs.readFileSync(SOURCE_CONFIG, "utf8"),
    ) as LocalLlamaEngineConfig;
    const { root, profile } = createIsolatedProfile(
      "prompthub-flow-novel-",
      SOURCE_CONFIG,
    );

    const report: LiveReport = {
      stamp: STAMP,
      startedAt: new Date().toISOString(),
      status: "running",
      engine: null,
      skill: { name: SKILL_PACK_NAME, id: null, imported: false },
      sessionId: null,
      chat: null,
      template: null,
      chapter: null,
      steps: {},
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
      const skill = (await readSkills(page)).find(
        (entry) => entry.name === SKILL_PACK_NAME,
      );
      if (!skill) throw new Error("the novel-to-script fixture is not installed");
      report.skill = { name: skill.name, id: skill.id, imported: true };
      await expect(page.getByTestId("session-mode-flow")).toBeVisible({
        timeout: 60_000,
      });

      // A saved session owns the flow, so the four versions can be found again
      // after a restart.
      const chatTurn = await sendPreparingChat(page);
      expect(chatTurn.chars).toBeGreaterThan(0);
      report.chat = { replyChars: chatTurn.chars, elapsedMs: chatTurn.ms };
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
      await expect(railSteps).toHaveCount(STEPS.length, { timeout: 60_000 });

      const created = await readFlow(page, sessionId);
      if (!created) throw new Error("the flow was not created from the template");
      // The template is the shipped one, and it records its owning Skill.
      expect(created.template.id).toBe("novel-to-script");
      expect(created.template.steps.map((step) => step.id)).toEqual([...STEPS]);
      expect(created.ownerSkillId).toBe(skill.id);
      report.template = {
        id: created.template.id,
        steps: created.template.steps.map((step) => step.id),
        ownerSkillId: created.ownerSkillId ?? null,
      };
      writeReport(report);

      // The chapter is the author's own text: it is saved, never rewritten by
      // the model, and every later step reads it as its upstream.
      expect(CHAPTER.length).toBeGreaterThanOrEqual(1_500);
      expect(CHAPTER.length).toBeLessThanOrEqual(2_500);
      await saveTypedStep(page, "chapter", CHAPTER);
      const afterChapter = await readFlow(page, sessionId);
      const chapterVersion = afterChapter?.versions.chapter?.[0];
      if (!chapterVersion) throw new Error("the chapter version was not stored");
      expect(chapterVersion.version).toBe(1);
      expect(chapterVersion.text).toBe(CHAPTER);
      // A hand-saved first step depends on nothing, so it records no upstream.
      expect(chapterVersion.basedOn ?? {}).toEqual({});
      expect(chapterVersion.run).toBeUndefined();
      report.chapter = {
        chars: chapterVersion.text.length,
        version: chapterVersion.version,
        runFree: chapterVersion.run === undefined,
      };
      writeReport(report);

      const generated: Record<string, { flow: PromptFlow; elapsedMs: number }> =
        {};
      for (const stepId of ["beats", "scenes", "dialogue"] as const) {
        generated[stepId] = await runStep(
          page,
          sessionId,
          stepId,
          STEP_TIMEOUT_MS,
        );
        const flow = generated[stepId].flow;
        const version = flow.versions[stepId]?.[0];
        if (!version) throw new Error(`the ${stepId} version was not stored`);
        const step = flow.template.steps.find((entry) => entry.id === stepId);
        if (!step) throw new Error(`the ${stepId} step is missing`);
        expect(version.version).toBe(1);
        // A live reply, and a text step keeps no run snapshot (unit steps only).
        expect(version.text.length).toBeGreaterThan(40);
        expect(version.run).toBeUndefined();
        const upstreamChars = buildFlowUpstream(flow, step).length;
        expect(upstreamChars).toBeGreaterThan(40);
        // Scoped to the open step card: the mark belongs to the version that
        // card shows, so a page-wide count could pick up another surface.
        const truncatedShown =
          (await page
            .getByTestId("session-flow-step-card")
            .getByTestId("session-flow-step-truncated")
            .count()) > 0;
        expect(truncatedShown).toBe(false);
        report.steps[stepId] = {
          version: version.version,
          basedOn: Object.keys(version.basedOn ?? {}).sort(),
          chars: version.text.length,
          upstreamChars,
          elapsedMs: generated[stepId].elapsedMs,
          truncatedShown,
          runStored: version.run !== undefined,
        };
        writeReport(report);
      }
      // The chain records what each step was written against, step for step.
      expect(report.steps.beats.basedOn).toEqual(["chapter"]);
      expect(report.steps.scenes.basedOn).toEqual(["beats"]);
      expect(report.steps.dialogue.basedOn).toEqual(["scenes"]);
      // Saving the chapter keeps it as the first step's own version at 1.
      expect(generated.scenes.flow.versions.chapter).toHaveLength(1);
      expect(generated.scenes.flow.versions.chapter[0]?.version).toBe(1);

      for (const stepId of STEPS) {
        report.statusesAfterRun[stepId] = await railStatus(page, stepId);
      }
      expect(report.statusesAfterRun).toEqual({
        chapter: "done",
        beats: "done",
        scenes: "done",
        dialogue: "done",
      });
      report.totalElapsedMs = Date.now() - startedAt;
      writeReport(report);
      await captureAppPage(app, page, path.join(OUTPUT_DIR, "flow-completed.png"));

      // Close and reopen: every version and every state must come back.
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
      for (const stepId of STEPS) {
        restoreStatuses[stepId] = await railStatus(page2, stepId);
      }
      const restored = await readFlow(page2, sessionId);
      if (!restored) throw new Error("the stored flow was not read back");
      const versionNumbers: Record<string, number> = {};
      let versionsMatch = true;
      for (const stepId of ["beats", "scenes", "dialogue"] as const) {
        const expected = report.steps[stepId];
        const stored = restored.versions[stepId]?.[0];
        versionNumbers[stepId] = stored?.version ?? 0;
        if (
          !expected ||
          !stored ||
          stored.version !== 1 ||
          stored.text.length !== expected.chars ||
          Object.keys(stored.basedOn ?? {}).sort().join(",") !==
            expected.basedOn.join(",")
        ) {
          versionsMatch = false;
        }
      }
      const restoredChapter = restored.versions.chapter?.[0];
      versionNumbers.chapter = restoredChapter?.version ?? 0;
      const chaptersMatch =
        restoredChapter?.text === CHAPTER && restoredChapter.run === undefined;
      report.restore = {
        statuses: restoreStatuses,
        ownerSkillId: restored.ownerSkillId ?? null,
        versionNumbers,
        chaptersMatch,
        versionsMatch,
      };
      writeReport(report);
      expect(restoreStatuses).toEqual({
        chapter: "done",
        beats: "done",
        scenes: "done",
        dialogue: "done",
      });
      // The owner survives the restart, so the flow still belongs to its Skill.
      expect(report.restore.ownerSkillId).toBe(skill.id);
      expect(chaptersMatch).toBe(true);
      expect(versionsMatch).toBe(true);
      // A freshly launched window paints on demand, so the captured frame can lag
      // the checks above. The mode is asserted again and a pointer move plus a
      // short settle make the screenshot show the restored flow.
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
