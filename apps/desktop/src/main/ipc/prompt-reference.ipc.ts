import { ipcMain } from "electron";
import { PromptReferenceDB } from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  PromptKnowledgeIPCReply,
  PromptReferenceImportCommitResult,
  PromptReferenceImportPreview,
  PromptReferenceItem,
} from "@prompthub/shared/types";
import {
  commitReferenceImport,
  previewReferenceLibrary,
} from "../services/prompt-reference-service";
import { materializeReferenceThumbnail } from "../services/reference-thumbnail-service";

async function reply<T>(
  operation: () => T | Promise<T>,
): Promise<PromptKnowledgeIPCReply<T>> {
  try {
    return { ok: true, data: await operation() };
  } catch (error) {
    console.error("Prompt reference IPC operation failed", error);
    return {
      ok: false,
      error: {
        code: "REFERENCE_IPC_ERROR",
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export function registerPromptReferenceIPC(db: Database.Database): void {
  const references = new PromptReferenceDB(db);
  ipcMain.handle(IPC_CHANNELS.PROMPT_REFERENCE_LIST, () =>
    reply<PromptReferenceItem[]>(() => references.list()),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_REFERENCE_REMOVE, (_, input: unknown) =>
    reply<{ removed: boolean }>(() => {
      if (typeof input !== "string" || !input.trim()) throw new Error("reference id is required");
      return { removed: references.remove(input.trim()) };
    }),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_REFERENCE_PREVIEW, (_, input: unknown) =>
    reply<PromptReferenceImportPreview>(() => {
      if (!input || typeof input !== "object") throw new Error("A reference root is required");
      const rootPath = (input as { rootPath?: unknown }).rootPath;
      if (typeof rootPath !== "string" || !rootPath.trim()) throw new Error("rootPath is required");
      return previewReferenceLibrary(rootPath.trim());
    }),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_REFERENCE_COMMIT, (_, input: unknown) =>
    reply<PromptReferenceImportCommitResult>(() => {
      if (!input || typeof input !== "object") throw new Error("A reference preview is required");
      const preview = (input as { preview?: unknown }).preview;
      if (
        !preview ||
        typeof preview !== "object" ||
        !Array.isArray((preview as { items?: unknown }).items)
      ) {
        throw new Error("A valid reference preview is required");
      }
      return commitReferenceImport(references, preview as PromptReferenceImportPreview, {
        materializeThumbnail: materializeReferenceThumbnail,
      });
    }),
  );
}