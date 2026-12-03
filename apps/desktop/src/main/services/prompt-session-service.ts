import fs from "node:fs";
import path from "node:path";
import {
  coreAIConfigService,
  OpenAiCompatiblePromptLlm,
  type CoreAIModelConfig,
} from "@prompthub/core";
import type {
  PromptSessionChatReply,
  PromptSessionChatRequest,
  PromptSessionChatStreamEvent,
  PromptSessionSkill,
  PromptSessionSkillCard,
  PromptSessionSkillFile,
  PromptSessionRecord,
  PromptSessionSkillPrepareRequest,
  PromptSessionSkillPrepareResult,
  PromptSessionStreamStats,
  PromptSessionTokenCountReply,
  PromptSessionTokenCountRequest,
} from "@prompthub/shared/types";
import type { PromptKnowledgeDB } from "@prompthub/db";
import { isSkippedKnowledgePath } from "@prompthub/shared/utils/prompt-knowledge";
import { sessionAttachmentRoleLabel } from "@prompthub/shared/utils/session-attachments";
import { estimatePromptTokens } from "@prompthub/shared/utils/prompt-token-estimate";
import { parseFrontmatter } from "./prompt-knowledge-service";

const MAX_SKILL_FILES = 120;
const MAX_SCAN_DEPTH = 3;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const OUTPUT_RESERVE_TOKENS = 4096;
const SKIPPED_DIRS = new Set([
  "源",
  "tools",
  "scripts",
  "_备份",
  "agents",
  ".git",
  ".prompthub",
  "node_modules",
  "dist",
]);

interface ScannedSkill {
  card: PromptSessionSkillCard;
  contents: Map<string, string>;
}

function isChatModel(model: CoreAIModelConfig): boolean {
  return (model.type ?? "chat") === "chat" && (model.apiProtocol ?? "openai") === "openai";
}

function selectChatModel(llmModelId?: string): CoreAIModelConfig {
  const config = coreAIConfigService.read();
  const chatModels = config.models.filter(isChatModel);
  const routedId = config.modelRouteDefaults.mainText ?? config.modelRouteDefaults.fastText;
  const model = llmModelId
    ? chatModels.find((candidate) => candidate.id === llmModelId)
    : chatModels.find((candidate) => candidate.id === routedId) ??
      chatModels.find((candidate) => candidate.isDefault) ??
      chatModels[0];
  if (!model) {
    throw new Error("Configure an OpenAI-compatible chat model before using Session");
  }
  return model;
}

function createLlm(
  llmModelId?: string,
  timeoutMs = 180_000,
  signal?: AbortSignal,
): OpenAiCompatiblePromptLlm {
  const model = selectChatModel(llmModelId);
  return new OpenAiCompatiblePromptLlm({
    endpoint: model.apiUrl,
    model: model.model,
    apiKey: model.apiKey,
    timeoutMs,
    ...(signal ? { signal } : {}),
  });
}

function transcriptOf(messages: Array<{ role: string; content: string }>): string {
  return messages
    .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.content}`)
    .join("\n\n");
}

async function countPromptTokens(
  llmModelId: string | undefined,
  system: string,
  messages: Array<{ role: string; content: string }>,
): Promise<PromptSessionTokenCountReply> {
  const estimate = estimatePromptTokens(system) + messages.reduce(
    (sum, message) => sum + estimatePromptTokens(message.content),
    0,
  );
  try {
    const llm = createLlm(llmModelId, 5_000);
    return {
      tokens: await llm.countTokens(`${system}\n\n${transcriptOf(messages)}`),
      method: "tokenizer",
    };
  } catch {
    return { tokens: estimate, method: "estimate" };
  }
}

export async function countSessionPromptTokens(
  request: PromptSessionTokenCountRequest,
): Promise<PromptSessionTokenCountReply> {
  return countPromptTokens(request.llmModelId, request.system, request.messages);
}

function safeRoot(sourcePath: string): string {
  if (!sourcePath || sourcePath.includes("\0")) throw new Error("Skill source path is invalid");
  const root = path.resolve(sourcePath);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Skill folder does not exist: ${root}`);
  }
  return root;
}

function headingOf(text: string, fallback: string): string {
  for (const line of text.split(/\r?\n/)) {
    const match = /^#\s+(.+)$/.exec(line.trim());
    if (match) return match[1].trim();
  }
  return fallback;
}

function descriptionOf(text: string, fallback: string): string {
  const { meta, body } = parseFrontmatter(text);
  const described = (meta.description ?? "").trim();
  if (described) return described;
  const paragraph = body
    .split(/\r?\n\s*\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry && !entry.startsWith("#"));
  return paragraph ? paragraph.slice(0, 240) : fallback;
}

function scanSkill(sourcePath: string, id = "", name = ""): ScannedSkill {
  const root = safeRoot(sourcePath);
  const files: PromptSessionSkillFile[] = [];
  const contents = new Map<string, string>();
  let skillMd = "";
  let indexMd = "";

  const walk = (directory: string, depth: number): void => {
    if (depth > MAX_SCAN_DEPTH || files.length >= MAX_SKILL_FILES) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (files.length >= MAX_SKILL_FILES) return;
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (SKIPPED_DIRS.has(entry.name) || isSkippedKnowledgePath(relative)) continue;
        walk(absolute, depth + 1);
        continue;
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue;
      if (isSkippedKnowledgePath(relative)) continue;
      const stats = fs.statSync(absolute);
      if (stats.size <= 0 || stats.size > MAX_FILE_BYTES) continue;
      const content = fs.readFileSync(absolute, "utf8").replace(/^\uFEFF/, "");
      const title = headingOf(content, path.basename(entry.name, ".md"));
      files.push({
        path: relative,
        title,
        bytes: stats.size,
        tokens: estimatePromptTokens(content),
      });
      contents.set(relative, content);
      if (relative === "SKILL.md") skillMd = content;
      if (relative === "index.md") indexMd = content;
    }
  };

  walk(root, 0);
  if (files.length === 0) throw new Error("This skill folder contains no Markdown files");
  const entryPaths = files
    .filter((file) => file.path === "SKILL.md" || file.path === "index.md" || !file.path.includes("/"))
    .map((file) => file.path);
  const described = skillMd || indexMd || contents.values().next().value || "";
  return {
    card: {
      id,
      name,
      sourcePath: root,
      description: descriptionOf(described, name || path.basename(root)),
      files,
      totalTokens: files.reduce((sum, file) => sum + file.tokens, 0),
      entryPaths: entryPaths.length > 0 ? entryPaths : files.slice(0, 3).map((file) => file.path),
    },
    contents,
  };
}

function routeKeywords(message: string): string[] {
  const table: Array<[string, string[]]> = [
    ["小说", ["小说", "正文", "章节"]],
    ["剧本", ["剧本", "对白", "场景头"]],
    ["分镜", ["分镜", "镜头", "storyboard"]],
    ["文章", ["文章", "散文", "文案"]],
    ["视频", ["视频", "video", "时长"]],
    ["生图", ["生图", "图片", "提示词", "image"]],
  ];
  return table
    .filter(([, words]) => words.some((word) => message.toLowerCase().includes(word)))
    .map(([line]) => line);
}

function fallbackRoute(
  card: PromptSessionSkillCard,
  userMessage: string,
  reason: string,
): { file: PromptSessionSkillFile; plan: string; warnings: string[] } {
  const keywords = routeKeywords(userMessage);
  const matched = keywords.length > 0
    ? card.files.find((file) => keywords.some((keyword) => file.path.includes(keyword) || file.title.includes(keyword)))
    : undefined;
  const entry = card.files.find((file) => file.path === "SKILL.md") ??
    card.files.find((file) => file.path === "index.md") ??
    card.files.find((file) => !file.path.includes("/")) ??
    card.files[0];
  const file = matched ?? entry;
  return {
    file,
    plan: `按 ${file.title} 处理。`,
    warnings: [`Skill 路由未由模型确认，已回退到 ${file.path}：${reason}`],
  };
}

const ROUTE_CANDIDATE_LIMIT = 12;

function routeTerms(message: string): string[] {
  const terms = new Set<string>(routeKeywords(message));
  for (const chunk of message.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
    if (chunk.length <= 4) terms.add(chunk);
    for (let index = 0; index + 1 < chunk.length; index += 1) {
      terms.add(chunk.slice(index, index + 2));
    }
  }
  for (const word of message.toLowerCase().match(/[a-z0-9_]{2,}/g) ?? []) {
    terms.add(word);
  }
  return [...terms].slice(0, 30);
}

/** Narrow a large skill to a small lexical shortlist before the routing model sees it. */
export function shortlistSkillFiles(
  card: PromptSessionSkillCard,
  contents: Map<string, string>,
  userMessage: string,
): PromptSessionSkillFile[] {
  if (card.files.length <= ROUTE_CANDIDATE_LIMIT) return card.files;
  const terms = routeTerms(userMessage);
  const entries = new Set(card.entryPaths);
  const scored = card.files.map((file) => {
    const text = `${file.path} ${file.title}`.toLowerCase();
    let score = entries.has(file.path) ? 8 : 0;
    if (file.path === "SKILL.md") score += 4;
    for (const term of terms) {
      if (text.includes(term)) score += 6;
      else if ((contents.get(file.path) ?? "").slice(0, 8000).toLowerCase().includes(term)) {
        score += 1;
      }
    }
    return { file, score };
  });
  scored.sort((left, right) => right.score - left.score);
  const selected = new Set<string>();
  for (const file of card.files) {
    if (entries.has(file.path) && selected.size < ROUTE_CANDIDATE_LIMIT) {
      selected.add(file.path);
    }
  }
  for (const entry of scored) {
    if (selected.size >= ROUTE_CANDIDATE_LIMIT) break;
    selected.add(entry.file.path);
  }
  const ordered: PromptSessionSkillFile[] = [];
  for (const entry of scored) {
    if (ordered.length >= ROUTE_CANDIDATE_LIMIT) break;
    if (selected.has(entry.file.path)) {
      ordered.push(entry.file);
      selected.delete(entry.file.path);
    }
  }
  for (const file of card.files) {
    if (selected.has(file.path)) ordered.push(file);
  }
  return ordered;
}

async function routeWithModel(
  card: PromptSessionSkillCard,
  userMessage: string,
  llmModelId?: string,
  candidates: PromptSessionSkillFile[] = card.files,
): Promise<{ file: PromptSessionSkillFile; plan: string }> {
  const llm = createLlm(llmModelId);
  const index = candidates
    .map((file) => `- ${file.path} | ${file.title} | ${file.tokens} tokens`)
    .join("\n");
  const content = await llm.complete({
    messages: {
      system:
        "You select exactly one file from a skill package for the user's request. " +
        "Return strict JSON only: {\"file\":\"relative/path.md\",\"plan\":\"one short sentence\"}. " +
        "Choose only from the provided list.",
      user: `User request:\n${userMessage}\n\nSkill files:\n${index}`,
    },
    mode: "professional",
    maxTokens: 320,
  });
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Router returned no JSON");
  const parsed = JSON.parse(content.slice(start, end + 1)) as { file?: unknown; plan?: unknown };
  if (typeof parsed.file !== "string") throw new Error("Router returned no file");
  const file = card.files.find((candidate) => candidate.path === parsed.file);
  if (!file) throw new Error(`Router selected an unknown file: ${parsed.file}`);
  return {
    file,
    plan: typeof parsed.plan === "string" && parsed.plan.trim()
      ? parsed.plan.trim()
      : `按 ${file.title} 处理。`,
  };
}

export function buildSessionMarkdown(
  record: PromptSessionRecord,
  skillName?: string,
): string {
  const lines = [
    `# ${record.title}`,
    "",
    `- Skill: ${skillName ?? record.skillPackId}`,
    `- Model: ${record.llmModelId}`,
    `- Updated: ${new Date(record.updatedAt).toISOString()}`,
    "",
  ];
  for (const message of record.messages) {
    lines.push(`## ${message.role === "user" ? "User" : "Assistant"}`, "");
    lines.push(message.content.trim(), "");
    if (message.attachments?.length) {
      lines.push("Attachments:", "");
      for (const attachment of message.attachments) {
        lines.push(
          `- ${sessionAttachmentRoleLabel(attachment.role)}: ${attachment.label} (${attachment.fileName})`,
        );
        if (attachment.description) lines.push(`  ${attachment.description}`);
      }
      lines.push("");
    }
    if (message.truncated) lines.push("_Reply was truncated at the output limit._", "");
  }
  return lines.join("\n").trimEnd() + "\n";
}

export function listSessionSkills(knowledge: PromptKnowledgeDB): PromptSessionSkill[] {
  return knowledge.listPacks()
    .filter((pack) => Boolean(pack.sourcePath))
    .map((pack) => ({
      id: pack.id,
      name: pack.name,
      sourcePath: pack.sourcePath as string,
      ...(pack.version ? { version: pack.version } : {}),
    }));
}

export function readSessionSkillCard(
  knowledge: PromptKnowledgeDB,
  packId: string,
): PromptSessionSkillCard {
  const pack = knowledge.listPacks().find((candidate) => candidate.id === packId);
  if (!pack) throw new Error(`Skill pack was not found: ${packId}`);
  if (!pack.sourcePath) throw new Error(`Skill pack has no source folder: ${pack.name}`);
  return scanSkill(pack.sourcePath, pack.id, pack.name).card;
}

export async function prepareSessionSkill(
  knowledge: PromptKnowledgeDB,
  request: PromptSessionSkillPrepareRequest,
): Promise<PromptSessionSkillPrepareResult> {
  const pack = knowledge.listPacks().find((candidate) => candidate.id === request.packId);
  if (!pack) throw new Error(`Skill pack was not found: ${request.packId}`);
  if (!pack.sourcePath) throw new Error(`Skill pack has no source folder: ${pack.name}`);
  const scanned = scanSkill(pack.sourcePath, pack.id, pack.name);
  const { card } = scanned;
  const contextTokens = request.contextTokens ?? 32768;
  const availableForSkill = contextTokens - OUTPUT_RESERVE_TOKENS;
  // Estimates can be pessimistic for Chinese skills; let the model tokenizer
  // decide which files actually fit before routing.
  const countedFiles = new Map<string, PromptSessionTokenCountReply>();
  for (const candidate of card.files) {
    const candidateContent = scanned.contents.get(candidate.path) ?? "";
    countedFiles.set(
      candidate.path,
      await countPromptTokens(request.llmModelId, candidateContent, [
        { role: "user", content: request.userMessage },
      ]),
    );
  }
  const fittingFiles = card.files.filter(
    (candidate) => (countedFiles.get(candidate.path)?.tokens ?? candidate.tokens) <= availableForSkill,
  );
  if (fittingFiles.length === 0) {
    throw new Error(
      `No skill file fits the ${contextTokens}-token window after the ${OUTPUT_RESERVE_TOKENS}-token reply reserve. Use a smaller skill, raise the context window, or switch to a cloud model.`,
    );
  }
  // Route only among files that can actually fit; the full card keeps every file for display.
  const routingCard: PromptSessionSkillCard = {
    ...card,
    files: fittingFiles,
    entryPaths: card.entryPaths.filter((entry) =>
      fittingFiles.some((candidate) => candidate.path === entry),
    ),
  };

  let file: PromptSessionSkillFile;
  let plan: string;
  let warnings: string[] = [];
  let routeSource: "model" | "fallback" = "model";
  if (fittingFiles.length === 1) {
    file = fittingFiles[0];
    plan = `按 ${file.title} 处理。`;
    routeSource = "fallback";
  } else {
    try {
      const candidates = shortlistSkillFiles(routingCard, scanned.contents, request.userMessage);
      const routed = await routeWithModel(routingCard, request.userMessage, request.llmModelId, candidates);
      file = routed.file;
      plan = routed.plan;
    } catch (cause) {
      const fallback = fallbackRoute(routingCard, request.userMessage, cause instanceof Error ? cause.message : String(cause));
      file = fallback.file;
      plan = fallback.plan;
      warnings = fallback.warnings;
      routeSource = "fallback";
    }
  }

  const content = scanned.contents.get(file.path);
  if (!content) throw new Error(`Skill file could not be read: ${file.path}`);
  const counted = countedFiles.get(file.path) ?? await countPromptTokens(request.llmModelId, content, [
    { role: "user", content: request.userMessage },
  ]);
  if (counted.tokens + OUTPUT_RESERVE_TOKENS > contextTokens) {
    throw new Error(
      `Selected skill file ${file.path} needs ${counted.tokens} tokens and the reply reserve is ${OUTPUT_RESERVE_TOKENS}; only ${contextTokens} tokens are available. Use a cloud model, a smaller skill, or a larger context window.`,
    );
  }
  return {
    card,
    file,
    content,
    plan,
    warnings,
    routeSource,
    promptTokens: counted.tokens,
    tokenMethod: counted.method,
  };
}

/**
 * Code carried by {@link SessionSkillFileNotFoundError}. Callers that treat an
 * absent Skill file as a normal state match the error type or this code; they
 * must not match on the English message text.
 */
export const SESSION_SKILL_FILE_NOT_FOUND = "SESSION_SKILL_FILE_NOT_FOUND";

/**
 * Raised only when the requested Skill file path does not exist. A path that
 * exists but is not a readable file (a directory, an unreadable file) raises a
 * different error, so an optional file such as `flow.json` cannot turn a broken
 * Skill into "the Skill declares nothing".
 */
export class SessionSkillFileNotFoundError extends Error {
  readonly code = SESSION_SKILL_FILE_NOT_FOUND;

  constructor(readonly relativePath: string) {
    super(`Skill file was not found: ${relativePath}`);
    this.name = "SessionSkillFileNotFoundError";
  }
}

export function isSessionSkillFileNotFound(
  error: unknown,
): error is SessionSkillFileNotFoundError {
  return error instanceof SessionSkillFileNotFoundError;
}

export function readSessionSkillFile(
  knowledge: PromptKnowledgeDB,
  packId: string,
  relativePath: string,
): { content: string; tokens: number } {
  const pack = knowledge.listPacks().find((candidate) => candidate.id === packId);
  if (!pack?.sourcePath) throw new Error(`Skill pack was not found: ${packId}`);
  const root = safeRoot(pack.sourcePath);
  const absolute = path.resolve(root, relativePath);
  const relative = path.relative(root, absolute);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Skill file path escapes the skill folder");
  }
  if (!fs.existsSync(absolute)) {
    throw new SessionSkillFileNotFoundError(relativePath);
  }
  const realRoot = fs.realpathSync(root);
  const realAbsolute = fs.realpathSync(absolute);
  const realRelative = path.relative(realRoot, realAbsolute);
  if (realRelative.startsWith("..") || path.isAbsolute(realRelative)) {
    throw new Error("Skill file path escapes the skill folder");
  }
  const stats = fs.statSync(realAbsolute);
  if (!stats.isFile()) {
    throw new Error(`Skill path is not a file: ${relativePath}`);
  }
  if (stats.size > MAX_FILE_BYTES) {
    throw new Error(
      `Skill file exceeds the ${MAX_FILE_BYTES} byte size limit: ${relativePath}`,
    );
  }
  const content = fs.readFileSync(realAbsolute, "utf8").replace(/^\uFEFF/, "");
  return { content, tokens: estimatePromptTokens(content) };
}

export async function sendSessionChat(
  request: PromptSessionChatRequest,
  onEvent?: (event: PromptSessionChatStreamEvent) => void,
  signal?: AbortSignal,
): Promise<PromptSessionChatReply> {
  if (!request.system.trim()) throw new Error("Skill content is empty");
  const llm = createLlm(request.llmModelId, 900_000, signal);
  let stats: PromptSessionStreamStats | undefined;
  let truncated = false;
  const content = await llm.complete({
    messages: {
      system: `${request.system}\n\nFollow the skill's output format and constraints. Reply to the latest user message.`,
      user: `${transcriptOf(request.messages)}\n\nReply to the latest user message.`,
    },
    mode: "professional",
    plainText: true,
    allowTruncated: true,
    maxTokens: request.maxTokens ?? OUTPUT_RESERVE_TOKENS,
    ...(onEvent
      ? {
          stream: {
            onDelta: (delta: string) => onEvent({ type: "delta", delta }),
            onStats: (next: PromptSessionStreamStats) => {
              stats = next;
              if (next.truncated) truncated = true;
              onEvent({ type: "stats", stats: next });
            },
          },
        }
      : {}),
  });
  return {
    content: content.trim(),
    ...(truncated || stats?.truncated ? { truncated: true } : {}),
    ...(stats ? { stats } : {}),
  };
}
