/** A registered skill package: one folder, one primary skill per session. */
export interface PromptSessionSkill {
  id: string;
  name: string;
  sourcePath: string;
  version?: string;
}

export interface PromptSessionSkillFile {
  /** Path relative to the skill root. */
  path: string;
  title: string;
  bytes: number;
  tokens: number;
}

/** Card shown to the user; built from the original skill text, never a model summary. */
export interface PromptSessionSkillCard {
  id: string;
  name: string;
  sourcePath: string;
  description: string;
  files: PromptSessionSkillFile[];
  totalTokens: number;
  entryPaths: string[];
}

export interface PromptSessionSkillPrepareRequest {
  packId: string;
  userMessage: string;
  llmModelId?: string;
  contextTokens?: number;
}

export interface PromptSessionSkillPrepareResult {
  card: PromptSessionSkillCard;
  file: PromptSessionSkillFile;
  content: string;
  plan: string;
  warnings: string[];
  routeSource: "model" | "fallback";
  /** Tokens the engine will see for the skill plus the first user message. */
  promptTokens: number;
  tokenMethod: "tokenizer" | "estimate";
}

export interface PromptSessionChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface PromptSessionChatRequest {
  llmModelId?: string;
  system: string;
  messages: PromptSessionChatMessage[];
  maxTokens?: number;
  runId?: string;
}

export interface PromptSessionStreamStats {
  mode: "stream" | "buffered";
  firstTokenMs?: number;
  completionTokens?: number;
  tokensPerSecond?: number;
  source: "provider" | "estimate";
  /** The provider stopped at the output limit; the text is incomplete. */
  truncated?: boolean;
}

export type PromptSessionChatStreamEvent =
  | { type: "delta"; delta: string }
  | { type: "stats"; stats: PromptSessionStreamStats };

export interface PromptSessionChatStreamEnvelope {
  runId: string;
  event: PromptSessionChatStreamEvent;
}

export interface PromptSessionChatReply {
  content: string;
  truncated?: boolean;
  stats?: PromptSessionStreamStats;
}

export interface PromptSessionTokenCountRequest {
  llmModelId?: string;
  system: string;
  messages: PromptSessionChatMessage[];
}

export interface PromptSessionTokenCountReply {
  tokens: number;
  method: "tokenizer" | "estimate";
}

export type PromptSessionIPCReply<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string } };