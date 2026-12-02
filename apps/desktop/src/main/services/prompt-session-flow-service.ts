import { PromptScriptFlowDB } from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import { migrateLegacyScriptFlow } from "@prompthub/core";
import type { PromptFlow } from "@prompthub/shared/types";

/**
 * One v2 flow per session, stored in its own row: the unsaved session uses the
 * `session-draft` owner, and a saved session keeps its raw id. The orchestrator
 * assistant uses `draft` and the orchestrator APIs, so the two cannot collide.
 */
export const SESSION_FLOW_DRAFT_ID = "session-draft";

function storageId(sessionId: string | null): string {
  if (!sessionId) return SESSION_FLOW_DRAFT_ID;
  const id = sessionId.trim();
  if (!id || id === SESSION_FLOW_DRAFT_ID) {
    throw new Error("A saved session id is required");
  }
  return id;
}

/**
 * Reads one session flow, migrating a legacy four-stage row on the way. A row
 * that exists but cannot be read as a flow is an error, never an empty result:
 * otherwise the next save would replace history the user can no longer see.
 */
export function getSessionFlow(
  db: Database.Database,
  sessionId: string | null,
): PromptFlow | null {
  const store = new PromptScriptFlowDB(db);
  const stored = store.get(storageId(sessionId));
  if (stored === null) return null;
  const migrated = migrateLegacyScriptFlow(stored);
  if (!migrated) {
    throw new Error(
      "Stored session flow has an unsupported schema; refusing to replace it",
    );
  }
  return migrated;
}

/** Stores a validated v2 flow; a payload that is not a flow is rejected. */
export function saveSessionFlow(
  db: Database.Database,
  sessionId: string | null,
  value: unknown,
): PromptFlow {
  const store = new PromptScriptFlowDB(db);
  const migrated = migrateLegacyScriptFlow(value);
  if (!migrated) throw new Error("Session flow must be a v2 object");
  store.save(migrated, storageId(sessionId));
  return migrated;
}

/**
 * Hands the unsaved-session flow to its saved session id. A missing draft, an
 * occupied target or a same-id move all leave storage unchanged.
 */
export function moveSessionFlow(
  db: Database.Database,
  sessionId: string,
): void {
  new PromptScriptFlowDB(db).move(SESSION_FLOW_DRAFT_ID, storageId(sessionId));
}