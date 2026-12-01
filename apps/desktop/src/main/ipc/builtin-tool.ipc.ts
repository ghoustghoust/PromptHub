import { ipcMain } from "electron";
import { PromptCorpusDB } from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type { BuiltinToolRunResult } from "@prompthub/shared/types";
import { runBuiltinTool } from "../services/builtin-tool-service";

function invalidRequest(message: string): BuiltinToolRunResult {
  return { ok: false, error: { code: "INVALID_INPUT", message } };
}

/**
 * Dispatches declared built-in tools; the renderer never imports tool logic and
 * every request is validated against the registry's schema before execution.
 */
export function registerBuiltinToolIPC(db: Database.Database): void {
  const deps = { corpus: new PromptCorpusDB(db) };
  ipcMain.handle(
    IPC_CHANNELS.BUILTIN_TOOL_RUN,
    (_event, input: unknown): BuiltinToolRunResult => {
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        return invalidRequest("Built-in tool request must be an object");
      }
      const record = input as Record<string, unknown>;
      const id = record.id;
      if (typeof id !== "string" || !id.trim()) {
        return invalidRequest("Built-in tool request needs an id");
      }
      return runBuiltinTool(id.trim(), record.input, deps);
    },
  );
}