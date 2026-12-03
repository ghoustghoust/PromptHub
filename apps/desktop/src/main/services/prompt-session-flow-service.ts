import { PromptScriptFlowDB } from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import {
  bindPromptFlowOwner,
  flowNeedsOwnerBinding,
  migrateLegacyScriptFlow,
} from "@prompthub/core";
import {
  FLOW_OWNER_CONFLICT_CODE,
  RESERVED_FLOW_OWNER_IDS,
  SCRIPT_FLOW_ID_PATTERN,
  SESSION_FLOW_DRAFT_ID,
} from "@prompthub/shared/constants/prompt-script-flow";
import type { PromptFlow } from "@prompthub/shared/types";

/**
 * A flow already owned by another Skill was asked to change owner. It carries
 * its own code so the renderer can show the ownership conflict instead of the
 * generic flow failure.
 */
export class SessionFlowOwnerConflictError extends Error {
  readonly code = FLOW_OWNER_CONFLICT_CODE;

  constructor(message: string) {
    super(message);
    this.name = "SessionFlowOwnerConflictError";
  }
}

/**
 * One v2 flow per session, stored in its own row: the unsaved session uses the
 * `session-draft` owner, and a saved session keeps its raw id. The owners the
 * flow store itself uses (`draft`, `session-draft`, the legacy `default` row)
 * are reserved, so a session id can never read or replace another owner's flow.
 */
export { SESSION_FLOW_DRAFT_ID };

const UNREADABLE_STORED_FLOW =
  "Stored session flow is not valid JSON; refusing to read or replace it";
const UNSUPPORTED_STORED_FLOW =
  "Stored session flow has an unsupported schema; refusing to read or replace it";

function storageId(sessionId: string | null): string {
  if (sessionId === null) return SESSION_FLOW_DRAFT_ID;
  const id = sessionId.trim();
  if (!id) throw new Error("A saved session id is required");
  if (!SCRIPT_FLOW_ID_PATTERN.test(id)) {
    throw new Error(`Session flow id is invalid: ${id}`);
  }
  if (RESERVED_FLOW_OWNER_IDS.includes(id)) {
    throw new Error(`Session flow id is reserved: ${id}`);
  }
  return id;
}

/** Reads one stored flow, or throws when the row cannot be read as a flow. */
function readStoredFlow(
  store: PromptScriptFlowDB,
  flowId: string,
): PromptFlow | null {
  const stored = store.readStored(flowId);
  if (stored.state === "absent") return null;
  if (stored.state === "corrupt") throw new Error(UNREADABLE_STORED_FLOW);
  const migrated = migrateLegacyScriptFlow(stored.value);
  if (!migrated) throw new Error(UNSUPPORTED_STORED_FLOW);
  return migrated;
}

/**
 * Reads one session flow, migrating a legacy four-stage row on the way. A row
 * that exists but cannot be read as a flow is an error, never an empty result.
 */
export function getSessionFlow(
  db: Database.Database,
  sessionId: string | null,
): PromptFlow | null {
  return readStoredFlow(new PromptScriptFlowDB(db), storageId(sessionId));
}

/**
 * Stores a validated v2 flow. The existing row is read first: a row this build
 * cannot read back is never overwritten, so unsupported or unparseable history
 * is not destroyed by the next save. The flow owner travels with the flow; an
 * unowned flow omits the field instead of storing `null`.
 */
export function saveSessionFlow(
  db: Database.Database,
  sessionId: string | null,
  value: unknown,
): PromptFlow {
  const id = storageId(sessionId);
  if (sessionId !== null) {
    const existing = db.get("SELECT id FROM prompt_sessions WHERE id = ?", [id]);
    if (!existing) throw new Error(`Session does not exist: ${id}`);
  }
  const migrated = migrateLegacyScriptFlow(value);
  if (!migrated) throw new Error("Session flow must be a v2 object");
  const store = new PromptScriptFlowDB(db);
  readStoredFlow(store, id);
  store.save(migrated, id);
  return migrated;
}

/**
 * Hands the unsaved-session flow to its saved session id. Returns true when the
 * draft row moved and false when there was no draft. A target that already owns
 * a flow is a conflict: renaming into it is refused by storage, and leaving the
 * draft behind would silently orphan it, so this throws instead.
 *
 * `expectedOwnerSkillId` is the Skill the caller believes owns the draft. A
 * supplied blank id is a caller mistake, not "no expectation": the bare form
 * omits the argument entirely, so a blank value is rejected instead of being
 * collapsed into an unowned attach. A draft owned by another Skill is never
 * handed over, so one Skill's flow cannot become another Skill's session. A
 * draft without an owner is bound to the expected Skill before it moves,
 * because an owned session must know which Skill its flow came from. A legacy
 * four-stage flow stays unbound unless the user explicitly binds it: it does
 * not belong to one Skill's method. The draft is read before the move, so a row
 * this build cannot parse is refused and stays where it was.
 */
export function moveSessionFlow(
  db: Database.Database,
  sessionId: string,
  expectedOwnerSkillId?: string,
): boolean {
  const target = storageId(sessionId);
  const store = new PromptScriptFlowDB(db);
  const expectedOwner =
    expectedOwnerSkillId === undefined ? "" : expectedOwnerSkillId.trim();
  if (expectedOwnerSkillId !== undefined && !expectedOwner) {
    throw new Error("Expected ownerSkillId must be a non-empty Skill id");
  }
  return db.transaction(() => {
    const draft = readStoredFlow(store, SESSION_FLOW_DRAFT_ID);
    if (!draft) return false;
    if (store.readStored(target).state !== "absent") {
      throw new Error(`Session ${target} already has a flow; refusing to overwrite it`);
    }
    const owner = draft.ownerSkillId?.trim() ?? "";
    if (expectedOwner && owner && owner !== expectedOwner) {
      throw new SessionFlowOwnerConflictError(
        `Session flow belongs to Skill ${owner}; refusing to attach it to ${expectedOwner}`,
      );
    }
    if (expectedOwner && flowNeedsOwnerBinding(draft)) {
      store.save(bindPromptFlowOwner(draft, expectedOwner), SESSION_FLOW_DRAFT_ID);
    }
    return store.move(SESSION_FLOW_DRAFT_ID, target);
  })();
}

/**
 * Records which Skill an unowned stored flow runs under. The binding is only
 * filled in, never transferred: a flow already owned by another Skill is a
 * conflict, and rebinding to the same owner changes nothing. A missing flow or
 * an unreadable row is an error, so no binding is written to a flow the app
 * cannot read back.
 *
 * An explicit request may bind a legacy four-stage flow: the owner-required
 * gate exempts legacy flows from automatic prompts, but a user who names a Skill
 * for one is making a valid choice and it is stored as any other binding.
 */
export function bindSessionFlowOwner(
  db: Database.Database,
  sessionId: string | null,
  skillId: string,
): PromptFlow {
  const owner = skillId.trim();
  if (!owner) throw new Error("A non-empty Skill id is required to bind a flow");
  const id = storageId(sessionId);
  const store = new PromptScriptFlowDB(db);
  return db.transaction(() => {
    const stored = readStoredFlow(store, id);
    if (!stored) throw new Error(`Session flow was not found: ${id}`);
    const existing = stored.ownerSkillId?.trim() ?? "";
    if (existing === owner) return stored;
    if (existing) {
      throw new SessionFlowOwnerConflictError(
        `Session flow already belongs to Skill ${existing}; refusing to rebind it to ${owner}`,
      );
    }
    const bound = bindPromptFlowOwner(stored, owner);
    store.save(bound, id);
    return bound;
  })();
}

/**
 * Explicitly transfers an owned flow to another Skill. The expected owner is
 * checked when supplied so a flow moved by another window cannot be rebound
 * silently. Flow data, versions and drafts are preserved.
 */
export function transferSessionFlowOwner(
  db: Database.Database,
  sessionId: string | null,
  skillId: string,
  expectedOwnerSkillId?: string,
): PromptFlow {
  const owner = skillId.trim();
  if (!owner) throw new Error("A non-empty Skill id is required to transfer a flow");
  const expected =
    expectedOwnerSkillId === undefined ? undefined : expectedOwnerSkillId.trim();
  if (expected !== undefined && !expected) {
    throw new Error("Expected ownerSkillId must be a non-empty Skill id");
  }
  const id = storageId(sessionId);
  const store = new PromptScriptFlowDB(db);
  return db.transaction(() => {
    const stored = readStoredFlow(store, id);
    if (!stored) throw new Error(`Session flow was not found: ${id}`);
    const current = stored.ownerSkillId?.trim() ?? "";
    if (expected !== undefined && current !== expected) {
      throw new SessionFlowOwnerConflictError(
        `Session flow owner changed from ${expected} to ${current || "none"}; refusing to transfer`,
      );
    }
    if (current === owner) return stored;
    const transferred = bindPromptFlowOwner(stored, owner);
    store.save(transferred, id);
    return transferred;
  })();
}

/**
 * Removes one stored session flow, readable or not. Every read and save refuses
 * a row this build cannot parse so history is never destroyed by accident; this
 * explicit reset is the one path allowed to drop it, and the user asks for it.
 * Returns true when a row was removed.
 */
export function deleteSessionFlow(
  db: Database.Database,
  sessionId: string | null,
): boolean {
  return new PromptScriptFlowDB(db).delete(storageId(sessionId));
}
