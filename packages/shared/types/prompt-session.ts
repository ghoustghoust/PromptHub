import type { PromptVocabularySearchItem } from "./prompt-orchestrator";

export type PromptSessionTermState = "locked" | "recommended" | "reference" | "excluded";

export interface PromptSessionTermSnapshot extends PromptVocabularySearchItem {
  state?: PromptSessionTermState;
}

export interface PromptSessionMaterialsSnapshot {
  terms: PromptSessionTermSnapshot[];
  referenceIds: string[];
  /** Imported knowledge modules selected for this conversation. */
  knowledgeModuleIds?: string[];
}

export type PromptSessionAttachmentRole = "first" | "last" | "reference";

/** A reference image the user keeps outside the text transcript. */
export interface PromptSessionAttachment {
  id: string;
  role: PromptSessionAttachmentRole;
  /** Stored image name, resolved through the local-image protocol. */
  fileName: string;
  /** Human-facing label; the file stem by default. */
  label: string;
  /** Optional text derived by the vision model and safe to send to text models. */
  description?: string;
}

export interface PromptSessionStoredMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  truncated?: boolean;
  /** Present on the user turn and copied to the assistant turn it produced. */
  attachments?: PromptSessionAttachment[];
}

export interface PromptSessionRouteSnapshot {
  filePath: string;
  plan: string;
  routeSource: "model" | "fallback";
  warnings: string[];
  promptTokens?: number;
  tokenMethod?: "tokenizer" | "estimate";
}

export interface PromptSessionRecord {
  id: string;
  title: string;
  skillPackId: string;
  llmModelId: string;
  messages: PromptSessionStoredMessage[];
  materials: PromptSessionMaterialsSnapshot;
  route?: PromptSessionRouteSnapshot;
  /** Logical context window saved with this session. */
  contextTokens?: number;
  createdAt: number;
  updatedAt: number;
}

export interface PromptSessionSummary {
  id: string;
  title: string;
  skillPackId: string;
  llmModelId: string;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface PromptSessionExportResult {
  path: string | null;
  canceled?: boolean;
}

export interface PromptSessionSaveRequest {
  id?: string;
  title?: string;
  skillPackId: string;
  llmModelId: string;
  messages: PromptSessionStoredMessage[];
  materials: PromptSessionMaterialsSnapshot;
  route?: PromptSessionRouteSnapshot;
  contextTokens?: number;
}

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

export interface PromptSessionSkillFileContent {
  content: string;
  tokens: number;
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
  /** The user canceled the run; `content` holds no reply. */
  canceled?: boolean;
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