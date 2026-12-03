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

  it("keeps the template id the flow owner rule keys on", () => {
    // The owner rule exempts exactly the legacy template, so the id read from
    // `flow.json` must survive parsing unchanged.
    expect(parsePromptFlowTemplate({ ...valid, id: "legacy-four-stage" }).id).toBe(
      "legacy-four-stage",
    );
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