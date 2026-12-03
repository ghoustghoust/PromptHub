import { describe, expect, it } from "vitest";
import {
  PromptFlowTemplateError,
  parsePromptFlowTemplate,
} from "../src/prompt-flow-template";

const valid = {
  id: "film",
  title: "影视制作",
  version: 1,
  steps: [
    { id: "outline", title: "大纲", kind: "text", dependsOn: [] },
    { id: "script", title: "剧本", kind: "text", dependsOn: ["outline"] },
    {
      id: "unit",
      title: "单元",
      kind: "unit",
      optional: true,
      dependsOn: ["script"],
    },
  ],
};

describe("parsePromptFlowTemplate", () => {
  it("accepts a linear N-step template with an optional unit", () => {
    expect(parsePromptFlowTemplate(valid)).toMatchObject({ id: "film" });
  });

  it("rejects duplicate ids, forward dependencies and empty steps", () => {
    expect(() => parsePromptFlowTemplate({ ...valid, steps: [] })).toThrow(
      PromptFlowTemplateError,
    );
    expect(() =>
      parsePromptFlowTemplate({
        ...valid,
        steps: [
          { id: "a", title: "A", kind: "text", dependsOn: ["b"] },
          { id: "b", title: "B", kind: "text", dependsOn: [] },
        ],
      }),
    ).toThrow(/forward dependency|order/i);
    expect(() =>
      parsePromptFlowTemplate({
        ...valid,
        steps: [
          { id: "a", title: "A", kind: "text", dependsOn: [] },
          { id: "a", title: "B", kind: "text", dependsOn: [] },
        ],
      }),
    ).toThrow(/duplicate/i);
  });

  it("reads unit defaults from step params and validates their ranges", () => {
    const parsed = parsePromptFlowTemplate({
      ...valid,
      steps: [{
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
      }],
    });
    expect(parsed.steps[0].params).toEqual({
      durationSeconds: 6,
      shotCount: 4,
      dialogue: "required",
      aspectRatio: "16:9",
      resolution: "1920x1080",
      imageMode: "first-frame",
    });
    expect(() =>
      parsePromptFlowTemplate({
        ...valid,
        steps: [{
          id: "unit",
          title: "Unit",
          kind: "unit",
          dependsOn: [],
          params: { durationSeconds: 0 },
        }],
      }),
    ).toThrow(/durationSeconds/);
    expect(() =>
      parsePromptFlowTemplate({
        ...valid,
        steps: [{
          id: "unit",
          title: "Unit",
          kind: "unit",
          dependsOn: [],
          params: { dialogue: "sometimes" },
        }],
      }),
    ).toThrow(/dialogue/);
  });

  it("requires unit steps to be explicit and caps the template size", () => {
    const tooMany = {
      ...valid,
      steps: Array.from({ length: 31 }, (_, index) => ({
        id: `s${index}`,
        title: `S${index}`,
        kind: "text",
        dependsOn: [],
      })),
    };
    expect(() => parsePromptFlowTemplate(tooMany)).toThrow(/30/);
    expect(() =>
      parsePromptFlowTemplate({
        ...valid,
        steps: [{ id: "u", title: "U", kind: "unknown", dependsOn: [] }],
      }),
    ).toThrow(/kind/i);
  });

  it("rejects the reserved legacy template id from an authored flow file", () => {
    // `legacy-four-stage` is the migrated four-stage flow's id, and the owner
    // rule exempts exactly that id. An authored template must not claim it, or
    // a Skill could opt out of the owner requirement.
    expect(() =>
      parsePromptFlowTemplate({ ...valid, id: "legacy-four-stage" }),
    ).toThrow(/reserved/i);
  });

  it("normalizes titles, optional flags, dependencies and guidance", () => {
    const parsed = parsePromptFlowTemplate({
      id: "linear",
      title: " Linear ",
      version: 2,
      steps: [
        { id: "a", title: "A", kind: "text", dependsOn: [] },
        {
          id: "b",
          title: " B ",
          kind: "text",
          optional: false,
          dependsOn: ["a", "a"],
          guidance: " keep ",
        },
      ],
    });
    expect(parsed.title).toBe("Linear");
    expect(parsed.steps[1]).toEqual({
      id: "b",
      title: "B",
      kind: "text",
      dependsOn: ["a"],
      guidance: "keep",
    });
  });
});
