import { randomUUID } from "node:crypto";
import type Database from "./adapter";
import type {
  PromptOrchestrationRunRecord,
  PromptOrchestrationRunSummary,
} from "@prompthub/shared/types";

export const PROMPT_ORCHESTRATION_RUNS_SCHEMA = `
CREATE TABLE IF NOT EXISTS prompt_orchestration_runs (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  mode TEXT NOT NULL,
  skill TEXT NOT NULL,
  output_format TEXT,
  guidance_mode TEXT,
  status TEXT NOT NULL,
  model_id TEXT,
  duration_ms INTEGER,
  prompt_excerpt TEXT NOT NULL,
  result_excerpt TEXT NOT NULL,
  contract_json TEXT,
  evidence_json TEXT,
  assembly_json TEXT,
  load_json TEXT,
  retrieval_summary_json TEXT,
  warnings_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_prompt_orchestration_runs_time
  ON prompt_orchestration_runs(created_at DESC, id DESC);
`;

const MAX_RUNS = 200;

export function migratePromptOrchestrationRuns(db: Database.Database): void {
  db.exec(PROMPT_ORCHESTRATION_RUNS_SCHEMA);
}

interface RunRow {
  id: string;
  created_at: number;
  mode: string;
  skill: string;
  output_format: string | null;
  guidance_mode: string | null;
  status: string;
  model_id: string | null;
  duration_ms: number | null;
  prompt_excerpt: string;
  result_excerpt: string;
  contract_json: string | null;
  evidence_json: string | null;
  assembly_json: string | null;
  load_json: string | null;
  retrieval_summary_json: string | null;
  warnings_json: string;
}

function parsed<T>(value: string | null): T | undefined {
  if (!value) return undefined;
  try {
    return JSON.parse(value) as T;
  } catch {
    return undefined;
  }
}

function toSummary(row: RunRow): PromptOrchestrationRunSummary {
  return {
    id: row.id,
    createdAt: row.created_at,
    mode: row.mode,
    skill: row.skill,
    ...(row.output_format ? { outputFormat: row.output_format } : {}),
    ...(row.guidance_mode ? { guidanceMode: row.guidance_mode } : {}),
    status: row.status,
    ...(row.model_id ? { modelId: row.model_id } : {}),
    ...(typeof row.duration_ms === "number" ? { durationMs: row.duration_ms } : {}),
    promptExcerpt: row.prompt_excerpt,
    resultExcerpt: row.result_excerpt,
  };
}

function toRecord(row: RunRow): PromptOrchestrationRunRecord {
  return {
    ...toSummary(row),
    ...(parsed<PromptOrchestrationRunRecord["taskContract"]>(row.contract_json)
      ? { taskContract: parsed(row.contract_json) }
      : {}),
    ...(parsed<PromptOrchestrationRunRecord["evidence"]>(row.evidence_json)
      ? { evidence: parsed(row.evidence_json) }
      : {}),
    ...(parsed<PromptOrchestrationRunRecord["assembly"]>(row.assembly_json)
      ? { assembly: parsed(row.assembly_json) }
      : {}),
    ...(parsed<PromptOrchestrationRunRecord["load"]>(row.load_json)
      ? { load: parsed(row.load_json) }
      : {}),
    ...(parsed<PromptOrchestrationRunRecord["retrievalSummary"]>(row.retrieval_summary_json)
      ? { retrievalSummary: parsed(row.retrieval_summary_json) }
      : {}),
    warnings: parsed<string[]>(row.warnings_json) ?? [],
  };
}

export type PromptOrchestrationRunInput = Omit<
  PromptOrchestrationRunRecord,
  "id" | "createdAt"
> & { id?: string; createdAt?: number };

export class PromptOrchestrationRunDB {
  constructor(private readonly db: Database.Database) {}

  add(input: PromptOrchestrationRunInput): PromptOrchestrationRunRecord {
    const id = input.id?.trim() || randomUUID();
    const createdAt = input.createdAt ?? Date.now();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO prompt_orchestration_runs (
             id, created_at, mode, skill, output_format, guidance_mode, status,
             model_id, duration_ms, prompt_excerpt, result_excerpt, contract_json,
             evidence_json, assembly_json, load_json, retrieval_summary_json,
             warnings_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          createdAt,
          input.mode,
          input.skill,
          input.outputFormat ?? null,
          input.guidanceMode ?? null,
          input.status,
          input.modelId ?? null,
          input.durationMs ?? null,
          input.promptExcerpt,
          input.resultExcerpt,
          input.taskContract ? JSON.stringify(input.taskContract) : null,
          input.evidence ? JSON.stringify(input.evidence) : null,
          input.assembly ? JSON.stringify(input.assembly) : null,
          input.load ? JSON.stringify(input.load) : null,
          input.retrievalSummary ? JSON.stringify(input.retrievalSummary) : null,
          JSON.stringify(input.warnings ?? []),
        );
      // A run that a saved Prompt, feedback row or test history still points at
      // is part of the traceability chain and must survive the retention trim.
      this.db
        .prepare(
          `DELETE FROM prompt_orchestration_runs
            WHERE id NOT IN (
              SELECT id FROM prompt_orchestration_runs
              ORDER BY created_at DESC, id DESC LIMIT ?
            )
            AND id NOT IN (
              SELECT orchestration_run_id FROM prompts
              WHERE orchestration_run_id IS NOT NULL
            )
            AND id NOT IN (
              SELECT run_id FROM prompt_orchestration_feedback
              WHERE run_id IS NOT NULL
            )
            AND id NOT IN (
              SELECT run_id FROM prompt_test_runs
              WHERE run_id IS NOT NULL
            )`,
        )
        .run(MAX_RUNS);
    })();
    const record = this.get(id);
    if (!record) throw new Error(`Orchestration run was not stored: ${id}`);
    return record;
  }

  get(id: string): PromptOrchestrationRunRecord | null {
    const row = this.db
      .prepare("SELECT * FROM prompt_orchestration_runs WHERE id = ?")
      .get(id) as RunRow | undefined;
    return row ? toRecord(row) : null;
  }

  list(limit = 50): PromptOrchestrationRunRecord[] {
    const safeLimit = Math.max(1, Math.min(MAX_RUNS, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM prompt_orchestration_runs
          ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .all(safeLimit) as RunRow[];
    return rows.map(toRecord);
  }
}