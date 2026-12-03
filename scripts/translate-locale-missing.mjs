#!/usr/bin/env node
/**
 * Fills missing locale keys from the English source using the local NInfer
 * engine at http://127.0.0.1:8080. It is resumable: each locale file is
 * rewritten after a batch, so an interrupted run continues from the remaining
 * keys. Only aggregate counts are printed; UI copy never goes to the console.
 *
 * Run the local engine first (app settings or the bundled launcher). Stop a
 * run by creating <os.tmpdir()>/prompthub-locale-translations.stop.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCALES = path.join(ROOT, "apps", "desktop", "src", "renderer", "i18n", "locales");
const ENDPOINT = "http://127.0.0.1:8080/v1/chat/completions";
const MODEL = "j27b";
const BATCH_SIZE = 50;
const STOP_FILE = path.join(os.tmpdir(), "prompthub-locale-translations.stop");

const LANGUAGES = {
  "zh-TW": "Traditional Chinese used in Taiwan software interfaces",
  ja: "Japanese software interface language",
  fr: "French software interface language",
  de: "German software interface language",
  es: "Spanish software interface language",
};

function flatten(value, prefix = "") {
  const rows = [];
  for (const [key, entry] of Object.entries(value)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      rows.push(...flatten(entry, full));
    } else if (typeof entry === "string") {
      rows.push([full, entry]);
    }
  }
  return rows;
}

function setPath(target, key, value) {
  const parts = key.split(".");
  let node = target;
  for (const part of parts.slice(0, -1)) {
    if (!node[part] || typeof node[part] !== "object") node[part] = {};
    node = node[part];
  }
  node[parts[parts.length - 1]] = value;
}

function placeholders(text) {
  return (text.match(/\{\{[^}]+\}\}/g) ?? []).sort();
}

function validTranslation(source, translated) {
  if (typeof translated !== "string" || !translated.trim()) return false;
  return JSON.stringify(placeholders(source)) === JSON.stringify(placeholders(translated));
}

function parseObject(text) {
  const cleaned = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("translation reply is not a JSON object");
  return JSON.parse(cleaned.slice(start, end + 1));
}

async function requestTranslations(language, entries) {
  const system = [
    "You are a professional software localization translator.",
    `Translate UI strings from English to ${language}.`,
    "Return only a JSON object with exactly the same keys and string values.",
    "Keep placeholders such as {{count}} and {{message}} unchanged.",
    "Keep product names and code tokens unchanged: PromptHub, NInfer, MOSS, Krea 2, H3, LoRA, SKILL.md.",
    "Use concise natural interface language, not literal word-for-word translation.",
    "Do not add explanations, markdown fences, or extra keys.",
  ].join("\n");
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content: JSON.stringify(Object.fromEntries(entries)) },
      ],
      temperature: 0.2,
      max_tokens: 4096,
      response_format: { type: "json_object" },
    }),
  });
  if (!response.ok) {
    throw new Error(`local translation request failed: HTTP ${response.status}`);
  }
  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("local translation reply was empty");
  }
  return parseObject(content);
}

function writeLocale(locale, value) {
  const target = path.join(LOCALES, `${locale}.json`);
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, target);
}

function shouldStop() {
  return fs.existsSync(STOP_FILE);
}

async function translateLocale(locale, language, english) {
  const target = path.join(LOCALES, `${locale}.json`);
  const current = JSON.parse(fs.readFileSync(target, "utf8"));
  const present = new Set(flatten(current).map(([key]) => key));
  let missing = [...english.keys()].filter((key) => !present.has(key));
  console.log(`[locale] ${locale}: ${missing.length} missing key(s)`);
  let translated = 0;
  let failed = 0;

  for (let offset = 0; offset < missing.length; offset += BATCH_SIZE) {
    if (shouldStop()) {
      console.log(`[locale] ${locale}: stop requested, ${translated} translated`);
      return { translated, failed, stopped: true };
    }
    const chunk = missing.slice(offset, offset + BATCH_SIZE);
    const entries = chunk.map((key) => [key, english.get(key)]);
    let reply;
    try {
      reply = await requestTranslations(language, entries);
    } catch (error) {
      console.error(`[locale] ${locale}: batch failed (${error instanceof Error ? error.message : error})`);
      reply = {};
    }
    const retry = [];
    for (const [key, source] of entries) {
      if (validTranslation(source, reply[key])) {
        setPath(current, key, reply[key]);
        translated += 1;
      } else {
        retry.push([key, source]);
      }
    }
    // A malformed batch is retried one key at a time before it is skipped.
    for (const [key, source] of retry) {
      try {
        const single = await requestTranslations(language, [[key, source]]);
        if (validTranslation(source, single[key])) {
          setPath(current, key, single[key]);
          translated += 1;
          continue;
        }
      } catch {
        // Fall through to the failed count; the key stays missing.
      }
      failed += 1;
    }
    writeLocale(locale, current);
    console.log(`[locale] ${locale}: ${Math.min(offset + BATCH_SIZE, missing.length)}/${missing.length} processed`);
  }

  return { translated, failed, stopped: false };
}

async function main() {
  const english = new Map(flatten(JSON.parse(fs.readFileSync(path.join(LOCALES, "en.json"), "utf8"))));
  for (const [locale, language] of Object.entries(LANGUAGES)) {
    await translateLocale(locale, language, english);
  }
  console.log("[locale] finished");
}

main().catch((error) => {
  console.error("[locale] translation run failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});