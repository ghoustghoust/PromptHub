import { describe, expect, it } from "vitest";
import { FLOW_OWNER_CONFLICT_CODE } from "@prompthub/shared/constants/prompt-script-flow";
import {
  SESSION_FLOW_GENERIC_ERROR_KEY,
  SESSION_STAGE_OVER_BUDGET,
  sessionFlowErrorKey,
} from "../../../src/renderer/components/prompt/session-flow-error";

describe("session flow error copy", () => {
  it("maps the codes the flow and the stage run write", () => {
    expect(sessionFlowErrorKey(SESSION_STAGE_OVER_BUDGET)).toBe("session.flow.error.overBudget");
    expect(
      sessionFlowErrorKey("SCRIPT_STAGE_OUT_OF_ORDER: Cannot start storyboard before script exists"),
    ).toBe("session.flow.error.outOfOrder");
    expect(sessionFlowErrorKey("SCRIPT_STAGE_MISSING_DEPENDENCY: depends on outline")).toBe(
      "session.flow.error.missingDependency",
    );
    expect(sessionFlowErrorKey("SCRIPT_STAGE_EMPTY: stage needs non-empty text")).toBe(
      "session.flow.error.emptyStage",
    );
    expect(sessionFlowErrorKey("SCRIPT_DURATION_INVALID: Unit duration must be a whole number")).toBe(
      "session.flow.error.duration",
    );
    expect(sessionFlowErrorKey("SCRIPT_RUN_SNAPSHOT_INVALID: modelId must be a non-empty string")).toBe(
      "session.flow.error.runSnapshot",
    );
    expect(sessionFlowErrorKey("SCRIPT_STAGE_UNKNOWN: Unknown script stage: act")).toBe(
      "session.flow.error.unknownStage",
    );
  });

  it("falls back to one generic key for an unrecognized message", () => {
    expect(sessionFlowErrorKey("Script flow row is corrupt")).toBe(SESSION_FLOW_GENERIC_ERROR_KEY);
    expect(sessionFlowErrorKey("Error: socket hang up")).toBe(SESSION_FLOW_GENERIC_ERROR_KEY);
    expect(sessionFlowErrorKey("")).toBe(SESSION_FLOW_GENERIC_ERROR_KEY);
  });

  it("names a reply code the renderer knows, before reading the message", () => {
    expect(
      sessionFlowErrorKey(
        "Session flow already belongs to Skill skill-b",
        FLOW_OWNER_CONFLICT_CODE,
      ),
    ).toBe("session.flow.error.ownerConflict");
    // An unknown reply code still falls back to the message's own code.
    expect(sessionFlowErrorKey(SESSION_STAGE_OVER_BUDGET, "SOMETHING_ELSE")).toBe(
      "session.flow.error.overBudget",
    );
  });
});
