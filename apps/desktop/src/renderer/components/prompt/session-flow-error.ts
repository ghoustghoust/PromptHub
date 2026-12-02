/**
 * Visible copy for the single-unit flow. A stored flow reports failures as
 * "CODE: detail" and a stage run as a bare code or a transport message; the
 * leading code picks the localized notice, and an unrecognized message never
 * puts its raw text on screen.
 */

/** Typed error code for a stage that does not fit its context window. */
export const SESSION_STAGE_OVER_BUDGET = "OVER_BUDGET";

/** Typed error code for a unit image the app could not store. */
export const SESSION_UNIT_IMAGE_FAILED = "UNIT_IMAGE_FAILED";

export const SESSION_FLOW_GENERIC_ERROR_KEY = "session.flow.error.generic";

const KNOWN_ERROR_KEYS: Record<string, string> = {
  [SESSION_STAGE_OVER_BUDGET]: "session.flow.error.overBudget",
  [SESSION_UNIT_IMAGE_FAILED]: "session.flow.error.unitImage",
  SCRIPT_STAGE_EMPTY: "session.flow.error.emptyStage",
  SCRIPT_STAGE_UNKNOWN: "session.flow.error.unknownStage",
  SCRIPT_STAGE_OUT_OF_ORDER: "session.flow.error.outOfOrder",
  SCRIPT_STAGE_MISSING_DEPENDENCY: "session.flow.error.missingDependency",
  SCRIPT_DURATION_INVALID: "session.flow.error.duration",
  SCRIPT_RUN_SNAPSHOT_INVALID: "session.flow.error.runSnapshot",
};

/** i18n key for a flow or stage-run error; unknown messages get the generic one. */
export function sessionFlowErrorKey(error: string): string {
  const code = error.split(":", 1)[0]?.trim() ?? "";
  return KNOWN_ERROR_KEYS[code] ?? SESSION_FLOW_GENERIC_ERROR_KEY;
}
