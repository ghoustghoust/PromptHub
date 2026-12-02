import { describe, expect, it } from "vitest";
import {
  createPromptFlow,
  currentPromptFlowVersion,
  migrateLegacyScriptFlow,
  nextPromptFlowStep,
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

  it("only skips optional steps and can unskip them again", () => {
    const flow = createPromptFlow(template);
    expect(() => skipPromptFlowStep(flow, "unit")).toThrow(/cannot be skipped/i);
    const skipped = skipPromptFlowStep(flow, "polish");
    expect(skipped.skipped).toEqual(["polish"]);
    expect(unskipPromptFlowStep(skipped, "polish").skipped).toEqual([]);
  });

  it("marks downstream steps stale when upstream changes", () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A" }).flow;
    flow = recordPromptFlowStep(flow, { stepId: "draft", text: "B" }).flow;
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A2" }).flow;
    expect(stalePromptFlowSteps(flow)).toContain("draft");
    expect(nextPromptFlowStep(flow)).toBe("draft");
  });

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
    expect(migrated?.versions.script[0].basedOn).toEqual({ outline: 1 });
    expect(migrated?.settings?.storyboard.shotCount).toBe(6);
    expect(migrated?.settings?.unit.durationSeconds).toBe(8);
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

  it("passes a v2 flow through and rejects payloads that are not a flow", () => {
    const flow = createPromptFlow(template);
    expect(migrateLegacyScriptFlow(flow)).toEqual(flow);
    expect(migrateLegacyScriptFlow(null)).toBeNull();
    expect(migrateLegacyScriptFlow([1, 2])).toBeNull();
    expect(migrateLegacyScriptFlow({ schemaVersion: 2, versions: {} })).toBeNull();
    expect(migrateLegacyScriptFlow({ settings: { shotCount: 6 } })).toBeNull();
  });
});