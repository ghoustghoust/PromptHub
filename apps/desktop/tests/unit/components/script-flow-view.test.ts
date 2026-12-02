import { describe, expect, it } from "vitest";
import {
  createScriptFlow,
  createUnitMaterials,
  recordScriptStep,
} from "@prompthub/core/prompt-script-flow";
import {
  canSaveStage,
  previousStageText,
  scriptStageStatus,
  stageVersions,
} from "../../../src/renderer/components/prompt/script-flow-view";

function filled(through: number) {
  let flow = createScriptFlow();
  const stages = ["outline", "script", "storyboard", "unit"] as const;
  for (let index = 0; index <= through; index += 1) {
    flow = recordScriptStep(flow, {
      stage: stages[index],
      text: `${stages[index]} text`,
      now: new Date(Date.UTC(2026, 10, index + 1)),
    }).flow;
  }
  return flow;
}

describe("script flow view", () => {
  it("marks stages empty, current and done", () => {
    const flow = filled(0);
    expect(scriptStageStatus(flow, "outline")).toBe("done");
    expect(scriptStageStatus(flow, "script")).toBe("next");
    expect(scriptStageStatus(flow, "storyboard")).toBe("empty");
    expect(scriptStageStatus(flow, "unit")).toBe("empty");
  });

  it("allows saving a stage only when its upstream exists or it has history", () => {
    const flow = filled(0);
    expect(canSaveStage(flow, "outline")).toBe(true);
    expect(canSaveStage(flow, "script")).toBe(true);
    expect(canSaveStage(flow, "storyboard")).toBe(false);
    expect(canSaveStage(flow, "unit")).toBe(false);
  });

  it("lists versions newest first with their full record", () => {
    let flow = filled(0);
    flow = recordScriptStep(flow, {
      stage: "outline",
      text: "outline v2",
      now: new Date(Date.UTC(2026, 10, 5)),
    }).flow;
    expect(stageVersions(flow, "outline")).toEqual([
      { version: 2, text: "outline v2", createdAt: "2026-11-05T00:00:00.000Z" },
      { version: 1, text: "outline text", createdAt: "2026-11-01T00:00:00.000Z" },
    ]);
    expect(stageVersions(flow, "unit")).toEqual([]);
  });

  it("keeps the run record a unit version was produced by", () => {
    const flow = recordScriptStep(filled(2), {
      stage: "unit",
      text: "0-8s wide.",
      now: new Date(Date.UTC(2026, 10, 5)),
      run: { modelId: "m", durationSeconds: 8, generatedAt: "2026-11-05T00:00:00.000Z" },
    }).flow;
    const [unit] = stageVersions(flow, "unit");
    expect(unit.run?.modelId).toBe("m");
    expect(unit.basedOn).toEqual({ storyboard: 1 });
  });

  it("returns copies that cannot mutate the stored flow", () => {
    const base = filled(2);
    const withMaterials = {
      ...base,
      settings: { ...base.settings, materials: createUnitMaterials("first-frame") },
    };
    const flow = recordScriptStep(withMaterials, {
      stage: "unit",
      text: "0-8s wide.",
      now: new Date(Date.UTC(2026, 10, 5)),
      run: { modelId: "m", durationSeconds: 8, generatedAt: "2026-11-05T00:00:00.000Z" },
    }).flow;

    const [unit] = stageVersions(flow, "unit");
    unit.text = "mutated";
    unit.basedOn = { storyboard: 99 };
    if (unit.materials) {
      unit.materials.mode = "references";
      unit.materials.slots.push({ kind: "reference", index: 1 });
    }
    if (unit.run) unit.run.modelId = "mutated";

    const stored = flow.versions.unit[0];
    expect(stored.text).toBe("0-8s wide.");
    expect(stored.basedOn?.storyboard).toBe(1);
    expect(stored.materials?.mode).toBe("first-frame");
    expect(stored.materials?.slots).toHaveLength(1);
    expect(stored.run?.modelId).toBe("m");
  });

  it("marks a stage stale when upstream moved on", () => {
    let flow = filled(1);
    expect(scriptStageStatus(flow, "script")).toBe("done");
    flow = recordScriptStep(flow, { stage: "outline", text: "outline v2" }).flow;
    expect(scriptStageStatus(flow, "outline")).toBe("done");
    expect(scriptStageStatus(flow, "script")).toBe("stale");
  });
});

describe("previous stage text", () => {
  it("gives the outline no upstream", () => {
    expect(previousStageText(filled(1), "outline")).toBe("");
  });

  it("uses the latest upstream version once the outline was rewritten", () => {
    const flow = recordScriptStep(filled(0), {
      stage: "outline",
      text: "outline v2",
      now: new Date(Date.UTC(2026, 10, 5)),
    }).flow;
    expect(previousStageText(flow, "script")).toBe("outline v2");
  });

  it("returns the latest text even when the downstream stage is stale", () => {
    let flow = filled(1);
    flow = recordScriptStep(flow, { stage: "outline", text: "outline v2" }).flow;
    expect(scriptStageStatus(flow, "script")).toBe("stale");
    expect(previousStageText(flow, "storyboard")).toBe("script text");
    expect(previousStageText(flow, "script")).toBe("outline v2");
  });

  it("returns empty text for a missing or empty flow", () => {
    expect(previousStageText(null, "script")).toBe("");
    expect(previousStageText(createScriptFlow(), "script")).toBe("");
    expect(previousStageText(createScriptFlow(), "unit")).toBe("");
  });
});