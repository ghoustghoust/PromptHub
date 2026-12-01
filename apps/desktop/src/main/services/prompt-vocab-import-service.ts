import fs from "node:fs";
import path from "node:path";
import type Database from "@prompthub/db/adapter";
import { importPromptCraftLexicon } from "@prompthub/core";
import type { PromptVocabLexiconImportResult } from "@prompthub/shared/types";

const LEXICON_DIRECTORY = "lexicon";
const LEXICON_INDEX = "index.json";
/** Guards against loading an accidental multi-hundred-MB file into memory. */
const MAX_INDEX_BYTES = 64 * 1024 * 1024;

/**
 * Resolves a user-selected folder to an absolute directory. Relative paths are
 * rejected because the folder always comes from the native folder dialog.
 */
function resolveVocabularyFolder(folderPath: string): string {
  const cleaned = folderPath.replace(/\u0000/g, "").trim();
  if (!cleaned) throw new Error("A vocabulary folder is required");
  if (!path.isAbsolute(cleaned)) {
    throw new Error(`Vocabulary folder must be an absolute path: ${cleaned}`);
  }
  const root = path.resolve(cleaned);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Vocabulary folder is not a directory: ${root}`);
  }
  return root;
}

/**
 * Imports a vocabulary lexicon folder (`lexicon/index.json`) into the current
 * database. Only aggregate counts leave this function; file contents are never
 * returned or logged.
 */
export function importVocabularyFolder(
  db: Database.Database,
  folderPath: string,
): PromptVocabLexiconImportResult {
  const root = resolveVocabularyFolder(folderPath);
  const indexPath = path.join(root, LEXICON_DIRECTORY, LEXICON_INDEX);
  if (!fs.existsSync(indexPath) || !fs.statSync(indexPath).isFile()) {
    throw new Error(
      `Vocabulary lexicon is missing ${LEXICON_DIRECTORY}/${LEXICON_INDEX} in ${root}`,
    );
  }
  const size = fs.statSync(indexPath).size;
  if (size > MAX_INDEX_BYTES) {
    throw new Error(`Vocabulary lexicon index is too large (${size} bytes): ${indexPath}`);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`Vocabulary lexicon index is not valid JSON: ${reason}`);
  }
  return importPromptCraftLexicon(db, payload);
}