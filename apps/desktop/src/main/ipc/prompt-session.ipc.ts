import { dialog, ipcMain } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { PromptKnowledgeDB, PromptScriptFlowDB, PromptSessionDB } from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  PromptFlow,
  PromptFlowTemplate,
  PromptSessionChatReply,
  PromptSessionChatRequest,
  PromptSessionChatStreamEnvelope,
  PromptSessionExportResult,
  PromptSessionIPCReply,
  PromptSessionRecord,
  PromptSessionRouteSnapshot,
  PromptSessionSaveRequest,
  PromptSessionSkill,
  PromptSessionSkillCard,
  PromptSessionSkillFileContent,
  PromptSessionSkillPrepareRequest,
  PromptSessionSkillPrepareResult,
  PromptSessionStoredMessage,
  PromptSessionSummary,
  PromptSessionTermSnapshot,
  PromptSessionTokenCountReply,
  PromptSessionTokenCountRequest,
} from "@prompthub/shared/types";
import {
  MAX_CONTEXT_TOKENS,
  MIN_CONTEXT_TOKENS,
} from "@prompthub/shared/utils/context-tiers";
import { parseSessionAttachments } from "@prompthub/shared/utils/session-attachments";
import {
  buildSessionMarkdown,
  countSessionPromptTokens,
  listSessionSkills,
  prepareSessionSkill,
  readSessionSkillCard,
  readSessionSkillFile,
  sendSessionChat,
} from "../services/prompt-session-service";
import {
  SessionFlowOwnerConflictError,
  bindSessionFlowOwner,
  deleteSessionFlow,
  getSessionFlow,
  moveSessionFlow,
  saveSessionFlow,
  transferSessionFlowOwner,
} from "../services/prompt-session-flow-service";
import { readSessionFlowTemplate } from "../services/session-flow-template-service";

const SESSION_IPC_FAILURE_CODE = "PROMPT_SESSION_IPC_ERROR";

/**
 * The reply code names failures the renderer reacts to specifically; every
 * other failure keeps the one generic session code.
 */
function replyCodeOf(error: unknown): string {
  return error instanceof SessionFlowOwnerConflictError
    ? error.code
    : SESSION_IPC_FAILURE_CODE;
}

async function reply<T>(
  operation: () => T | Promise<T>,
): Promise<PromptSessionIPCReply<T>> {
  try {
    return { ok: true, data: await operation() };
  } catch (error) {
    console.error("Prompt session IPC operation failed", error);
    return {
      ok: false,
      error: {
        code: replyCodeOf(error),
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

function packIdOf(input: unknown): string {
  const packId = input && typeof input === "object" && typeof (input as { packId?: unknown }).packId === "string"
    ? (input as { packId: string }).packId.trim()
    : "";
  if (!packId) throw new Error("packId is required");
  return packId;
}

function prepareRequestOf(input: unknown): PromptSessionSkillPrepareRequest {
  if (!input || typeof input !== "object") throw new Error("A prepare request is required");
  const value = input as Partial<PromptSessionSkillPrepareRequest>;
  if (typeof value.packId !== "string" || !value.packId.trim()) throw new Error("packId is required");
  if (typeof value.userMessage !== "string" || !value.userMessage.trim()) {
    throw new Error("userMessage is required");
  }
  return {
    packId: value.packId.trim(),
    userMessage: value.userMessage,
    ...(typeof value.llmModelId === "string" ? { llmModelId: value.llmModelId } : {}),
    ...(typeof value.contextTokens === "number" ? { contextTokens: value.contextTokens } : {}),
  };
}

function tokenCountRequestOf(input: unknown): PromptSessionTokenCountRequest {
  if (!input || typeof input !== "object") throw new Error("A token count request is required");
  const value = input as Partial<PromptSessionTokenCountRequest>;
  if (typeof value.system !== "string") throw new Error("system is required");
  if (!Array.isArray(value.messages)) throw new Error("messages are required");
  return {
    system: value.system,
    messages: value.messages.map((message) => {
      if (!message || typeof message !== "object") throw new Error("Invalid chat message");
      const entry = message as { role?: unknown; content?: unknown };
      if (entry.role !== "user" && entry.role !== "assistant") throw new Error("Invalid chat role");
      if (typeof entry.content !== "string") throw new Error("Invalid chat content");
      return { role: entry.role, content: entry.content };
    }),
    ...(typeof value.llmModelId === "string" ? { llmModelId: value.llmModelId } : {}),
  };
}

function chatRequestOf(input: unknown): PromptSessionChatRequest {
  if (!input || typeof input !== "object") throw new Error("A chat request is required");
  const value = input as Partial<PromptSessionChatRequest>;
  if (typeof value.system !== "string") throw new Error("system is required");
  if (!Array.isArray(value.messages)) throw new Error("messages are required");
  return {
    system: value.system,
    messages: value.messages.map((message) => {
      if (!message || typeof message !== "object") throw new Error("Invalid chat message");
      const entry = message as { role?: unknown; content?: unknown };
      if (entry.role !== "user" && entry.role !== "assistant") throw new Error("Invalid chat role");
      if (typeof entry.content !== "string") throw new Error("Invalid chat content");
      return { role: entry.role, content: entry.content };
    }),
    ...(typeof value.llmModelId === "string" ? { llmModelId: value.llmModelId } : {}),
    ...(typeof value.maxTokens === "number" ? { maxTokens: value.maxTokens } : {}),
    ...(typeof value.runId === "string" ? { runId: value.runId } : {}),
  };
}

function sessionIdOf(input: unknown): string {
  if (typeof input !== "string" || !input.trim()) throw new Error("session id is required");
  return input.trim();
}

/**
 * Flow reads and saves use null for the unsaved-session draft. A blank string
 * is a caller mistake, not a draft: mapping it to the draft would let an empty
 * id read or replace the flow of an unsaved session.
 */
function sessionFlowIdOf(input: unknown): string | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== "string") throw new Error("session id must be a string or null");
  const id = input.trim();
  if (!id) throw new Error("session id must not be blank");
  return id;
}

function sessionFlowSaveOf(input: unknown): { id: string | null; flow: unknown } {
  if (!input || typeof input !== "object") {
    throw new Error("A session flow save request is required");
  }
  const value = input as { id?: unknown; flow?: unknown };
  if (value.flow === undefined) throw new Error("A session flow payload is required");
  return { id: sessionFlowIdOf(value.id), flow: value.flow };
}

/**
 * A bare id is the attach form without an owner expectation. The object form
 * carries the Skill the caller believes owns the draft, so the move can refuse
 * a cross-Skill handover; a blank owner is a caller mistake, not "unknown".
 */
function sessionFlowAttachOf(input: unknown): { id: string; ownerSkillId?: string } {
  if (typeof input === "string") return { id: sessionIdOf(input) };
  if (!input || typeof input !== "object") {
    throw new Error("A session flow attach request is required");
  }
  const value = input as { id?: unknown; ownerSkillId?: unknown };
  const id = sessionIdOf(value.id);
  if (value.ownerSkillId === undefined || value.ownerSkillId === null) return { id };
  if (typeof value.ownerSkillId !== "string" || !value.ownerSkillId.trim()) {
    throw new Error("ownerSkillId must be a non-empty string");
  }
  return { id, ownerSkillId: value.ownerSkillId.trim() };
}

function sessionFlowBindOf(input: unknown): { id: string | null; skillId: string } {
  if (!input || typeof input !== "object") {
    throw new Error("A session flow bind request is required");
  }
  const value = input as { id?: unknown; skillId?: unknown };
  if (typeof value.skillId !== "string" || !value.skillId.trim()) {
    throw new Error("skillId is required");
  }
  return { id: sessionFlowIdOf(value.id), skillId: value.skillId.trim() };
}

function sessionFlowTransferOf(input: unknown): {
  id: string | null;
  skillId: string;
  expectedOwnerSkillId?: string;
} {
  const base = sessionFlowBindOf(input);
  const value = input as { expectedOwnerSkillId?: unknown };
  if (value.expectedOwnerSkillId === undefined || value.expectedOwnerSkillId === null) {
    return base;
  }
  if (
    typeof value.expectedOwnerSkillId !== "string" ||
    !value.expectedOwnerSkillId.trim()
  ) {
    throw new Error("expectedOwnerSkillId must be a non-empty string");
  }
  return { ...base, expectedOwnerSkillId: value.expectedOwnerSkillId.trim() };
}

/** Cancel targets a chat run, so the run id is the whole payload. */
function runIdOf(input: unknown): string {
  if (typeof input !== "string" || !input.trim()) throw new Error("runId is required");
  return input.trim();
}

function sessionRenameOf(input: unknown): { id: string; title: string } {
  if (!input || typeof input !== "object") throw new Error("A session rename is required");
  const value = input as { id?: unknown; title?: unknown };
  if (typeof value.id !== "string" || !value.id.trim()) throw new Error("session id is required");
  if (typeof value.title !== "string" || !value.title.trim()) throw new Error("title is required");
  return { id: value.id.trim(), title: value.title.trim() };
}

function safeFileName(value: string): string {
  const cleaned = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").trim();
  return cleaned || "session";
}

function skillFileRequestOf(input: unknown): { packId: string; relativePath: string } {
  if (!input || typeof input !== "object") throw new Error("A skill file request is required");
  const value = input as { packId?: unknown; relativePath?: unknown };
  if (typeof value.packId !== "string" || !value.packId.trim()) throw new Error("packId is required");
  if (typeof value.relativePath !== "string" || !value.relativePath.trim()) {
    throw new Error("relativePath is required");
  }
  return { packId: value.packId.trim(), relativePath: value.relativePath };
}

function storedMessagesOf(input: unknown): PromptSessionStoredMessage[] {
  if (!Array.isArray(input)) throw new Error("session messages are required");
  return input.map((entry) => {
    if (!entry || typeof entry !== "object") throw new Error("Invalid session message");
    const value = entry as {
      id?: unknown;
      role?: unknown;
      content?: unknown;
      truncated?: unknown;
      attachments?: unknown;
    };
    if (typeof value.id !== "string" || !value.id) throw new Error("Invalid message id");
    if (value.role !== "user" && value.role !== "assistant") throw new Error("Invalid message role");
    if (typeof value.content !== "string") throw new Error("Invalid message content");
    const attachments = parseSessionAttachments(value.attachments, { strict: true });
    return {
      id: value.id,
      role: value.role,
      content: value.content,
      ...(value.truncated === true ? { truncated: true } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
    };
  });
}

function termSnapshotsOf(input: unknown): PromptSessionTermSnapshot[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const value = entry as Record<string, unknown>;
    if (
      typeof value.id !== "string" ||
      typeof value.category !== "string" ||
      typeof value.en !== "string"
    ) {
      return [];
    }
    return [entry as PromptSessionTermSnapshot];
  });
}

function routeSnapshotOf(input: unknown): PromptSessionRouteSnapshot | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== "object") throw new Error("Invalid session route");
  const value = input as Record<string, unknown>;
  if (typeof value.filePath !== "string" || !value.filePath) throw new Error("Invalid route file");
  if (typeof value.plan !== "string") throw new Error("Invalid route plan");
  if (value.routeSource !== "model" && value.routeSource !== "fallback") {
    throw new Error("Invalid route source");
  }
  return {
    filePath: value.filePath,
    plan: value.plan,
    routeSource: value.routeSource,
    warnings: Array.isArray(value.warnings)
      ? value.warnings.filter((entry): entry is string => typeof entry === "string")
      : [],
    ...(typeof value.promptTokens === "number" ? { promptTokens: value.promptTokens } : {}),
    ...(value.tokenMethod === "tokenizer" || value.tokenMethod === "estimate"
      ? { tokenMethod: value.tokenMethod }
      : {}),
  };
}

function contextTokensOf(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < MIN_CONTEXT_TOKENS ||
    value > MAX_CONTEXT_TOKENS
  ) {
    throw new Error(
      `contextTokens must be an integer from ${MIN_CONTEXT_TOKENS} to ${MAX_CONTEXT_TOKENS}`,
    );
  }
  return value;
}

function saveRequestOf(input: unknown): PromptSessionSaveRequest {
  if (!input || typeof input !== "object") throw new Error("A session save request is required");
  const value = input as Record<string, unknown>;
  if (typeof value.skillPackId !== "string" || !value.skillPackId.trim()) {
    throw new Error("skillPackId is required");
  }
  if (typeof value.llmModelId !== "string") throw new Error("llmModelId is required");
  if (!value.materials || typeof value.materials !== "object") {
    throw new Error("materials are required");
  }
  const materials = value.materials as Record<string, unknown>;
  const route = routeSnapshotOf(value.route);
  const contextTokens = contextTokensOf(value.contextTokens);
  return {
    ...(typeof value.id === "string" && value.id.trim() ? { id: value.id.trim() } : {}),
    ...(typeof value.title === "string" ? { title: value.title } : {}),
    skillPackId: value.skillPackId.trim(),
    llmModelId: value.llmModelId,
    messages: storedMessagesOf(value.messages),
    materials: {
      terms: termSnapshotsOf(materials.terms),
      referenceIds: Array.isArray(materials.referenceIds)
        ? materials.referenceIds.filter((id): id is string => typeof id === "string")
        : [],
      ...(Array.isArray(materials.knowledgeModuleIds)
        ? {
            knowledgeModuleIds: materials.knowledgeModuleIds.filter(
              (id): id is string => typeof id === "string",
            ),
          }
        : {}),
    },
    ...(route ? { route } : {}),
    ...(contextTokens !== undefined ? { contextTokens } : {}),
  };
}

export function registerPromptSessionIPC(db: Database.Database): void {
  const knowledge = new PromptKnowledgeDB(db);
  const sessions = new PromptSessionDB(db);
  const scriptFlows = new PromptScriptFlowDB(db);
  // Run ids must be unique per in-flight run: a reused id would register over a
  // live run and let one cancel abort the other.
  const activeChatRuns = new Map<string, AbortController>();
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_SKILLS, () =>
    reply<PromptSessionSkill[]>(() => listSessionSkills(knowledge)),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_SKILL_CARD, (_, input: unknown) =>
    reply<PromptSessionSkillCard>(() => readSessionSkillCard(knowledge, packIdOf(input))),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_SKILL_PREPARE, (_, input: unknown) =>
    reply<PromptSessionSkillPrepareResult>(() => prepareSessionSkill(knowledge, prepareRequestOf(input))),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_CHAT, (event, input: unknown) =>
    reply<PromptSessionChatReply>(async () => {
      const request = chatRequestOf(input);
      const runId = request.runId?.trim();
      const controller = runId ? new AbortController() : undefined;
      if (controller) activeChatRuns.set(runId, controller);
      const sender = event.sender;
      const onDestroyed = (): void => controller?.abort();
      if (controller) sender.once("destroyed", onDestroyed);
      try {
        return await sendSessionChat(
          request,
          runId
            ? (streamEvent) => {
                if (sender.isDestroyed()) {
                  controller?.abort();
                  return;
                }
                const envelope: PromptSessionChatStreamEnvelope = { runId, event: streamEvent };
                sender.send(IPC_CHANNELS.PROMPT_SESSION_CHAT_STREAM_EVENT, envelope);
              }
            : undefined,
          controller?.signal,
        );
      } catch (error) {
        // A canceled run is user intent, not a failure: settle it as a run result.
        if (controller?.signal.aborted) return { content: "", canceled: true };
        throw error;
      } finally {
        if (controller) sender.removeListener("destroyed", onDestroyed);
        if (runId) activeChatRuns.delete(runId);
      }
    }),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_CHAT_CANCEL, (_, input: unknown) =>
    reply<{ canceled: boolean }>(() => {
      const runId = runIdOf(input);
      const controller = activeChatRuns.get(runId);
      // An unknown run is already finished or never started, so report that nothing was stopped.
      if (!controller) return { canceled: false };
      controller.abort();
      return { canceled: true };
    }),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_COUNT_TOKENS, (_, input: unknown) =>
    reply<PromptSessionTokenCountReply>(() => countSessionPromptTokens(tokenCountRequestOf(input))),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_SKILL_FILE, (_, input: unknown) =>
    reply<PromptSessionSkillFileContent>(() => {
      const request = skillFileRequestOf(input);
      return readSessionSkillFile(knowledge, request.packId, request.relativePath);
    }),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_FLOW_GET, (_, input: unknown) =>
    reply<PromptFlow | null>(() => getSessionFlow(db, sessionFlowIdOf(input))),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_FLOW_SAVE, (_, input: unknown) =>
    reply<PromptFlow>(() => {
      const request = sessionFlowSaveOf(input);
      return saveSessionFlow(db, request.id, request.flow);
    }),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_FLOW_ATTACH, (_, input: unknown) =>
    reply<PromptFlow | null>(() => {
      const request = sessionFlowAttachOf(input);
      moveSessionFlow(db, request.id, request.ownerSkillId);
      return getSessionFlow(db, request.id);
    }),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_FLOW_TRANSFER, (_, input: unknown) =>
    reply<PromptFlow>(() => {
      const request = sessionFlowTransferOf(input);
      return transferSessionFlowOwner(
        db,
        request.id,
        request.skillId,
        request.expectedOwnerSkillId,
      );
    }),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_FLOW_BIND, (_, input: unknown) =>
    reply<PromptFlow>(() => {
      const request = sessionFlowBindOf(input);
      return bindSessionFlowOwner(db, request.id, request.skillId);
    }),
  );
  // The explicit reset is the only path that may remove a row this build cannot
  // read; reads and saves above keep refusing it.
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_FLOW_DELETE, (_, input: unknown) =>
    reply<{ removed: boolean }>(() => ({
      removed: deleteSessionFlow(db, sessionFlowIdOf(input)),
    })),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_FLOW_TEMPLATE, (_, input: unknown) =>
    reply<PromptFlowTemplate | null>(() =>
      readSessionFlowTemplate(knowledge, packIdOf(input)),
    ),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_HISTORY_LIST, () =>
    reply<PromptSessionSummary[]>(() => sessions.list()),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_HISTORY_GET, (_, input: unknown) =>
    reply<PromptSessionRecord | null>(() => sessions.get(sessionIdOf(input))),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_HISTORY_SAVE, (_, input: unknown) =>
    reply<PromptSessionRecord>(() => sessions.save(saveRequestOf(input))),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_HISTORY_DELETE, (_, input: unknown) =>
    reply<{ removed: boolean }>(() => {
      const id = sessionIdOf(input);
      // The session and its flow share one id. Both rows are removed in one
      // transaction, and the flow is only touched when a session row went: an
      // unknown session must leave whatever flow is stored under that id.
      return db.transaction(() => {
        const removed = sessions.delete(id);
        if (removed) scriptFlows.delete(id);
        return { removed };
      })();
    }),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_HISTORY_RENAME, (_, input: unknown) =>
    reply<PromptSessionRecord | null>(() => {
      const request = sessionRenameOf(input);
      return sessions.rename(request.id, request.title);
    }),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_HISTORY_EXPORT, (_, input: unknown) =>
    reply<PromptSessionExportResult>(async () => {
      const id = sessionIdOf(input);
      const record = sessions.get(id);
      if (!record) throw new Error(`Session was not found: ${id}`);
      const pack = knowledge.listPacks().find((candidate) => candidate.id === record.skillPackId);
      const markdown = buildSessionMarkdown(record, pack?.name);
      const selection = await dialog.showSaveDialog({
        title: "Export session",
        defaultPath: `${safeFileName(record.title)}.md`,
        filters: [{ name: "Markdown", extensions: ["md"] }],
      });
      if (selection.canceled || !selection.filePath) return { path: null, canceled: true };
      await fs.writeFile(selection.filePath, markdown, "utf8");
      return { path: selection.filePath };
    }),
  );
}
