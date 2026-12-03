import { describe, expect, it } from "vitest";
import type {
  PromptFlow,
  PromptScriptRunSnapshot,
  PromptUnitMaterials,
} from "@prompthub/shared/types";
import {
  LEGACY_FLOW_TEMPLATE,
  bindPromptFlowOwner,
  canStartPromptFlowStep,
  createPromptFlow,
  currentPromptFlowVersion,
  flowNeedsOwnerBinding,
  migrateLegacyScriptFlow,
  nextPromptFlowStep,
  promptFlowHasContent,
  recordPromptFlowStep,
  skipPromptFlowStep,
  stalePromptFlowSteps,
  unskipPromptFlowStep,
} from "../src/prompt-flow";
import { parsePromptFlowTemplate } from "../src/prompt-flow-template";

const template = parsePromptFlowTemplate({
  id: "writing",
  title: "写作",
  version: 1,
  steps: [
    { id: "outline", title: "提纲", kind: "text", dependsOn: [] },
    {
      id: "draft",
      title: "初稿",
      kind: "text",
      optional: true,
      dependsOn: ["outline"],
    },
    {
      id: "polish",
      title: "润色",
      kind: "text",
      optional: true,
      dependsOn: ["draft"],
    },
    { id: "unit", title: "单元", kind: "unit", dependsOn: ["draft"] },
  ],
});

const materials: PromptUnitMaterials = {
  mode: "first-last",
  slots: [{ kind: "first-frame" }, { kind: "last-frame" }],
};

const run: PromptScriptRunSnapshot = {
  modelId: "chat-1",
  generatedAt: "2026-12-02T00:02:00.000Z",
};

describe("prompt flow rules", () => {
  it("records N steps in order and tracks basedOn ids", () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A" }).flow;
    const draft = recordPromptFlowStep(flow, { stepId: "draft", text: "B" });
    expect(draft.version.basedOn).toEqual({ outline: 1 });
    expect(currentPromptFlowVersion(draft.flow, "draft")?.text).toBe("B");
    expect(nextPromptFlowStep(draft.flow)).toBe("polish");
  });

  it("skips an optional step and lets its dependents run", () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A" }).flow;
    flow = skipPromptFlowStep(flow, "draft");
    expect(flow.skipped).toEqual(["draft"]);
    const unit = recordPromptFlowStep(flow, { stepId: "unit", text: "U" });
    expect(unit.flow.skipped).toContain("draft");
    expect(unit.version.basedOn).toEqual({});
  });

  it("reports whether a flow holds any saved version", () => {
    expect(promptFlowHasContent(null)).toBe(false);
    const empty = createPromptFlow(template);
    expect(promptFlowHasContent(empty)).toBe(false);
    const settingsOnly: PromptFlow = {
      ...empty,
      settings: { outline: { shotCount: 4 } },
    };
    expect(promptFlowHasContent(settingsOnly)).toBe(false);
    expect(
      promptFlowHasContent(
        recordPromptFlowStep(empty, { stepId: "outline", text: "A" }).flow,
      ),
    ).toBe(true);
  });

  it("only skips optional steps and can unskip them again", () => {
    const flow = createPromptFlow(template);
    expect(flow.skipped).toBeUndefined();
    expect(() => skipPromptFlowStep(flow, "unit")).toThrow(/cannot be skipped/i);
    const skipped = skipPromptFlowStep(flow, "polish");
    expect(skipped.skipped).toEqual(["polish"]);
    expect(unskipPromptFlowStep(skipped, "polish").skipped).toBeUndefined();
    expect(() => unskipPromptFlowStep(flow, "polish")).toThrow(/not skipped/i);
    expect(() => unskipPromptFlowStep(flow, "missing")).toThrow(
      /unknown flow step/i,
    );
  });

  it("marks downstream steps stale when upstream changes", () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A" }).flow;
    flow = recordPromptFlowStep(flow, { stepId: "draft", text: "B" }).flow;
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A2" }).flow;
    expect(stalePromptFlowSteps(flow)).toContain("draft");
    expect(nextPromptFlowStep(flow)).toBe("draft");
  });

  it("drops a skipped dependency from basedOn even when it keeps a version", () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A" }).flow;
    flow = recordPromptFlowStep(flow, { stepId: "draft", text: "B" }).flow;
    flow = skipPromptFlowStep(flow, "draft");
    const unit = recordPromptFlowStep(flow, { stepId: "unit", text: "U" });
    expect(unit.version.basedOn).toEqual({});
    expect(stalePromptFlowSteps(unit.flow)).not.toContain("unit");
    expect(nextPromptFlowStep(unit.flow)).toBe("polish");
  });

  it("copies unit materials and the run snapshot into a unit version only", () => {
    const withMaterials: PromptFlow = {
      ...createPromptFlow(template),
      settings: { unit: { materials, dialogue: "required" } },
    };
    const outline = recordPromptFlowStep(withMaterials, {
      stepId: "outline",
      text: "A",
      run,
    });
    expect(outline.version.materials).toBeUndefined();
    expect(outline.version.dialogue).toBeUndefined();
    expect(outline.version.run).toBeUndefined();
    const draft = recordPromptFlowStep(outline.flow, {
      stepId: "draft",
      text: "B",
    });
    const unit = recordPromptFlowStep(draft.flow, {
      stepId: "unit",
      text: "信使：U",
      run,
    });
    expect(unit.version.materials).toEqual(materials);
    expect(unit.version.dialogue).toBe("required");
    expect(unit.version.run).toEqual(run);
  });

  it("copies the run snapshot by value so later edits cannot rewrite history", () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A" }).flow;
    flow = skipPromptFlowStep(flow, "draft");
    const source: PromptScriptRunSnapshot = {
      ...run,
      budgetTotal: 1200,
    };

    const recorded = recordPromptFlowStep(flow, {
      stepId: "unit",
      text: "U",
      run: source,
    });
    source.budgetTotal = 999;

    expect(recorded.version.run?.budgetTotal).toBe(1200);
  });

  it("copies unit materials by value so later edits cannot rewrite history", () => {
    const source: PromptUnitMaterials = {
      mode: "references",
      referenceCount: 1,
      slots: [{ kind: "reference", index: 1, label: "first.png" }],
    };
    let flow: PromptFlow = {
      ...createPromptFlow(template),
      settings: { unit: { materials: source } },
    };
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A" }).flow;
    flow = skipPromptFlowStep(flow, "draft");
    const recorded = recordPromptFlowStep(flow, { stepId: "unit", text: "U" });

    // The stored version must keep the materials it was planned for, even when
    // the settings object it came from is edited in place afterwards.
    source.slots[0].label = "edited.png";
    source.slots.push({ kind: "reference", index: 2 });

    expect(recorded.version.materials).toEqual({
      mode: "references",
      referenceCount: 1,
      slots: [{ kind: "reference", index: 1, label: "first.png" }],
    });
    expect(recorded.flow.versions.unit[0].materials?.slots).toHaveLength(1);
  });
});

describe("prompt flow start gate", () => {
  it("starts a step once every dependency has a version or was skipped", () => {
    const empty = createPromptFlow(template);
    expect(canStartPromptFlowStep(empty, "outline")).toBe(true);
    expect(canStartPromptFlowStep(empty, "draft")).toBe(false);

    const outlined = recordPromptFlowStep(empty, {
      stepId: "outline",
      text: "A",
    }).flow;
    expect(canStartPromptFlowStep(outlined, "draft")).toBe(true);

    const skipped = skipPromptFlowStep(outlined, "draft");
    expect(canStartPromptFlowStep(skipped, "polish")).toBe(true);
  });

  it("keeps a required step that is listed as skipped from starting", () => {
    // Only a stored document can carry this shape: the skip rules refuse it, so
    // the gate must refuse it too instead of showing the step as runnable.
    const flow: PromptFlow = { ...createPromptFlow(template), skipped: ["unit"] };
    expect(canStartPromptFlowStep(flow, "unit")).toBe(false);
    expect(flow.template.steps.find((step) => step.id === "unit")?.optional).toBeUndefined();
    expect(() =>
      recordPromptFlowStep(flow, { stepId: "unit", text: "U" }),
    ).toThrow(/unfinished dependencies/i);
  });

  it("does not start a step the flow does not have", () => {
    expect(canStartPromptFlowStep(createPromptFlow(template), "missing")).toBe(false);
  });
});

describe("unit dialogue rules", () => {
  const dialogueTemplate = parsePromptFlowTemplate({
    id: "dialogue-flow",
    title: "对白流程",
    version: 1,
    steps: [
      { id: "outline", title: "提纲", kind: "text", dependsOn: [] },
      {
        id: "unit",
        title: "单元",
        kind: "unit",
        dependsOn: ["outline"],
        params: { dialogue: "required" },
      },
    ],
  });

  it("refuses a required-dialogue unit without a speaker line", () => {
    let flow = createPromptFlow(dialogueTemplate, "skill-a");
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "提纲" }).flow;

    expect(() =>
      recordPromptFlowStep(flow, { stepId: "unit", text: "0-3s: 雨夜市场街。" }),
    ).toThrow(/dialogue|speaker/i);
    expect(() =>
      recordPromptFlowStep(flow, { stepId: "unit", text: "信使：把信封塞进门缝。" }),
    ).not.toThrow();
  });
});

describe("stored flow round trip", () => {
  it("keeps Skill-declared step params through save and read", () => {
    const paramsTemplate = parsePromptFlowTemplate({
      id: "param-flow",
      title: "参数流程",
      version: 1,
      steps: [
        { id: "outline", title: "提纲", kind: "text", dependsOn: [] },
        {
          id: "unit",
          title: "单元",
          kind: "unit",
          dependsOn: ["outline"],
          params: {
            durationSeconds: 12,
            shotCount: 5,
            dialogue: "required",
            imageMode: "first-frame",
            aspectRatio: "16:9",
            resolution: "1920x1080",
          },
        },
      ],
    });
    const stored = JSON.parse(
      JSON.stringify(createPromptFlow(paramsTemplate, "skill-a")),
    ) as unknown;

    const restored = migrateLegacyScriptFlow(stored);

    expect(restored?.template.steps.find((step) => step.id === "unit")?.params).toEqual({
      durationSeconds: 12,
      shotCount: 5,
      dialogue: "required",
      imageMode: "first-frame",
      aspectRatio: "16:9",
      resolution: "1920x1080",
    });
  });
});

describe("legacy flow migration", () => {
  it("migrates the legacy four-stage flow without losing versions", () => {
    const migrated = migrateLegacyScriptFlow({
      versions: {
        outline: [{ version: 1, text: "O", createdAt: "2026-12-02T00:00:00.000Z" }],
        script: [
          {
            version: 2,
            text: "S",
            createdAt: "2026-12-02T00:01:00.000Z",
            basedOn: { outline: 1 },
          },
        ],
        storyboard: [],
        unit: [],
      },
      settings: { shotCount: 6, durationSeconds: 8 },
    });
    expect(migrated?.schemaVersion).toBe(2);
    expect(migrated?.template.id).toBe("legacy-four-stage");
    expect(migrated?.versions.script).toHaveLength(1);
    expect(migrated?.versions.script[0].version).toBe(2);
    expect(migrated?.versions.script[0].basedOn).toEqual({ outline: 1 });
    expect(migrated?.settings?.storyboard.shotCount).toBe(6);
    expect(migrated?.settings?.unit.durationSeconds).toBe(8);
  });

  it("gives the migrated legacy stages their output contracts as guidance", () => {
    const migrated = migrateLegacyScriptFlow({
      versions: {},
      settings: { shotCount: 8 },
    });
    const steps = migrated?.template.steps ?? [];
    const outline = steps.find((step) => step.id === "outline");
    const script = steps.find((step) => step.id === "script");
    const storyboard = steps.find((step) => step.id === "storyboard");
    const unit = steps.find((step) => step.id === "unit");

    // A migrated flow keeps the quality of the four fixed stages: each text
    // step still carries the output contract the stage used to send.
    expect(outline?.guidance).toContain("outline in beats");
    expect(script?.guidance).toContain("scene heading");
    expect(storyboard?.guidance).toContain("exactly 8 shots");
    // The unit builds its contract from the step settings at run time.
    expect(unit?.guidance).toBeUndefined();
  });

  it("resolves the legacy storyboard shot count in the shared template", () => {
    const storyboard = LEGACY_FLOW_TEMPLATE.steps.find(
      (step) => step.id === "storyboard",
    );
    // The stored count wins; the shared template carries the default count for
    // a legacy row that never set one.
    expect(storyboard?.guidance).toContain("exactly 6 shots");
    expect(
      migrateLegacyScriptFlow({ versions: {} })?.template.steps.find(
        (step) => step.id === "storyboard",
      )?.guidance,
    ).toContain("exactly 6 shots");
  });

  it("uses neutral step titles a locale can label by id", () => {
    for (const step of LEGACY_FLOW_TEMPLATE.steps) {
      expect(step.title).toBe(step.id);
    }
  });

  it("carries legacy materials onto the unit step", () => {
    const migrated = migrateLegacyScriptFlow({
      versions: { unit: [] },
      settings: { shotCount: 6, durationSeconds: 8, materials },
    });
    expect(migrated?.settings).toEqual({
      storyboard: { shotCount: 6 },
      unit: { durationSeconds: 8, materials },
    });
    expect(
      () =>
        migrateLegacyScriptFlow({
          versions: {},
          settings: { materials: { mode: "references" } },
        }),
    ).toThrow(/legacy unit step materials slots must be an array/);
  });

  it("reads a legacy row that only stores the stages it used", () => {
    const migrated = migrateLegacyScriptFlow({
      versions: {
        outline: [{ version: 1, text: "O", createdAt: "2026-12-02T00:00:00.000Z" }],
      },
    });
    expect(migrated?.versions.script).toEqual([]);
    expect(migrated?.settings).toBeUndefined();
  });

  it("rejects a legacy version it cannot read instead of dropping it", () => {
    expect(() =>
      migrateLegacyScriptFlow({
        versions: {
          script: [
            { version: 1, text: "S", createdAt: "2026-12-02T00:01:00.000Z" },
            { version: 2, text: 7, createdAt: "2026-12-02T00:02:00.000Z" },
          ],
        },
      }),
    ).toThrow(/legacy step script version at index 1 text must be a string/);
    expect(() =>
      migrateLegacyScriptFlow({ versions: { storyboard: "not a list" } }),
    ).toThrow(/legacy step storyboard versions must be an array/);
    expect(() =>
      migrateLegacyScriptFlow({ versions: { script: [], dance: [] } }),
    ).toThrow(/legacy versions names an unknown stage: dance/);
  });
});

describe("stored flow read boundary", () => {
  it("passes a valid v2 flow through and rejects payloads that are not a flow", () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A" }).flow;
    flow = skipPromptFlowStep(flow, "polish");
    expect(migrateLegacyScriptFlow(flow)).toEqual(flow);
    expect(migrateLegacyScriptFlow(null)).toBeNull();
    expect(migrateLegacyScriptFlow([1, 2])).toBeNull();
    expect(migrateLegacyScriptFlow({ settings: { shotCount: 6 } })).toBeNull();
    expect(migrateLegacyScriptFlow({ schemaVersion: 3, versions: {} })).toBeNull();
    expect(() =>
      migrateLegacyScriptFlow({ schemaVersion: 2, versions: {} }),
    ).toThrow(/template is not an object/);
  });

  it("rejects a corrupt v2 flow at the boundary instead of failing later", () => {
    const film = { id: "film", title: "Film", version: 1 };
    expect(() =>
      migrateLegacyScriptFlow({
        schemaVersion: 2,
        template: { ...film, steps: [{ id: "a", kind: "text", dependsOn: [] }] },
        versions: { a: [] },
      }),
    ).toThrow(/template step a title is required/);
    expect(() =>
      migrateLegacyScriptFlow({
        schemaVersion: 2,
        template: {
          ...film,
          steps: [{ id: "a", title: "A", kind: "text", dependsOn: null }],
        },
        versions: { a: [] },
      }),
    ).toThrow(/template step a dependsOn must be an array/);
    expect(() =>
      migrateLegacyScriptFlow({
        schemaVersion: 2,
        template: {
          ...film,
          steps: [
            { id: "a", title: "A", kind: "text", dependsOn: [] },
            { id: "b", title: "B", kind: "text", dependsOn: ["c"] },
          ],
        },
        versions: { a: [], b: [] },
      }),
    ).toThrow(/template step b depends on an unknown or later step: c/);
    expect(() =>
      migrateLegacyScriptFlow({
        schemaVersion: 2,
        template: {
          ...film,
          steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }],
        },
        versions: { a: [], removed: [] },
      }),
    ).toThrow(/versions names an unknown step: removed/);
    expect(() =>
      migrateLegacyScriptFlow({
        schemaVersion: 2,
        template: {
          ...film,
          steps: [{ id: "unit", title: "Unit", kind: "unit", dependsOn: [] }],
        },
        versions: {
          unit: [
            {
              version: 1,
              text: "U",
              createdAt: "2026-12-02T00:00:00.000Z",
              materials: { mode: "references" },
            },
          ],
        },
      }),
    ).toThrow(/materials slots must be an array/);
    expect(() =>
      migrateLegacyScriptFlow({
        schemaVersion: 2,
        template: {
          ...film,
          steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }],
        },
        versions: { a: [] },
        skipped: ["gone"],
      }),
    ).toThrow(/skipped names an unknown step: gone/);
    expect(() =>
      migrateLegacyScriptFlow({
        schemaVersion: 2,
        template: {
          ...film,
          steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }],
        },
        versions: { a: [] },
        skipped: ["a"],
      }),
    ).toThrow(/skipped names a required step: a/);
  });

  it("keeps the shared legacy template frozen", () => {
    expect(Object.isFrozen(LEGACY_FLOW_TEMPLATE)).toBe(true);
    expect(Object.isFrozen(LEGACY_FLOW_TEMPLATE.steps)).toBe(true);
    expect(Object.isFrozen(LEGACY_FLOW_TEMPLATE.steps[0])).toBe(true);
    expect(Object.isFrozen(LEGACY_FLOW_TEMPLATE.steps[0].dependsOn)).toBe(true);
    expect(() =>
      LEGACY_FLOW_TEMPLATE.steps.push({
        id: "extra",
        title: "Extra",
        kind: "text",
        dependsOn: [],
      }),
    ).toThrow(TypeError);
    expect(() => {
      LEGACY_FLOW_TEMPLATE.title = "changed";
    }).toThrow(TypeError);
  });
});

describe("prompt flow ownership", () => {
  it("records and binds the flow owner", () => {
    const flow = createPromptFlow(template, "skill-a");
    expect(flow.ownerSkillId).toBe("skill-a");
    expect(flowNeedsOwnerBinding(flow)).toBe(false);
    expect(bindPromptFlowOwner(flow, "skill-b").ownerSkillId).toBe("skill-b");
    expect(() => bindPromptFlowOwner(flow, " ")).toThrow(/owner/i);
  });

  it("normalizes the owner it writes and leaves the input flow untouched", () => {
    expect(createPromptFlow(template, " skill-a ").ownerSkillId).toBe("skill-a");
    // A blank id is not a Skill: creation records no owner rather than a broken one.
    expect(createPromptFlow(template, "   ").ownerSkillId).toBeUndefined();

    const unowned = createPromptFlow(template);
    const bound = bindPromptFlowOwner(unowned, " skill-b ");
    expect(bound.ownerSkillId).toBe("skill-b");
    expect(unowned.ownerSkillId).toBeUndefined();
  });

  it("binds an owner without touching the versions already written", () => {
    const written = recordPromptFlowStep(createPromptFlow(template), {
      stepId: "outline",
      text: "A",
    }).flow;
    const bound = bindPromptFlowOwner(written, "skill-a");
    expect(bound.versions).toEqual(written.versions);
    expect(bound.template).toBe(written.template);
    expect(bound.ownerSkillId).toBe("skill-a");
  });

  it("keeps the bound owner through record, skip and unskip", () => {
    const bound = bindPromptFlowOwner(createPromptFlow(template), "skill-a");
    const recorded = recordPromptFlowStep(bound, {
      stepId: "outline",
      text: "A",
    }).flow;
    const skipped = skipPromptFlowStep(recorded, "draft");
    const unskipped = unskipPromptFlowStep(skipped, "draft");
    expect(recorded.ownerSkillId).toBe("skill-a");
    expect(skipped.ownerSkillId).toBe("skill-a");
    expect(unskipped.ownerSkillId).toBe("skill-a");
  });

  it("allows a legacy flow without an owner but requires one for other templates", () => {
    const legacy = migrateLegacyScriptFlow({ versions: {} });
    expect(legacy?.ownerSkillId).toBeUndefined();
    if (!legacy) throw new Error("legacy flow did not migrate");
    expect(flowNeedsOwnerBinding(legacy)).toBe(false);
    expect(flowNeedsOwnerBinding(createPromptFlow(template))).toBe(true);
    // A blank owner is still an absent owner: the gate must not treat it as bound.
    expect(
      flowNeedsOwnerBinding({ ...createPromptFlow(template), ownerSkillId: "   " }),
    ).toBe(true);
  });

  it("accepts an explicit bind of a legacy flow", () => {
    // The gate only skips the automatic prompt; a user who names an owner for a
    // legacy flow is making a valid choice and the binding is recorded.
    const legacy = migrateLegacyScriptFlow({ versions: {} });
    if (!legacy) throw new Error("legacy flow did not migrate");
    const bound = bindPromptFlowOwner(legacy, "skill-a");
    expect(bound.ownerSkillId).toBe("skill-a");
    expect(bound.template.id).toBe("legacy-four-stage");
    expect(flowNeedsOwnerBinding(bound)).toBe(false);
  });

  it("reads a stored legacy template id even though author parsing reserves it", () => {
    // Only the author entry point rejects the id; a stored legacy row still
    // reads and keeps its owner exemption.
    const migrated = migrateLegacyScriptFlow({ versions: {} });
    if (!migrated) throw new Error("legacy flow did not migrate");
    const reread = migrateLegacyScriptFlow(migrated);
    if (!reread) throw new Error("stored legacy flow did not read back");
    expect(reread.template.id).toBe("legacy-four-stage");
    expect(flowNeedsOwnerBinding(reread)).toBe(false);
  });

  it("carries the owner through the stored read boundary", () => {
    const flow = createPromptFlow(template, "skill-a");
    expect(migrateLegacyScriptFlow(flow)).toEqual(flow);
    expect(
      migrateLegacyScriptFlow({ ...flow, ownerSkillId: " skill-a " })?.ownerSkillId,
    ).toBe("skill-a");
    expect(migrateLegacyScriptFlow(createPromptFlow(template))?.ownerSkillId).toBeUndefined();
  });

  it("rejects a stored owner that is not a Skill id instead of inventing one", () => {
    const flow = createPromptFlow(template);
    expect(() => migrateLegacyScriptFlow({ ...flow, ownerSkillId: "" })).toThrow(
      /ownerSkillId/,
    );
    expect(() => migrateLegacyScriptFlow({ ...flow, ownerSkillId: "  " })).toThrow(
      /ownerSkillId/,
    );
    expect(() => migrateLegacyScriptFlow({ ...flow, ownerSkillId: 7 })).toThrow(
      /ownerSkillId/,
    );
    expect(() =>
      migrateLegacyScriptFlow({ ...flow, ownerSkillId: null }),
    ).toThrow(/ownerSkillId/);
  });
});
