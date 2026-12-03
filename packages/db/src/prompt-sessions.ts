import { randomUUID } from "node:crypto";
import type Database from "./adapter";
import type {
  PromptSessionMaterialsSnapshot,
  PromptSessionRecord,
  PromptSessionRouteSnapshot,
  PromptSessionSaveRequest,
  PromptSessionStoredMessage,
  PromptSessionSummary,
} from "@prompthub/shared/types";
import { parseSessionAttachments } from "@prompthub/shared/utils/session-attachments";

export const PROMPT_SESSIONS_SCHEMA = `
CREATE TABLE IF NOT EXISTS prompt_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  skill_pack_id TEXT NOT NULL,
  llm_model_id TEXT NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  messages_json TEXT NOT NULL DEFAULT '[]',
  materials_json TEXT NOT NULL DEFAULT '{}',
  route_json TEXT,
  context_tokens INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_prompt_sessions_updated
  ON prompt_sessions(updated_at DESC, id);
`;

export function migratePromptSessions(db: Database.Database): void {
  db.exec(PROMPT_SESSIONS_SCHEMA);
  const columns = (
    db.pragma("table_info(prompt_sessions)") as Array<{ name?: string }>
  ).map((column) => column.name);
  if (!columns.includes("context_tokens")) {
    db.run("ALTER TABLE prompt_sessions ADD COLUMN context_tokens INTEGER");
  }
}

interface SessionRow {
  id: string;
  title: string;
  skill_pack_id: string;
  llm_model_id: string;
  message_count: number;
  messages_json: string;
  materials_json: string;
  route_json: string | null;
  context_tokens: number | null;
  created_at: number;
  updated_at: number;
}

function storedMessages(value: string): PromptSessionStoredMessage[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const record = entry as Record<string, unknown>;
      if (
        typeof record.id !== "string" ||
        (record.role !== "user" && record.role !== "assistant") ||
        typeof record.content !== "string"
      ) {
        return [];
      }
      const attachments = parseSessionAttachments(record.attachments);
      return [{
        id: record.id,
        role: record.role,
        content: record.content,
        ...(record.truncated === true ? { truncated: true } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
      }];
    });
  } catch {
    return [];
  }
}

function materialsSnapshot(value: string): PromptSessionMaterialsSnapshot {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") return { terms: [], referenceIds: [] };
    const record = parsed as {
      terms?: unknown;
      referenceIds?: unknown;
      knowledgeModuleIds?: unknown;
    };
    return {
      terms: Array.isArray(record.terms) ? record.terms as PromptSessionMaterialsSnapshot["terms"] : [],
      referenceIds: Array.isArray(record.referenceIds)
        ? record.referenceIds.filter((id): id is string => typeof id === "string")
        : [],
      ...(Array.isArray(record.knowledgeModuleIds)
        ? {
            knowledgeModuleIds: record.knowledgeModuleIds.filter(
              (id): id is string => typeof id === "string",
            ),
          }
        : {}),
    };
  } catch {
    return { terms: [], referenceIds: [] };
  }
}

function routeSnapshot(value: string | null): PromptSessionRouteSnapshot | undefined {
  if (!value) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") return undefined;
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.filePath !== "string" ||
      typeof record.plan !== "string" ||
      (record.routeSource !== "model" && record.routeSource !== "fallback")
    ) {
      return undefined;
    }
    return {
      filePath: record.filePath,
      plan: record.plan,
      routeSource: record.routeSource,
      warnings: Array.isArray(record.warnings)
        ? record.warnings.filter((entry): entry is string => typeof entry === "string")
        : [],
      ...(typeof record.promptTokens === "number" ? { promptTokens: record.promptTokens } : {}),
      ...(record.tokenMethod === "tokenizer" || record.tokenMethod === "estimate"
        ? { tokenMethod: record.tokenMethod }
        : {}),
    };
  } catch {
    return undefined;
  }
}

function toSummary(row: SessionRow): PromptSessionSummary {
  return {
    id: row.id,
    title: row.title,
    skillPackId: row.skill_pack_id,
    llmModelId: row.llm_model_id,
    messageCount: row.message_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRecord(row: SessionRow): PromptSessionRecord {
  return {
    ...toSummary(row),
    messages: storedMessages(row.messages_json),
    materials: materialsSnapshot(row.materials_json),
    ...(routeSnapshot(row.route_json) ? { route: routeSnapshot(row.route_json) } : {}),
    ...(typeof row.context_tokens === "number"
      ? { contextTokens: row.context_tokens }
      : {}),
  };
}

export class PromptSessionDB {
  constructor(private readonly db: Database.Database) {}

  list(): PromptSessionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM prompt_sessions
          ORDER BY updated_at DESC, id DESC`,
      )
      .all() as SessionRow[];
    return rows.map(toSummary);
  }

  get(id: string): PromptSessionRecord | null {
    const row = this.db
      .prepare("SELECT * FROM prompt_sessions WHERE id = ?")
      .get(id) as SessionRow | undefined;
    return row ? toRecord(row) : null;
  }

  save(input: PromptSessionSaveRequest): PromptSessionRecord {
    const now = Date.now();
    const existing = input.id ? this.get(input.id) : null;
    const id = existing?.id ?? input.id?.trim() ?? randomUUID();
    const title = input.title?.trim() || existing?.title || "Untitled session";
    this.db
      .prepare(
        `INSERT INTO prompt_sessions (
           id, title, skill_pack_id, llm_model_id, message_count,
           messages_json, materials_json, route_json, context_tokens,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           skill_pack_id = excluded.skill_pack_id,
           llm_model_id = excluded.llm_model_id,
           message_count = excluded.message_count,
           messages_json = excluded.messages_json,
           materials_json = excluded.materials_json,
           route_json = excluded.route_json,
           context_tokens = excluded.context_tokens,
           updated_at = excluded.updated_at`,
      )
      .run(
        id,
        title,
        input.skillPackId,
        input.llmModelId,
        input.messages.length,
        JSON.stringify(input.messages),
        JSON.stringify(input.materials ?? { terms: [], referenceIds: [] }),
        input.route ? JSON.stringify(input.route) : null,
        input.contextTokens ?? null,
        existing?.createdAt ?? now,
        now,
      );
    const saved = this.get(id);
    if (!saved) throw new Error(`Session could not be stored: ${id}`);
    return saved;
  }

  rename(id: string, title: string): PromptSessionRecord | null {
    const nextTitle = title.trim();
    if (!nextTitle) throw new Error("Session title is required");
    const result = this.db
      .prepare("UPDATE prompt_sessions SET title = ?, updated_at = ? WHERE id = ?")
      .run(nextTitle, Date.now(), id);
    return Number(result.changes ?? 0) > 0 ? this.get(id) : null;
  }

  delete(id: string): boolean {
    const result = this.db.prepare("DELETE FROM prompt_sessions WHERE id = ?").run(id);
    return Number(result.changes ?? 0) > 0;
  }
}