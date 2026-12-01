import { ipcMain } from "electron";
import { PromptCorpusDB } from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  PromptCorpusEntry,
  PromptCorpusImportResult,
  PromptCorpusListResult,
  PromptCorpusQuery,
  PromptCorpusStats,
  PromptKnowledgeIPCReply,
} from "@prompthub/shared/types";
import {
  importCorpusFolder,
  parseTermExamplesRequest,
} from "../services/prompt-corpus-service";

async function reply<T>(
  operation: () => T | Promise<T>,
): Promise<PromptKnowledgeIPCReply<T>> {
  try {
    return { ok: true, data: await operation() };
  } catch (error) {
    console.error("Prompt corpus IPC operation failed", error);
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

export function registerPromptCorpusIPC(db: Database.Database): void {
  const corpus = new PromptCorpusDB(db);
  ipcMain.handle(IPC_CHANNELS.PROMPT_CORPUS_LIST, (_, input: unknown) =>
    reply<PromptCorpusListResult>(() => corpus.list(parseQuery(input))),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_CORPUS_STATS, () =>
    reply<PromptCorpusStats>(() => corpus.stats()),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_CORPUS_IMPORT, (_, input: unknown) =>
    reply<PromptCorpusImportResult>(() => {
      if (!input || typeof input !== "object") throw new Error("A corpus folder is required");
      const folderPath = (input as { folderPath?: unknown }).folderPath;
      if (typeof folderPath !== "string" || !folderPath.trim()) {
        throw new Error("folderPath is required");
      }
      return importCorpusFolder(corpus, folderPath.trim());
    }),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_CORPUS_TERM_EXAMPLES, (_, input: unknown) =>
    reply<PromptCorpusEntry[]>(() => {
      const request = parseTermExamplesRequest(input);
      return corpus.examplesForTerm(request.termId, request.limit);
    }),
  );
}