import { ipcMain } from "electron";
import { PromptCorpusDB } from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  PromptCorpusImportWithLinksResult,
  PromptCorpusListResult,
  PromptCorpusQuery,
  PromptCorpusStats,
  PromptKnowledgeIPCReply,
  PromptVocabLexiconImportResult,
} from "@prompthub/shared/types";
import { importCorpusFolder } from "../services/prompt-corpus-service";
import { importVocabularyFolder } from "../services/prompt-vocab-import-service";

/** Logs the full failure chain; IPC replies only carry the top-level message. */
function logOperationFailure(error: unknown): void {
  if (!(error instanceof Error)) {
    console.error("Prompt corpus IPC operation failed", String(error));
    return;
  }
  console.error("Prompt corpus IPC operation failed", error.stack ?? error.message);
  if (error.cause instanceof Error) {
    console.error("Caused by", error.cause.stack ?? error.cause.message);
  } else if (error.cause !== undefined) {
    console.error("Caused by", String(error.cause));
  }
}

async function reply<T>(
  operation: () => T | Promise<T>,
): Promise<PromptKnowledgeIPCReply<T>> {
  try {
    return { ok: true, data: await operation() };
  } catch (error) {
    logOperationFailure(error);
    return {
      ok: false,
      error: {
        code: "CORPUS_IPC_ERROR",
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

function optionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${key} must be a string`);
  return value;
}

function optionalNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${key} must be a number`);
  }
  return value;
}

function parseQuery(input: unknown): PromptCorpusQuery {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object") throw new Error("corpus query must be an object");
  const record = input as Record<string, unknown>;
  const query = optionalString(record, "query");
  const rating = optionalString(record, "rating");
  const sourceId = optionalString(record, "sourceId");
  const categoryPath = optionalString(record, "categoryPath");
  const limit = optionalNumber(record, "limit");
  const offset = optionalNumber(record, "offset");
  return {
    ...(query !== undefined ? { query } : {}),
    ...(rating !== undefined ? { rating } : {}),
    ...(sourceId !== undefined ? { sourceId } : {}),
    ...(categoryPath !== undefined ? { categoryPath } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(offset !== undefined ? { offset } : {}),
  };
}

function requiredFolderPath(input: unknown, label: string): string {
  if (!input || typeof input !== "object") throw new Error(`A ${label} folder is required`);
  const folderPath = (input as { folderPath?: unknown }).folderPath;
  if (typeof folderPath !== "string" || !folderPath.trim()) {
    throw new Error("folderPath is required");
  }
  return folderPath.trim();
}

export function registerPromptCorpusIPC(db: Database.Database): void {
  const corpus = new PromptCorpusDB(db);
  ipcMain.handle(IPC_CHANNELS.PROMPT_CORPUS_LIST, (_, input: unknown) =>
    reply<PromptCorpusListResult>(() => corpus.list(parseQuery(input))),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_CORPUS_STATS, () =>
    reply<PromptCorpusStats>(() => corpus.stats()),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_CORPUS_IMPORT, (_, input: unknown) =>
    reply<PromptCorpusImportWithLinksResult>(() =>
      importCorpusFolder(db, requiredFolderPath(input, "corpus")),
    ),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_VOCAB_IMPORT_LEXICON, (_, input: unknown) =>
    reply<PromptVocabLexiconImportResult>(() =>
      importVocabularyFolder(db, requiredFolderPath(input, "vocabulary")),
    ),
  );
}
