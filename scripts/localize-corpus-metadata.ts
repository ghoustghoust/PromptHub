import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import type { LocalLlamaEngineConfig } from "@prompthub/shared/types";
import {
  buildInferServeArgs,
  buildLocalEngineEnv,
} from "../apps/desktop/src/main/services/local-llama-args";

/**
 * Localizes corpus metadata without exposing prompt/term text to the caller:
 *  - gives HF corpus rows extractive English titles instead of `HF #n`;
 *  - translates untranslated terms from corpus-derived vocabularies via the
 *    local Bonsai engine, resumable by re-running (only empty zh rows remain).
 * Logs aggregate counts only.
 */
const ROOT = path.resolve(__dirname, "..");
const DB_PATH =
  process.argv[2] ?? path.join(ROOT, ".userdata", "profile", "data", "prompthub.db");
const ENGINE_CONFIG =
  process.env.PROMPTHUB_ENGINE_CONFIG ??
  path.join(ROOT, ".userdata", "profile-ninfer", "config", "local-llama.json");
const BASE_URL = process.env.PROMPTHUB_ENGINE_URL ?? "http://127.0.0.1:8080";
const TERM_SOURCES = [
  "hf-photoreal-prompts",
  "portrait-prompt-atlas",
  "shuixian-prompts",
  "cys-portrait-prompts",
];
const BATCH_SIZE = 16;
const MAX_RETRIES = 2;
const LOG_DIR = path.join(ROOT, "outputs");
fs.mkdirSync(LOG_DIR, { recursive: true });
const STAMP = new Date().toISOString().replace(/[:.]/g, "-");
const ENGINE_LOG = path.join(LOG_DIR, `localize-bonsai-engine-${STAMP}.log`);

function log(message: string): void {
  console.log(`[localize] ${message}`);
}

function hfTitle(prompt: string): string {
  let text = prompt.replace(/\s+/g, " ").trim();
  text = text.replace(/^(capture|create|craft|generate|produce|render|make|write|paint|a|an|the)\s+/i, "");
  text = text.replace(
    /^(photorealistic|hyper-realistic|ultra-realistic|realistic|cinematic|editorial|digital)\s+(portrait|photograph|photo|image|shot)\s+(of|captures?|featuring)?\s*/i,
    "",
  );
  text = text.replace(/^in close-up,\s*/i, "");
  const firstSentence = text.split(/(?<=[.!?])\s+/)[0] ?? text;
  let title = firstSentence.replace(/[\s,;:]+$/, "").trim();
  if (title.length > 90) {
    const cut = title.slice(0, 90);
    const lastSpace = cut.lastIndexOf(" ");
    title = cut.slice(0, lastSpace > 40 ? lastSpace : 90).trim();
    title = `${title}…`;
  }
  if (!title) title = prompt.replace(/\s+/g, " ").trim().slice(0, 80);
  return title ? `${title[0].toUpperCase()}${title.slice(1)}` : "";
}

function backfillTitles(db: DatabaseSync): void {
  const rows = db
    .prepare("SELECT id, positive FROM prompt_corpus_entries WHERE source_id = ?")
    .all("hf-photoreal-prompts") as Array<{ id: string; positive: string }>;
  const update = db.prepare("UPDATE prompt_corpus_entries SET title = ? WHERE id = ?");
  let updated = 0;
  db.exec("BEGIN");
  try {
    for (const row of rows) {
      const title = hfTitle(row.positive);
      if (!title) continue;
      update.run(title, row.id);
      updated += 1;
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  log(`titles updated=${updated} total=${rows.length}`);
}

interface TermRow {
  id: string;
  en: string;
  category: string;
}

interface UniqueTerm {
  en: string;
  category: string;
}

function pendingTerms(db: DatabaseSync): UniqueTerm[] {
  const placeholders = TERM_SOURCES.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT id, en, category FROM prompt_terms
       WHERE source IN (${placeholders}) AND (zh IS NULL OR TRIM(zh) = '')`,
    )
    .all(...TERM_SOURCES) as unknown as TermRow[];
  const unique = new Map<string, UniqueTerm>();
  for (const row of rows) {
    const en = row.en.trim();
    if (!en) continue;
    const key = en.toLowerCase();
    if (!unique.has(key)) unique.set(key, { en, category: row.category });
  }
  return [...unique.values()];
}

async function waitForEngine(): Promise<boolean> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`${BASE_URL}/v1/models`, {
        signal: AbortSignal.timeout(2000),
      });
      if (response.ok) return true;
    } catch {
      // Engine is still loading; keep waiting.
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return false;
}

function parseTranslations(content: string): Map<number, string> | null {
  const start = content.indexOf("[");
  const end = content.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(content.slice(start, end + 1));
    if (!Array.isArray(parsed)) return null;
    const out = new Map<number, string>();
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const id = typeof record.id === "number" ? record.id : Number(record.id);
      const zh = typeof record.zh === "string" ? record.zh.trim() : "";
      if (Number.isInteger(id) && zh) out.set(id, zh);
    }
    return out.size > 0 ? out : null;
  } catch {
    return null;
  }
}

async function translateBatch(
  batch: UniqueTerm[],
  model: string,
): Promise<Map<number, string> | null> {
  const input = batch.map((term, index) => ({
    id: index,
    en: term.en,
    field: term.category,
  }));
  const response = await fetch(`${BASE_URL}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(180_000),
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: Math.max(600, batch.length * 60),
      stream: false,
      messages: [
        {
          role: "system",
          content:
            "You translate image-prompt vocabulary into concise Simplified Chinese. Keep technical tokens, artist handles, and untranslatable proper nouns unchanged. Output only a JSON array of {\"id\": number, \"zh\": string} in the same order. No Markdown, no explanations.",
        },
        {
          role: "user",
          content: JSON.stringify(input),
        },
      ],
    }),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content ?? "";
  return parseTranslations(content);
}

/** A whole batch can fail when one term breaks the JSON reply; split down to one. */
async function translateChunk(
  batch: UniqueTerm[],
  model: string,
  offset: number,
  failedTerms: { count: number },
): Promise<Map<number, string>> {
  let result: Map<number, string> | null = null;
  for (let attempt = 0; attempt <= MAX_RETRIES && !result; attempt += 1) {
    try {
      result = await translateBatch(batch, model);
    } catch {
      result = null;
    }
  }
  if (result) {
    return new Map([...result].map(([id, zh]) => [offset + id, zh]));
  }
  if (batch.length === 1) {
    failedTerms.count += 1;
    return new Map();
  }
  log(`chunk at ${offset} (${batch.length}) failed; splitting`);
  const mid = Math.ceil(batch.length / 2);
  const left = await translateChunk(batch.slice(0, mid), model, offset, failedTerms);
  const right = await translateChunk(batch.slice(mid), model, offset + mid, failedTerms);
  return new Map([...left, ...right]);
}

async function translateTerms(
  db: DatabaseSync,
  model: string,
): Promise<void> {
  const pending = pendingTerms(db);
  log(`terms pending unique=${pending.length}`);
  if (pending.length === 0) return;
  const update = db.prepare(
    `UPDATE prompt_terms SET zh = ?
     WHERE en = ? AND source IN (${TERM_SOURCES.map(() => "?").join(", ")})
       AND (zh IS NULL OR TRIM(zh) = '')`,
  );
  let translated = 0;
  const failedTerms = { count: 0 };
  for (let offset = 0; offset < pending.length; offset += BATCH_SIZE) {
    const batch = pending.slice(offset, offset + BATCH_SIZE);
    const result = await translateChunk(batch, model, offset, failedTerms);
    db.exec("BEGIN");
    try {
      batch.forEach((term, index) => {
        const zh = result.get(offset + index);
        if (!zh) return;
        update.run(zh, term.en, ...TERM_SOURCES);
        translated += 1;
      });
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    log(
      `progress ${Math.min(offset + BATCH_SIZE, pending.length)}/${pending.length} translated=${translated} failedTerms=${failedTerms.count}`,
    );
  }
  const remaining = pendingTerms(db).length;
  log(
    `translation done translated=${translated} remainingUnique=${remaining} failedTerms=${failedTerms.count}`,
  );
}

async function main(): Promise<void> {
  const db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA busy_timeout = 5000");
  let engine: ReturnType<typeof spawn> | null = null;
  try {
    backfillTitles(db);
    const pending = pendingTerms(db).length;
    if (pending === 0) {
      log("no pending terms; engine not started");
      return;
    }
    const config = JSON.parse(
      fs.readFileSync(ENGINE_CONFIG, "utf8"),
    ) as LocalLlamaEngineConfig;
    const logFd = fs.openSync(ENGINE_LOG, "a");
    engine = spawn(config.executablePath, buildInferServeArgs(config), {
      cwd: path.join(ROOT, "local-engine"),
      env: buildLocalEngineEnv(config),
      stdio: ["ignore", logFd, logFd],
      windowsHide: true,
    });
    log(`engine pid=${engine.pid ?? "?"} log=${ENGINE_LOG}`);
    const ready = await waitForEngine();
    if (!ready) {
      log("engine did not become ready; aborting translation");
      return;
    }
    log("engine ready");
    await translateTerms(db, config.inferModelId || "j27b");
  } finally {
    db.close();
    if (engine?.pid) {
      spawnSync("taskkill", ["/PID", String(engine.pid), "/T", "/F"], {
        stdio: "ignore",
      });
      log("engine stopped");
    }
  }
}

void main().catch((error: unknown) => {
  console.error("[localize] failed", error);
  process.exit(1);
});