import fs from "node:fs";
import path from "node:path";
import { PromptCorpusDB, type PromptCorpusImportEntry } from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import { linkPromptCorpusTerms } from "@prompthub/core";
import type {
  PromptCorpusCharacterPrompt,
  PromptCorpusImportSkip,
  PromptCorpusImportWithLinksResult,
} from "@prompthub/shared/types";
import { describeJsonFailure } from "./json-parse-error";

interface ParsedPack {
  sourceId: string;
  sourceTitle: string;
  entries: PromptCorpusImportEntry[];
  skippedEntries: number;
}

export interface TermExamplesRequest {
  termId: string;
  limit: number;
}

const DEFAULT_TERM_EXAMPLES = 5;
const MAX_TERM_EXAMPLES = 20;
const MAX_CORPUS_PACK_BYTES = 64 * 1024 * 1024;

/** Validates the renderer request before touching the corpus tables. */
export function parseTermExamplesRequest(input: unknown): TermExamplesRequest {
  if (!input || typeof input !== "object") throw new Error("A term is required");
  const record = input as Record<string, unknown>;
  const rawTermId = record.termId;
  const termId =
    typeof rawTermId === "string" ? rawTermId.replace(/\u0000/g, "").trim() : "";
  if (!termId) throw new Error("termId is required");
  const rawLimit = record.limit;
  const requested =
    typeof rawLimit === "number" && Number.isFinite(rawLimit)
      ? Math.trunc(rawLimit)
      : DEFAULT_TERM_EXAMPLES;
  return {
    termId,
    limit: Math.min(MAX_TERM_EXAMPLES, Math.max(1, requested)),
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/\u0000/g, "").trim() : "";
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : undefined;
}

function characterPrompts(value: unknown): PromptCorpusCharacterPrompt[] {
  if (!Array.isArray(value)) return [];
  const out: PromptCorpusCharacterPrompt[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const prompt = text(record.prompt);
    if (!prompt) continue;
    const negative = text(record.negative);
    out.push({
      label: text(record.label),
      prompt,
      ...(negative ? { negative } : {}),
    });
  }
  return out;
}

function categoryPath(value: unknown): string {
  return Array.isArray(value)
    ? value.map(text).filter(Boolean).join("/")
    : "";
}

/** Reads one community pack; entries without a positive prompt are dropped. */
function parsePack(payload: unknown, file: string): ParsedPack | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  if (record.type !== "pack" || !Array.isArray(record.entries)) return null;
  const sourceId = text(record.id) || path.basename(file, ".json");
  const sourceTitle = text(record.title) || sourceId;
  const entries: PromptCorpusImportEntry[] = [];
  const seen = new Set<string>();
  let skippedEntries = 0;
  const rawEntries = record.entries as unknown[];
  rawEntries.forEach((raw, index) => {
    if (!raw || typeof raw !== "object") {
      skippedEntries += 1;
      return;
    }
    const entry = raw as Record<string, unknown>;
    const positive = text(entry.tags);
    if (!positive) {
      skippedEntries += 1;
      return;
    }
    const baseId = text(entry.id) || `entry-${index + 1}`;
    const entryId = seen.has(baseId) ? `${baseId}#${index + 1}` : baseId;
    seen.add(entryId);
    const serialTitle = text(entry.serialTitle);
    const width = positiveInt(entry.imageWidth);
    const height = positiveInt(entry.imageHeight);
    const imageName = text(entry.image);
    entries.push({
      entryId,
      title: text(entry.title) || serialTitle || entryId,
      positive,
      negative: text(entry.negative),
      rating: text(entry.rating),
      categoryPath: categoryPath(entry.path),
      ...(serialTitle ? { serialTitle } : {}),
      note: text(entry.note),
      characterPrompts: characterPrompts(entry.characterPrompts),
      ...(imageName ? { imageName } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
    });
  });
  return { sourceId, sourceTitle, entries, skippedEntries };
}

export function scanCorpusFolder(folderPath: string): {
  packs: ParsedPack[];
  skipped: PromptCorpusImportSkip[];
} {
  const root = path.resolve(folderPath);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Corpus folder is not a directory: ${root}`);
  }
  const packs: ParsedPack[] = [];
  const skipped: PromptCorpusImportSkip[] = [];
  for (const name of fs.readdirSync(root).sort()) {
    if (!name.toLowerCase().endsWith(".json")) continue;
    const file = path.join(root, name);
    const stats = fs.statSync(file);
    if (!stats.isFile()) continue;
    if (stats.size > MAX_CORPUS_PACK_BYTES) {
      skipped.push({
        file: name,
        reason: `file size ${stats.size} bytes exceeds the scan size limit ${MAX_CORPUS_PACK_BYTES}`,
      });
      continue;
    }
    try {
      const parsed = parsePack(JSON.parse(fs.readFileSync(file, "utf8")), file);
      if (!parsed) {
        skipped.push({ file: name, reason: "Not a prompt pack JSON" });
      } else if (parsed.entries.length === 0) {
        skipped.push({ file: name, reason: "No usable prompt entries" });
      } else {
        packs.push(parsed);
      }
    } catch (cause) {
      skipped.push({ file: name, reason: describeJsonFailure(cause) });
    }
  }
  return { packs, skipped };
}

/**
 * Imports every pack in a folder, then links the committed entries to stored
 * vocabulary. Each source replaces its previous rows, so re-running the whole
 * import (and the link pass it triggers) is idempotent. If linking fails the
 * entries stay committed and the error surfaces so the caller can retry.
 */
export function importCorpusFolder(
  db: Database.Database,
  folderPath: string,
): PromptCorpusImportWithLinksResult {
  const { packs, skipped } = scanCorpusFolder(folderPath);
  if (packs.length === 0) {
    throw new Error(`No prompt packs found in ${path.resolve(folderPath)}`);
  }
  const corpus = new PromptCorpusDB(db);
  const sources: PromptCorpusImportWithLinksResult["sources"] = [];
  let imported = 0;
  let skippedEntries = 0;
  for (const pack of packs) {
    const count = corpus.replaceSource(pack.sourceId, pack.sourceTitle, pack.entries);
    imported += count;
    skippedEntries += pack.skippedEntries;
    sources.push({
      sourceId: pack.sourceId,
      sourceTitle: pack.sourceTitle,
      count,
    });
  }
  try {
    return {
      imported,
      skippedEntries,
      sources,
      skipped,
      link: linkPromptCorpusTerms(db),
    };
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new Error(
      `Imported ${imported} corpus entries from ${sources.length} source(s), but term linking failed: ${reason}. Re-run the import to retry linking.`,
      { cause },
    );
  }
}
