/** The orchestrator assistant drafts a script flow before a session exists. */
export const SCRIPT_FLOW_DRAFT_ID = "draft";

/**
 * Prompt Session flows use their own draft owner so an unsaved session flow can
 * never collide with the orchestrator draft that the assistant keeps editing.
 */
export const SESSION_FLOW_DRAFT_ID = "session-draft";

/** The single pre-session row that older builds stored under a legacy id. */
export const LEGACY_FLOW_ID = "default";

/** Owner id shape accepted by the flow table; ids are not file paths. */
export const SCRIPT_FLOW_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** Owner ids that belong to the flow store itself, not to a saved session. */
export const RESERVED_FLOW_OWNER_IDS: readonly string[] = Object.freeze([
  SCRIPT_FLOW_DRAFT_ID,
  SESSION_FLOW_DRAFT_ID,
  LEGACY_FLOW_ID,
]);

/**
 * Failure code for a flow that already belongs to another Skill. The renderer
 * shows a dedicated conflict notice instead of the generic flow error.
 */
export const FLOW_OWNER_CONFLICT_CODE = "FLOW_OWNER_CONFLICT";
