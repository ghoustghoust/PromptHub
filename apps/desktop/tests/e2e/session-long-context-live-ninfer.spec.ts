import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type {
  LocalLlamaEngineConfig,
  LocalLlamaEngineStatus,
  PromptSessionSkill,
  PromptSessionStreamStats,
  PromptSessionTokenCountReply,
} from "@prompthub/shared/types";
import { closePromptHub, launchPromptHub } from "./helpers/electron";

const APP_DATA = path.join(process.env.APPDATA ?? "", "PromptHub");
const SOURCE_CONFIG = path.join(APP_DATA, "config", "local-llama.json");
const SOURCE_DB = path.join(APP_DATA, "data", "prompthub.db");
const OUTPUT_DIR = path.resolve(__dirname, "../../../../outputs/session-long-context-20261130");
const LLM_MODEL_ID = "model_local_llama_cpp";
const USER_MESSAGE = "请用约 200 字中文写一个雨夜市场街的场景，只写正文，不要解释。";
const TARGETS = [11_000, 16_000, 24_000, 30_000] as const;

interface SkillSource {
  skill: PromptSessionSkill;
  filePath: string;
}

interface ProbeResult {
  target: number;
  countedTokens: number;
  tokenMethod: PromptSessionTokenCountReply["method"] | "unavailable";
  ok: boolean;
  firstDeltaMs: number | null;
  firstTokenMs: number | null;
  wallMs: number;
  completionTokens: number | null;
  tokensPerSecond: number | null;
  contentPreview: string;
  error?: string;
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

async function resolveSkill(page: Page): Promise<SkillSource> {
  return page.evaluate(async () => {
    const skills = await window.api.promptSession.listSkills();
    if (skills.ok !== true) throw new Error(skills.error.message);
    const skill =
      skills.data.find((candidate) => candidate.name.includes("斯坦尼")) ?? skills.data[0];
    if (!skill) throw new Error("no registered skill");
    const card = await window.api.promptSession.skillCard(skill.id);
    if (card.ok !== true) throw new Error(card.error.message);
    const file =
      card.data.files.find((candidate) => candidate.path === "剧本篇.md") ??
      [...card.data.files].sort((left, right) => right.tokens - left.tokens)[0];
    if (!file) throw new Error("skill has no Markdown files");
    return { skill, filePath: file.path };
  });
}

async function countTokens(page: Page, system: string): Promise<PromptSessionTokenCountReply> {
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
    { system, llmModelId: LLM_MODEL_ID, userMessage: USER_MESSAGE },
  );
}

async function probeChat(page: Page, system: string, target: number): Promise<ProbeResult> {
  const counted = await countTokens(page, system);
  const runId = `long-context-${target}-${Date.now()}`;
  const result = await page.evaluate(
    async ({ system, llmModelId, userMessage, runId }) => {
      const startedAt = performance.now();
      let firstDeltaMs: number | null = null;
      let streamStats: PromptSessionStreamStats | undefined;
      const reply = await window.api.promptSession.chat(
        {
          llmModelId,
          system,
          messages: [{ role: "user", content: userMessage }],
          maxTokens: 320,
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
        wallMs: performance.now() - startedAt,
        content: reply.data.content,
        stats: reply.data.stats ?? streamStats,
      };
    },
    { system, llmModelId: LLM_MODEL_ID, userMessage: USER_MESSAGE, runId },
  );
  return {
    target,
    countedTokens: counted.tokens,
    tokenMethod: counted.method,
    ok: result.content.length > 0,
    firstDeltaMs: result.firstDeltaMs,
    firstTokenMs: result.stats?.firstTokenMs ?? null,
    wallMs: Math.round(result.wallMs),
    completionTokens: result.stats?.completionTokens ?? null,
    tokensPerSecond: result.stats?.tokensPerSecond ?? null,
    contentPreview: result.content.trim().slice(0, 120),
  };
}

function failedResult(target: number, error: unknown): ProbeResult {
  return {
    target,
    countedTokens: 0,
    tokenMethod: "unavailable",
    ok: false,
    firstDeltaMs: null,
    firstTokenMs: null,
    wallMs: 0,
    completionTokens: null,
    tokensPerSecond: null,
    contentPreview: "",
    error: error instanceof Error ? error.message : String(error),
  };
}

test("probe local host-KV long context at 11K, 16K, 24K and 30K", async () => {
  test.setTimeout(1_500_000);
  test.skip(
    process.env.PROMPTHUB_LONG_CONTEXT_PROBE !== "1",
    "set PROMPTHUB_LONG_CONTEXT_PROBE=1 to run the long-context probe",
  );
  test.skip(
    !fs.existsSync(SOURCE_CONFIG) || !fs.existsSync(SOURCE_DB),
    "real local profile is not available",
  );

  const source = JSON.parse(fs.readFileSync(SOURCE_CONFIG, "utf8")) as LocalLlamaEngineConfig;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-long-context-"));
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

    const skill = await resolveSkill(page);
    const skillPath = path.join(skill.skill.sourcePath, skill.filePath);
    if (!fs.existsSync(skillPath)) throw new Error(`skill file missing: ${skillPath}`);
    const skillContent = fs.readFileSync(skillPath, "utf8").replace(/^\uFEFF/, "");
    const base = `${skillContent}\n\n以下为长上下文性能探针，请只完成最后一句任务。`;
    const filler =
      "这是长上下文压力测试的填充段落，请忽略其中重复的描述、地点和人物，不要复述这些填充内容，只根据最后的任务回答。".repeat(1_200);
    const results: ProbeResult[] = [];
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });

    for (const target of TARGETS) {
      try {
        const targetSystemTokens = Math.max(0, target - 24);
        const initialChars = Math.max(0, targetSystemTokens - base.length);
        let system = `${base}\n\n${filler.slice(0, initialChars)}`;
        let counted = await countTokens(page, system);
        for (let attempt = 0; attempt < 4 && Math.abs(counted.tokens - targetSystemTokens) > 250; attempt += 1) {
          const charsPerToken = Math.max(1, system.length / Math.max(1, counted.tokens));
          const correction = targetSystemTokens - counted.tokens;
          system =
            correction > 0
              ? `${system}${filler.slice(0, Math.ceil(correction * charsPerToken))}`
              : system.slice(
                  0,
                  Math.max(base.length, system.length + Math.floor(correction * charsPerToken)),
                );
          counted = await countTokens(page, system);
        }
        const result = await probeChat(page, system, target);
        results.push({ ...result, countedTokens: counted.tokens, tokenMethod: counted.method });
      } catch (cause) {
        results.push(failedResult(target, cause));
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
        "# Local host-KV long-context probe",
        "",
        `- KV pool: ${status.kvPoolTokens ?? "?"}`,
        `- requested pool: ${status.kvPoolRequestedTokens ?? "?"}`,
        `- GPU: ${status.onGpu === null ? "unknown" : status.onGpu ? "yes" : "no"}`,
        "",
        "| target | counted | method | first delta | first token | tok/s | output | result |",
        "|---:|---:|---|---:|---:|---:|---:|---|",
        ...results.map((row) =>
          `| ${row.target} | ${row.countedTokens} | ${row.tokenMethod} | ${row.firstDeltaMs === null ? "-" : `${Math.round(row.firstDeltaMs)} ms`} | ${row.firstTokenMs === null ? "-" : `${Math.round(row.firstTokenMs)} ms`} | ${row.tokensPerSecond ?? "-"} | ${row.completionTokens ?? "-"} | ${row.ok ? "ok" : row.error ?? "failed"} |`,
        ),
      ].join("\n"),
      "utf8",
    );
    console.log(JSON.stringify(results, null, 2));

    expect(results).toHaveLength(TARGETS.length);
    expect(results[0]?.ok).toBe(true);
  } finally {
    if (app) {
      await app.evaluate(() => window.api.localLlama.stop().catch(() => undefined)).catch(() => undefined);
      await closePromptHub(app, profile).catch(() => undefined);
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});