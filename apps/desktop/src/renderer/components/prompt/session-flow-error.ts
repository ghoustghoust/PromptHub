/**
 * Visible copy for the single-unit flow. A stored flow reports failures as
 * "CODE: detail" and a stage run as a bare code or a transport message; the
 * leading code picks the localized notice, and an unrecognized message never
 * puts its raw text on screen. A reply with its own code is matched on the code
 * first, so a conflict the service typed is named as itself even when its
 * message is only a sentence.
 */

import { FLOW_OWNER_CONFLICT_CODE } from "@prompthub/shared/constants/prompt-script-flow";

/** Typed error code for a stage that does not fit its context window. */
export const SESSION_STAGE_OVER_BUDGET = "OVER_BUDGET";

/** Typed error code for a unit image the app could not store. */
export const SESSION_UNIT_IMAGE_FAILED = "UNIT_IMAGE_FAILED";

/** Typed error code for a required unit with no speaker line. */
export const SESSION_UNIT_DIALOGUE_REQUIRED = "UNIT_DIALOGUE_REQUIRED";

/** Typed error code for a slot image the vision route could not describe. */
export const SESSION_UNIT_DESCRIBE_FAILED = "UNIT_DESCRIBE_FAILED";

export const SESSION_FLOW_GENERIC_ERROR_KEY = "session.flow.error.generic";

const KNOWN_ERROR_KEYS: Record<string, string> = {
  [SESSION_STAGE_OVER_BUDGET]: "session.flow.error.overBudget",
  [SESSION_UNIT_IMAGE_FAILED]: "session.flow.error.unitImage",
  [SESSION_UNIT_DIALOGUE_REQUIRED]: "session.flow.unit.dialogueRequired",
  [SESSION_UNIT_DESCRIBE_FAILED]: "session.attachment.describeFailed",
  SCRIPT_STAGE_EMPTY: "session.flow.error.emptyStage",
  SCRIPT_STAGE_UNKNOWN: "session.flow.error.unknownStage",
  SCRIPT_STAGE_OUT_OF_ORDER: "session.flow.error.outOfOrder",
  SCRIPT_STAGE_MISSING_DEPENDENCY: "session.flow.error.missingDependency",
  SCRIPT_DURATION_INVALID: "session.flow.error.duration",
  SCRIPT_RUN_SNAPSHOT_INVALID: "session.flow.error.runSnapshot",
};

/** Reply codes the renderer has dedicated copy for. */
const KNOWN_REPLY_CODE_KEYS: Record<string, string> = {
  [FLOW_OWNER_CONFLICT_CODE]: "session.flow.error.ownerConflict",
};

/**
 * i18n key for a flow or stage-run error. The reply code wins when it is one
 * this build names; otherwise the message's leading code is used, and an
 * unknown failure gets the generic one.
 */
export function sessionFlowErrorKey(error: string, code = ""): string {
  const byCode = KNOWN_REPLY_CODE_KEYS[code];
  if (byCode) return byCode;
  const leading = error.split(":", 1)[0]?.trim() ?? "";
  return KNOWN_ERROR_KEYS[leading] ?? SESSION_FLOW_GENERIC_ERROR_KEY;
}
