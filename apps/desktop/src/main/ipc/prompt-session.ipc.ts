import { ipcMain } from "electron";
import { PromptKnowledgeDB } from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  PromptSessionChatReply,
  PromptSessionChatRequest,
  PromptSessionChatStreamEnvelope,
  PromptSessionIPCReply,
  PromptSessionSkill,
  PromptSessionSkillCard,
  PromptSessionSkillPrepareRequest,
  PromptSessionSkillPrepareResult,
  PromptSessionTokenCountReply,
  PromptSessionTokenCountRequest,
} from "@prompthub/shared/types";
import {
  countSessionPromptTokens,
  listSessionSkills,
  prepareSessionSkill,
  readSessionSkillCard,
  sendSessionChat,
} from "../services/prompt-session-service";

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
        code: "PROMPT_SESSION_IPC_ERROR",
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

export function registerPromptSessionIPC(db: Database.Database): void {
  const knowledge = new PromptKnowledgeDB(db);
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_SKILLS, () =>
    reply<PromptSessionSkill[]>(() => listSessionSkills(knowledge)),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_SKILL_CARD, (_, input: unknown) =>
    reply<PromptSessionSkillCard>(() => readSessionSkillCard(knowledge, packIdOf(input))),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_SKILL_PREPARE, (_, input: unknown) =>
    reply<PromptSessionSkillPrepareResult>(() => prepareSessionSkill(knowledge, prepareRequestOf(input))),
  );
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_CHAT, (event, input: unknown) => {
    const request = chatRequestOf(input);
    const runId = request.runId?.trim();
    return reply<PromptSessionChatReply>(() =>
      sendSessionChat(
        request,
        runId
          ? (streamEvent) => {
              const envelope: PromptSessionChatStreamEnvelope = { runId, event: streamEvent };
              event.sender.send(IPC_CHANNELS.PROMPT_SESSION_CHAT_STREAM_EVENT, envelope);
            }
          : undefined,
      ),
    );
  });
  ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_COUNT_TOKENS, (_, input: unknown) =>
    reply<PromptSessionTokenCountReply>(() => countSessionPromptTokens(tokenCountRequestOf(input))),
  );
}