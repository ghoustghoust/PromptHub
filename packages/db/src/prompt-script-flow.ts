import {
  LEGACY_FLOW_ID,
  RESERVED_FLOW_OWNER_IDS,
  SCRIPT_FLOW_DRAFT_ID,
  SCRIPT_FLOW_ID_PATTERN,
} from "@prompthub/shared/constants/prompt-script-flow";
import type Database from "./adapter";

/**
 * One durable row per script flow owner: the draft flow before a session exists,
 * then one row per session id. The flow is a task structure, so it is stored
 * whole rather than spread across the prompt library.
 *
 * Parsing lives in the service (core owns the flow rules); this layer only
 * keeps the JSON, so the db package does not depend on core.
 */
export const PROMPT_SCRIPT_FLOW_SCHEMA = `
CREATE TABLE IF NOT EXISTS prompt_script_flow (
  id TEXT PRIMARY KEY,
  flow_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

const MAX_FLOW_CHARS = 2_000_000;

/**
 * What one flow id currently holds. `absent` and `corrupt` are kept apart so a
 * caller can refuse to replace a row it cannot read; the v1 `get()` still folds
 * both into null.
 */
export type StoredScriptFlow =
  | { state: "absent" }
  | { state: "corrupt" }
  | { state: "stored"; value: unknown };

function requireFlowId(value: string): string {
  // Ids arrive from IPC and renderer state, so the type is checked before the
  // pattern: RegExp.test would coerce 42, true or ["draft"] into a valid id.
  if (typeof value !== "string" || !SCRIPT_FLOW_ID_PATTERN.test(value)) {
    throw new Error("Script flow id is invalid");
  }
  return value;
}

/** Creates the table and renames the single legacy row to the draft owner. */
export function migratePromptScriptFlow(db: Database.Database): void {
  db.exec(PROMPT_SCRIPT_FLOW_SCHEMA);
  db.prepare(
    `UPDATE prompt_script_flow SET id = ?
     WHERE id = ? AND NOT EXISTS (SELECT 1 FROM prompt_script_flow WHERE id = ?)`,
  ).run(SCRIPT_FLOW_DRAFT_ID, LEGACY_FLOW_ID, SCRIPT_FLOW_DRAFT_ID);
}

export class PromptScriptFlowDB {
  constructor(private readonly db: Database.Database) {}

  /**
   * Raw stored JSON for one flow, or null when absent or unreadable. Kept for
   * the v1 orchestrator read path; callers that must not destroy a row they
   * cannot read use `readStored` instead.
   */
  get(flowId: string = SCRIPT_FLOW_DRAFT_ID): unknown {
    const stored = this.readStored(flowId);
    return stored.state === "stored" ? stored.value : null;
  }

  /** Current state of one flow id: nothing, unparseable JSON, or the value. */
  readStored(flowId: string = SCRIPT_FLOW_DRAFT_ID): StoredScriptFlow {
    const row = this.db.get("SELECT flow_json FROM prompt_script_flow WHERE id = ?", [
      requireFlowId(flowId),
    ]) as { flow_json: string } | undefined;
    if (!row) return { state: "absent" };
    try {
      return { state: "stored", value: JSON.parse(row.flow_json) };
    } catch {
      return { state: "corrupt" };
    }
  }

  save(value: unknown, flowId: string = SCRIPT_FLOW_DRAFT_ID): unknown {
    const id = requireFlowId(flowId);
    const json = JSON.stringify(value);
    if (json.length > MAX_FLOW_CHARS) {
      throw new Error("Script flow exceeds its size limit");
    }
    this.db
      .prepare(
        `INSERT INTO prompt_script_flow (id, flow_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           flow_json = excluded.flow_json,
           updated_at = excluded.updated_at`,
      )
      .run(id, json, Date.now());
    return value;
  }

  /** Removes one flow. Returns false when nothing was stored under that id. */
  delete(flowId: string): boolean {
    const result = this.db
      .prepare("DELETE FROM prompt_script_flow WHERE id = ?")
      .run(requireFlowId(flowId));
    return result.changes > 0;
  }

  /**
   * Removes session-owned rows whose session no longer exists. Draft and
   * orchestrator rows are reserved and never touched. Returns the removed count.
   */
  deleteOrphanSessionFlows(): number {
    const reserved = new Set<string>(RESERVED_FLOW_OWNER_IDS);
    const sessionIds = new Set(
      (
        this.db.prepare("SELECT id FROM prompt_sessions").all() as Array<{ id: string }>
      ).map((row) => row.id),
    );
    const flowIds = (
      this.db.prepare("SELECT id FROM prompt_script_flow").all() as Array<{ id: string }>
    ).map((row) => row.id);
    const orphans = flowIds.filter((id) => !reserved.has(id) && !sessionIds.has(id));
    if (orphans.length === 0) return 0;
    return this.db.transaction(() => {
      const remove = this.db.prepare("DELETE FROM prompt_script_flow WHERE id = ?");
      for (const id of orphans) remove.run(id);
      return orphans.length;
    })();
  }

  /**
   * Hands one flow to another owner and leaves the source empty. Returns true
   * only when a row was actually renamed, so a missing source, an occupied
   * target or a no-op move (`from === to`) all report false and change nothing.
   */
  move(from: string, to: string): boolean {
    const source = requireFlowId(from);
    const target = requireFlowId(to);
    const result = this.db
      .prepare(
        `UPDATE prompt_script_flow SET id = ?
         WHERE id = ? AND NOT EXISTS (SELECT 1 FROM prompt_script_flow WHERE id = ?)`,
      )
      .run(target, source, target);
    return result.changes > 0;
  }
}
