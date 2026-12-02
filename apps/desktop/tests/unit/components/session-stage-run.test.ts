import { describe, expect, it } from "vitest";
import { createUnitMaterials } from "@prompthub/core/prompt-script-flow";
import {
  buildSessionStageSystem,
  buildSessionStageUserMessage,
  resolveSessionStageBlockers,
} from "../../../src/renderer/components/prompt/session-stage-run";

const base = {
  skillContent: "# Skill\nFollow the method.",
  upstream: "Outline v1",
  draft: "",
  shotCount: 6,
  durationSeconds: 8,
  materials: createUnitMaterials("text"),
};

describe("session stage run prompts", () => {
  it("adds the stage contract to the skill system", () => {
    const system = buildSessionStageSystem({ ...base, stage: "storyboard" });
    expect(system).toContain("Follow the method.");
    expect(system).toContain("exactly 6 shots");
  });

  it("asks for text, not a JSON payload, in the session stage contract", () => {
    const script = buildSessionStageSystem({ ...base, stage: "script" });
    expect(script).toContain("scene heading");
    expect(script).not.toContain("completePrompt");
    expect(script).not.toMatch(/JSON object/i);

    const storyboard = buildSessionStageSystem({
      ...base,
      stage: "storyboard",
    });
    expect(storyboard).toContain("exactly 6 shots");
    expect(storyboard).not.toContain("completePrompt");
    expect(storyboard).not.toMatch(/JSON object/i);
  });

  it("builds a timed plain-text unit contract", () => {
    const system = buildSessionStageSystem({ ...base, stage: "unit" });
    expect(system).toContain("for 8 seconds");
    expect(system).toContain("split into 6 timed shots");
    // Text materials add no frame guidance.
    expect(system).not.toMatch(/first frame/i);
  });

  it("adds the first-frame continuation rule for a first-frame unit", () => {
    const system = buildSessionStageSystem({
      ...base,
      stage: "unit",
      materials: createUnitMaterials("first-frame"),
    });
    expect(system).toContain("continues from the supplied first frame");
  });

  it("passes upstream and draft into the user message", () => {
    const message = buildSessionStageUserMessage({
      ...base,
      stage: "storyboard",
      draft: "1. wide shot",
    });
    expect(message).toContain("Outline v1");
    expect(message).toContain("1. wide shot");
    expect(message).toContain("storyboard");
  });

  it("asks for final text only", () => {
    const message = buildSessionStageUserMessage({ ...base, stage: "outline" });
    expect(message).toContain("Write only the final outline text.");
    expect(message).not.toContain("Upstream");
  });

  it("blocks a missing upstream, bad duration and missing unit slots", () => {
    expect(
      resolveSessionStageBlockers({
        ...base,
        stage: "script",
        upstream: "",
        llmModelId: "m",
      }),
    ).toContain("upstream");
    expect(
      resolveSessionStageBlockers({
        ...base,
        stage: "unit",
        durationSeconds: 16,
        llmModelId: "m",
      }),
    ).toContain("duration");
    const firstFrame = createUnitMaterials("first-frame");
    expect(
      resolveSessionStageBlockers({
        ...base,
        stage: "unit",
        materials: firstFrame,
        llmModelId: "m",
      }),
    ).toContain("materials");
    expect(
      resolveSessionStageBlockers({
        ...base,
        stage: "unit",
        materials: firstFrame,
        llmModelId: "",
      }),
    ).toEqual(expect.arrayContaining(["model", "materials"]));
  });

  it("blocks a missing model and skill", () => {
    expect(
      resolveSessionStageBlockers({
        ...base,
        stage: "outline",
        llmModelId: "  ",
      }),
    ).toEqual(["model"]);
    expect(
      resolveSessionStageBlockers({
        ...base,
        stage: "outline",
        skillContent: " ",
        llmModelId: "m",
      }),
    ).toEqual(["skill"]);
  });

  it("allows a selected skill whose content is prepared on demand", () => {
    expect(
      resolveSessionStageBlockers({
        ...base,
        stage: "outline",
        skillContent: "",
        skillSelected: true,
        llmModelId: "m",
      }),
    ).toEqual([]);
  });

  it("does not apply the unit checks to earlier stages", () => {
    expect(
      resolveSessionStageBlockers({
        ...base,
        stage: "outline",
        durationSeconds: 99,
        materials: createUnitMaterials("first-frame"),
        llmModelId: "m",
      }),
    ).toEqual([]);
  });

  it("orders blockers so the first one is the next action", () => {
    expect(
      resolveSessionStageBlockers({
        ...base,
        stage: "script",
        upstream: "",
        llmModelId: "",
      }),
    ).toEqual(["model", "upstream"]);
    expect(
      resolveSessionStageBlockers({
        ...base,
        stage: "unit",
        durationSeconds: 99,
        materials: createUnitMaterials("first-frame"),
        llmModelId: "",
      }),
    ).toEqual(["model", "duration", "materials"]);
  });

  it("clears every blocker for a ready unit", () => {
    const materials = createUnitMaterials("first-frame");
    materials.slots[0].fileName = "frame.png";
    expect(
      resolveSessionStageBlockers({
        ...base,
        stage: "unit",
        materials,
        llmModelId: "m",
      }),
    ).toEqual([]);
  });
});
