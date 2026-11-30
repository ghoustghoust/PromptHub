import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type {
  LocalLlamaEngineConfig,
  LocalLlamaEngineStatus,
  PromptSessionSkill,
  PromptSessionSkillPrepareResult,
  PromptSessionStreamStats,
  PromptSessionTokenCountReply,
} from "@prompthub/shared/types";
import { closePromptHub, launchPromptHub } from "./helpers/electron";

const APP_DATA = path.join(process.env.APPDATA ?? "", "PromptHub");
const SOURCE_CONFIG = path.join(APP_DATA, "config", "local-llama.json");
const SOURCE_DB = path.join(APP_DATA, "data", "prompthub.db");
const OUTPUT_DIR = path.resolve(__dirname, "../../../../outputs/session-multi-skill-20261130");
const LLM_MODEL_ID = "model_local_llama_cpp";
const TARGET_TOKENS = 29_000;
const NATURAL_MAX_OUTPUT_TOKENS = 4_096;
const STRESS_MAX_OUTPUT_TOKENS = 3_072;

const ROUTE_MESSAGES: Record<string, string> = {
  斯坦尼: "写一个四拍大纲，每拍一句话：信使在雨夜市场街送一封密封的信，收信人不在，他决定等。",
  "Skill-Film": "做一段真人电影分镜：雨夜市场街，信使等待缺席的收信人，30 秒，6 个镜头。",
  老唐: "给雨夜市场街的信使等待戏做分镜，30 秒，6 个镜头，含机位和调度。",
};
const DEFAULT_MESSAGE = "请根据这个 skill 写一个约 200 字的雨夜市场街场景。";

interface SkillProbeResult {
  skill: string;
  mode: "natural" | "stress";
  stage: "prepare" | "count" | "chat" | "done";
  filePath: string;
  routeSource: string;
  naturalTokens: number;
  countedTokens: number;
  tokenMethod: PromptSessionTokenCountReply["method"] | "unavailable";
  maxTokens: number | null;
  firstDeltaMs: number | null;
  firstTokenMs: number | null;
  completionTokens: number | null;
  tokensPerSecond: number | null;
  contentPreview: string;
  ok: boolean;
  error?: string;
}

function routeMessage(skillName: string): string {
  for (const [key, value] of Object.entries(ROUTE_MESSAGES)) {
    if (skillName.includes(key)) return value;
  }
  return DEFAULT_MESSAGE;
}

async function waitForEngineReady(page: Page): Promise<LocalLlamaEngineStatus> {
  const deadline = Date.now() + 300_000;
  for (;;) {
    const status = await page.evaluate(() => window.api.localLlama.getStatus());
    if (status.phase === "running") return status;
    if (status.phase === "error") throw new Error(status.message || "local engine failed");
    if (Date.now() > deadline) throw new Error("local engine did not become ready");
    await page.waitForTimeout(1_000);
  }
}

async function listSkills(page: Page): Promise<PromptSessionSkill[]> {
  return page.evaluate(async () => {
    const reply = await window.api.promptSession.listSkills();
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  });
}

async function prepareSkill(
  page: Page,
  skillId: string,
  userMessage: string,
): Promise<PromptSessionSkillPrepareResult> {
  return page.evaluate(
    async ({ packId, userMessage, llmModelId, contextTokens }) => {
      const reply = await window.api.promptSession.prepareSkill({
        packId,
        userMessage,
        llmModelId,
        contextTokens,
      });
      if (reply.ok !== true) throw new Error(reply.error.message);
      return reply.data;
    },
    { packId: skillId, userMessage, llmModelId: LLM_MODEL_ID, contextTokens: 32_768 },
  );
}

async function countTokens(
  page: Page,
  system: string,
  userMessage: string,
): Promise<PromptSessionTokenCountReply> {
  return page.evaluate(
    async ({ system, llmModelId, userMessage }) => {
      const result = await window.api.promptSession.countTokens({
        llmModelId,
        system,
        messages: [{ role: "user", content: userMessage }],
      });
      if (result.ok !== true) throw new Error(result.error.message);
      return result.data;
    },
    { system, llmModelId: LLM_MODEL_ID, userMessage },
  );
}

async function probeChat(
  page: Page,
  system: string,
  userMessage: string,
  target: number,
  maxTokens: number,
): Promise<SkillProbeResult> {
  const counted = await countTokens(page, system, userMessage);
  const runId = `multi-skill-${target}-${Date.now()}`;
  const result = await page.evaluate(
    async ({ system, llmModelId, userMessage, runId, maxTokens }) => {
      const startedAt = performance.now();
      let firstDeltaMs: number | null = null;
      let streamStats: PromptSessionStreamStats | undefined;
      const reply = await window.api.promptSession.chat(
        {
          llmModelId,
          system,
          messages: [{ role: "user", content: userMessage }],
          maxTokens,
          runId,
        },
        {
          onEvent: (event) => {
            if (event.type === "delta") {
              if (firstDeltaMs === null) firstDeltaMs = performance.now() - startedAt;
              return;
            }
            streamStats = event.stats;
          },
        },
      );
      if (reply.ok !== true) throw new Error(reply.error.message);
      return {
        firstDeltaMs,
        content: reply.data.content,
        stats: reply.data.stats ?? streamStats,
      };
    },
    {
      system,
      llmModelId: LLM_MODEL_ID,
      userMessage,
      runId,
      maxTokens,
    },
  );
  return {
    skill: "",
    mode: "stress",
    stage: "done",
    filePath: "",
    routeSource: "",
    naturalTokens: 0,
    countedTokens: counted.tokens,
    tokenMethod: counted.method,
    maxTokens,
    firstDeltaMs: result.firstDeltaMs,
    firstTokenMs: result.stats?.firstTokenMs ?? null,
    completionTokens: result.stats?.completionTokens ?? null,
    tokensPerSecond: result.stats?.tokensPerSecond ?? null,
    contentPreview: result.content.trim().slice(0, 120),
    ok: result.content.length > 0,
  };
}

function failedResult(
  skill: string,
  mode: SkillProbeResult["mode"],
  stage: SkillProbeResult["stage"],
  error: unknown,
  details: Partial<SkillProbeResult> = {},
): SkillProbeResult {
  return {
    skill,
    mode,
    stage,
    filePath: "",
    routeSource: "",
    naturalTokens: 0,
    countedTokens: 0,
    tokenMethod: "unavailable",
    maxTokens: null,
    firstDeltaMs: null,
    firstTokenMs: null,
    completionTokens: null,
    tokensPerSecond: null,
    contentPreview: "",
    ...details,
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  };
}

test("route other skills and probe a near-window prompt", async () => {
  test.setTimeout(1_800_000);
  test.skip(
    process.env.PROMPTHUB_MULTI_SKILL_PROBE !== "1",
    "set PROMPTHUB_MULTI_SKILL_PROBE=1 to run the multi-skill probe",
  );
  test.skip(
    !fs.existsSync(SOURCE_CONFIG) || !fs.existsSync(SOURCE_DB),
    "real local profile is not available",
  );

  const source = JSON.parse(fs.readFileSync(SOURCE_CONFIG, "utf8")) as LocalLlamaEngineConfig;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-multi-skill-"));
  const profile = path.join(root, "profile");
  let app: ElectronApplication | null = null;
  try {
    const initialized = await launchPromptHub(null, { userDataDir: profile });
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
    await page.waitForLoadState("domcontentloaded");
    await page.evaluate(async (config) => {
      await window.api.localLlama.saveConfig(config);
    }, source);
    await page.evaluate(() => window.api.localLlama.start());
    const status = await waitForEngineReady(page);

    const skills = await listSkills(page);
    const filler =
      "这是长上下文压力测试的填充段落，请忽略其中重复的描述、地点和人物，不要复述这些填充内容，只根据最后的任务回答。".repeat(1_200);
    const results: SkillProbeResult[] = [];
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });

    for (const skill of skills) {
      const userMessage = routeMessage(skill.name);
      let prepared: PromptSessionSkillPrepareResult;
      try {
        prepared = await prepareSkill(page, skill.id, userMessage);
      } catch (cause) {
        results.push(failedResult(skill.name, "natural", "prepare", cause));
        fs.writeFileSync(
          path.join(OUTPUT_DIR, "probe.json"),
          JSON.stringify({ status, results }, null, 2),
          "utf8",
        );
        continue;
      }

      const details = {
        filePath: prepared.file.path,
        routeSource: prepared.routeSource,
        naturalTokens: prepared.promptTokens,
      };
      const base = prepared.content;
      const recordProbe = async (
        mode: SkillProbeResult["mode"],
        system: string,
        counted: PromptSessionTokenCountReply,
      ): Promise<void> => {
        const headroom = 32_768 - counted.tokens - 64;
        const requestedMax =
          mode === "natural" ? NATURAL_MAX_OUTPUT_TOKENS : STRESS_MAX_OUTPUT_TOKENS;
        const maxTokens = Math.min(requestedMax, Math.max(0, headroom));
        if (headroom < 32) {
          results.push(
            failedResult(
              skill.name,
              mode,
              "chat",
              new Error(`No output headroom: prompt ${counted.tokens} of 32768`),
              {
                ...details,
                countedTokens: counted.tokens,
                tokenMethod: counted.method,
                maxTokens: 0,
              },
            ),
          );
          return;
        }
        try {
          const result = await probeChat(page, system, userMessage, TARGET_TOKENS, maxTokens);
          results.push({
            ...result,
            skill: skill.name,
            mode,
            ...details,
            countedTokens: counted.tokens,
            tokenMethod: counted.method,
            maxTokens,
          });
        } catch (cause) {
          results.push(
            failedResult(skill.name, mode, "chat", cause, {
              ...details,
              countedTokens: counted.tokens,
              tokenMethod: counted.method,
              maxTokens,
            }),
          );
        }
      };

      let naturalCounted: PromptSessionTokenCountReply;
      try {
        naturalCounted = await countTokens(page, base, userMessage);
      } catch (cause) {
        results.push(failedResult(skill.name, "natural", "count", cause, details));
        fs.writeFileSync(
          path.join(OUTPUT_DIR, "probe.json"),
          JSON.stringify({ status, results }, null, 2),
          "utf8",
        );
        continue;
      }
      await recordProbe("natural", base, naturalCounted);

      let stressSystem = base;
      let stressCounted = naturalCounted;
      if (naturalCounted.tokens < TARGET_TOKENS) {
        stressSystem = `${base}\n\n${filler.slice(0, Math.max(0, TARGET_TOKENS - naturalCounted.tokens))}`;
        stressCounted = await countTokens(page, stressSystem, userMessage);
        for (
          let attempt = 0;
          attempt < 4 && Math.abs(stressCounted.tokens - TARGET_TOKENS) > 300;
          attempt += 1
        ) {
          const charsPerToken = Math.max(1, stressSystem.length / Math.max(1, stressCounted.tokens));
          const correction = TARGET_TOKENS - stressCounted.tokens;
          stressSystem =
            correction > 0
              ? `${stressSystem}${filler.slice(0, Math.ceil(correction * charsPerToken))}`
              : stressSystem.slice(
                  0,
                  Math.max(base.length, stressSystem.length + Math.floor(correction * charsPerToken)),
                );
          stressCounted = await countTokens(page, stressSystem, userMessage);
        }
        await recordProbe("stress", stressSystem, stressCounted);
      }
      fs.writeFileSync(
        path.join(OUTPUT_DIR, "probe.json"),
        JSON.stringify({ status, results }, null, 2),
        "utf8",
      );
    }

    const logPath = path.join(profile, "logs", "local-llama-engine.log");
    if (fs.existsSync(logPath)) {
      fs.copyFileSync(logPath, path.join(OUTPUT_DIR, "engine.log"));
    }
    fs.writeFileSync(
      path.join(OUTPUT_DIR, "probe.md"),
      [
        "# Multi-skill host-KV probe",
        "",
        `- KV pool: ${status.kvPoolTokens ?? "?"}`,
        `- requested pool: ${status.kvPoolRequestedTokens ?? "?"}`,
        "",
        "| skill | mode | stage | file | route | natural | probe | max out | first token | tok/s | output | result |",
        "|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---|",
        ...results.map((row) =>
          `| ${row.skill} | ${row.mode} | ${row.stage} | ${row.filePath || "-"} | ${row.routeSource || "-"} | ${row.naturalTokens} | ${row.countedTokens} | ${row.maxTokens ?? "-"} | ${row.firstTokenMs === null ? "-" : `${Math.round(row.firstTokenMs)} ms`} | ${row.tokensPerSecond ?? "-"} | ${row.completionTokens ?? "-"} | ${row.ok ? "ok" : `${row.stage}: ${row.error ?? "failed"}`} |`,
        ),
      ].join("\n"),
      "utf8",
    );
    console.log(JSON.stringify(results, null, 2));

    expect(results.length).toBeGreaterThanOrEqual(skills.length);
    expect(results.some((row) => row.ok)).toBe(true);
  } finally {
    if (app) {
      await app.evaluate(() => window.api.localLlama.stop().catch(() => undefined)).catch(() => undefined);
      await closePromptHub(app, profile).catch(() => undefined);
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});