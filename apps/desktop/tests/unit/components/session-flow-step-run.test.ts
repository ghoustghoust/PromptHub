import { describe, expect, it } from "vitest";
import {
  createPromptFlow,
  recordPromptFlowStep,
  skipPromptFlowStep,
} from "@prompthub/core/prompt-flow";
import { parsePromptFlowTemplate } from "@prompthub/core/prompt-flow-template";
import {
  DEFAULT_SCRIPT_SHOT_COUNT,
  DEFAULT_UNIT_DURATION_SECONDS,
  createUnitMaterials,
} from "@prompthub/core/prompt-script-flow";
import type {
  PromptFlowStep,
  PromptScriptRunSnapshot,
} from "@prompthub/shared/types";
import {
  buildFlowStepSystem,
  buildFlowStepUserMessage,
  buildFlowUpstream,
  dependencyIsReady,
  planFlowStepCompletion,
  resolveFlowStepBlockers,
  resolveFlowUnitSettings,
  withUnitDuration,
  withUnitMaterialSlot,
  withUnitMode,
  type SessionFlowStepRunInput,
  unitDialogueSatisfied,
} from "../../../src/renderer/components/prompt/session-flow-step-run";

const template = parsePromptFlowTemplate({
  id: "demo",
  title: "Demo",
  version: 1,
  steps: [
    { id: "a", title: "A", kind: "text", dependsOn: [] },
    { id: "b", title: "B", kind: "text", optional: true, dependsOn: ["a"] },
    {
      id: "c",
      title: "C",
      kind: "text",
      dependsOn: ["a", "b"],
      guidance: "Write the steps as a shot list.",
    },
  ],
});

const unitStep: PromptFlowStep = {
  id: "unit",
  title: "Unit",
  kind: "unit",
  dependsOn: [],
};

const run: PromptScriptRunSnapshot = {
  modelId: "model-a",
  contextTokens: 32768,
  elapsedMs: 1200,
  generatedAt: "2026-12-05T00:00:00.000Z",
};

const base: SessionFlowStepRunInput = {
  step: template.steps[0] ?? unitStep,
  skillContent: "# Skill\nFollow the method.",
  skillSelected: true,
  upstream: "",
  draft: "",
  settings: {},
  llmModelId: "model-a",
};

describe("flow step dependency gate", () => {
  it("accepts a step without dependencies and no flow", () => {
    expect(dependencyIsReady(null, template.steps[0] ?? unitStep)).toBe(true);
    expect(dependencyIsReady(null, template.steps[1] ?? unitStep)).toBe(false);
  });

  it("accepts a dependency with a version or a skipped optional step", () => {
    const flow = createPromptFlow(template);
    expect(dependencyIsReady(flow, template.steps[1] ?? unitStep)).toBe(false);
    const written = recordPromptFlowStep(flow, {
      stepId: "a",
      text: "A text",
    }).flow;
    expect(dependencyIsReady(written, template.steps[1] ?? unitStep)).toBe(
      true,
    );
    const skipped = skipPromptFlowStep(flow, "b");
    // C depends on A and B; B was left out, A still has no version.
    expect(dependencyIsReady(skipped, template.steps[2] ?? unitStep)).toBe(
      false,
    );
    const both = recordPromptFlowStep(skipped, {
      stepId: "a",
      text: "A text",
    }).flow;
    expect(dependencyIsReady(both, template.steps[2] ?? unitStep)).toBe(true);
  });
});

describe("flow step system prompt", () => {
  it("adds the skill and the step guidance to a text step", () => {
    const system = buildFlowStepSystem({
      ...base,
      step: template.steps[2] ?? unitStep,
    });
    expect(system).toContain("Follow the method.");
    expect(system).toContain("Write the steps as a shot list.");
    expect(system).toContain("Write only the final text for this step.");
  });

  it("asks for the step text when the template has no guidance", () => {
    const system = buildFlowStepSystem(base);
    expect(system).toContain("Follow the method.");
    expect(system).toContain("A");
    expect(system).not.toContain("shot list");
  });

  it("builds a timed plain-text unit contract from the step settings", () => {
    const system = buildFlowStepSystem({
      ...base,
      step: unitStep,
      upstream: "A scene.",
      settings: { durationSeconds: 8, shotCount: 6 },
    });
    expect(system).toContain("for 8 seconds");
    expect(system).toContain("split into 6 timed shots");
    expect(system).not.toMatch(/first frame/i);
  });

  it("adds the first-frame rule for a first-frame unit", () => {
    const system = buildFlowStepSystem({
      ...base,
      step: unitStep,
      settings: { materials: createUnitMaterials("first-frame") },
    });
    expect(system).toContain("continues from the supplied first frame");
  });
});

describe("flow step user message", () => {
  it("passes upstream, the draft and the step title", () => {
    const message = buildFlowStepUserMessage({
      ...base,
      step: template.steps[2] ?? unitStep,
      upstream: "A: a scene",
      draft: "1. wide shot",
    });
    expect(message).toContain("Upstream:\nA: a scene");
    expect(message).toContain("Current C draft:\n1. wide shot");
    expect(message).toContain("Return the complete C text.");
  });

  it("asks only for the step text when there is no upstream or draft", () => {
    const message = buildFlowStepUserMessage(base);
    expect(message).toBe("Return the complete A text.");
  });
});

describe("flow step blockers", () => {
  it("orders blockers so the first one is the next action", () => {
    expect(
      resolveFlowStepBlockers({
        ...base,
        llmModelId: "",
        skillContent: "",
        skillSelected: false,
        flow: createPromptFlow(template),
        step: template.steps[1] ?? unitStep,
      }),
    ).toEqual(["model", "skill", "dependency"]);
  });

  it("blocks an ownerless flow until a Skill is bound", () => {
    expect(
      resolveFlowStepBlockers({
        ...base,
        flow: createPromptFlow(template),
        step: template.steps[0] ?? unitStep,
        ownerMissing: true,
      }),
    ).toEqual(["skillOwnerMissing"]);
    expect(
      resolveFlowStepBlockers({
        ...base,
        flow: createPromptFlow(template, "skill-a"),
        step: template.steps[0] ?? unitStep,
        ownerMissing: true,
      }),
    ).toEqual([]);
  });

  it("reports a bad unit duration and missing material slots", () => {
    expect(
      resolveFlowStepBlockers({
        ...base,
        step: unitStep,
        settings: {
          durationSeconds: 16,
          materials: createUnitMaterials("first-frame"),
        },
      }),
    ).toEqual(["duration", "materials"]);
  });

  it("clears every blocker for a ready unit", () => {
    const materials = createUnitMaterials("first-frame");
    const slot = materials.slots[0];
    if (slot) slot.fileName = "frame.png";
    expect(
      resolveFlowStepBlockers({
        ...base,
        step: unitStep,
        settings: { durationSeconds: 8, materials },
      }),
    ).toEqual([]);
  });

  it("does not apply the unit checks to a text step", () => {
    expect(
      resolveFlowStepBlockers({
        ...base,
        step: template.steps[0] ?? unitStep,
        settings: {
          durationSeconds: 99,
          materials: createUnitMaterials("first-frame"),
        },
      }),
    ).toEqual([]);
  });
});

describe("flow step upstream text", () => {
  it("joins the completed dependencies under their step titles", () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "a", text: "A text" }).flow;
    expect(buildFlowUpstream(flow, template.steps[1] ?? unitStep)).toBe(
      "A:\nA text",
    );
  });

  it("leaves a skipped dependency out of the upstream text", () => {
    let flow = createPromptFlow(template);
    flow = skipPromptFlowStep(flow, "b");
    flow = recordPromptFlowStep(flow, { stepId: "a", text: "A text" }).flow;
    expect(buildFlowUpstream(flow, template.steps[2] ?? unitStep)).toBe(
      "A:\nA text",
    );
  });

  it("has no upstream before a flow exists or for the first step", () => {
    expect(buildFlowUpstream(null, template.steps[0] ?? unitStep)).toBe("");
    expect(
      buildFlowUpstream(
        createPromptFlow(template),
        template.steps[0] ?? unitStep,
      ),
    ).toBe("");
  });
});

describe("flow step completion plan", () => {
  it("saves a finished run with its text and snapshot", () => {
    expect(
      planFlowStepCompletion({
        text: "A finished step.",
        truncated: false,
        canceled: false,
        run,
      }),
    ).toEqual({ action: "save", text: "A finished step.", run });
  });

  it("keeps a canceled run as a draft and saves nothing", () => {
    expect(
      planFlowStepCompletion({
        text: "half written",
        truncated: false,
        canceled: true,
        run,
      }),
    ).toEqual({ action: "keep-draft", draft: "half written" });
  });

  it("still saves a truncated run, whose snapshot marks the truncation", () => {
    const truncatedRun: PromptScriptRunSnapshot = { ...run, truncated: true };
    expect(
      planFlowStepCompletion({
        text: "A cut-off unit.",
        truncated: true,
        canceled: false,
        run: truncatedRun,
      }),
    ).toEqual({ action: "save", text: "A cut-off unit.", run: truncatedRun });
  });
});

describe("flow unit settings", () => {
  it("resolves the defaults a unit run reads", () => {
    const resolved = resolveFlowUnitSettings({});
    expect(resolved.shotCount).toBe(DEFAULT_SCRIPT_SHOT_COUNT);
    expect(resolved.durationSeconds).toBe(DEFAULT_UNIT_DURATION_SECONDS);
    expect(resolved.materials).toEqual(createUnitMaterials("text"));
    expect(resolved.dialogue).toBe("optional");
  });

  it("uses unit params as defaults until the user overrides them", () => {
    const step: PromptFlowStep = {
      id: "unit",
      title: "Unit",
      kind: "unit",
      dependsOn: [],
      params: {
        durationSeconds: 6,
        shotCount: 4,
        dialogue: "required",
        aspectRatio: "16:9",
        resolution: "1920x1080",
        imageMode: "first-frame",
      },
    };
    expect(resolveFlowUnitSettings({}, step)).toMatchObject({
      durationSeconds: 6,
      shotCount: 4,
      dialogue: "required",
      aspectRatio: "16:9",
      resolution: "1920x1080",
      materials: expect.objectContaining({ mode: "first-frame" }),
    });
    expect(resolveFlowUnitSettings({ durationSeconds: 9 }, step)).toMatchObject({
      durationSeconds: 9,
      dialogue: "required",
    });
  });

  it("keeps a stored duration as written so an invalid one stays visible", () => {
    expect(
      resolveFlowUnitSettings({ durationSeconds: 99 }).durationSeconds,
    ).toBe(99);
  });

  it("writes one duration without dropping the other settings", () => {
    expect(withUnitDuration({ shotCount: 4 }, 9)).toEqual({
      shotCount: 4,
      durationSeconds: 9,
    });
  });

  it("rebuilds the slots of the material mode the user picked", () => {
    const materials = createUnitMaterials("references", 2);
    const first = materials.slots[0];
    if (first) first.fileName = "ref-1.png";
    const next = withUnitMode(
      {
        materials: {
          ...materials,
          slots: materials.slots.map((slot) => ({ ...slot })),
        },
      },
      "first-last",
    );
    expect(next.materials?.mode).toBe("first-last");
    expect(next.materials?.slots.map((slot) => slot.kind)).toEqual([
      "first-frame",
      "last-frame",
    ]);
  });

  it("fills and clears one material slot", () => {
    const filled = withUnitMaterialSlot(
      { materials: createUnitMaterials("first-frame") },
      "first-frame",
      undefined,
      { fileName: "frame.png", label: "frame.png" },
    );
    expect(filled.materials?.slots[0]?.fileName).toBe("frame.png");
    const cleared = withUnitMaterialSlot(filled, "first-frame", undefined, {
      fileName: undefined,
      label: undefined,
    });
    expect(cleared.materials?.slots[0]?.fileName).toBeUndefined();
  });

  it("recognizes speaker lines but not time ranges", () => {
    expect(unitDialogueSatisfied("0-3s: 雨夜市场街，信使走入。")).toBe(false);
    expect(unitDialogueSatisfied("信使：把信封塞进门缝。")).toBe(true);
    expect(unitDialogueSatisfied("Dialogue: courier asks for the address.")).toBe(true);
    expect(unitDialogueSatisfied("分镜1 | 特写 | 平视 | 固定 | 信封 | 2s")).toBe(false);
  });
});
