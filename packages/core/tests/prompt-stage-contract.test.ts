import { describe, expect, it } from "vitest";
import { resolveStageContract } from "../src/prompt-stage-contract";
import { buildCompositionMessages } from "../src/prompt-orchestrator-composition";
import { createUnitMaterials } from "../src/prompt-script-flow";
import type { PromptOrchestrationInput } from "@prompthub/shared/types";

function input(
  overrides: Partial<PromptOrchestrationInput> = {},
): PromptOrchestrationInput {
  return {
    prompt: "写第 3 场剧本",
    mode: "expand",
    skill: "k2",
    outputFormat: "caption",
    ...overrides,
  };
}

describe("stage output contract", () => {
  it("requires a scene heading and dialogue for the script stage", () => {
    const contract = resolveStageContract(input({ stage: "script" }));
    expect(contract?.system).toMatch(/scene heading/i);
    expect(contract?.system).toMatch(/INT\./);
    expect(contract?.system).toMatch(/dialogue/i);
    expect(contract?.system).toMatch(/one or two spoken lines/i);
    // The caption one-paragraph shape must not flatten a script page.
    expect(contract?.system).toMatch(/not apply/i);
  });

  it("keeps the JSON payload wording for workbench runs", () => {
    const script = resolveStageContract(input({ stage: "script" }));
    expect(script?.system).toMatch(/completePrompt/);
    expect(script?.system).toMatch(/JSON object/i);
    const storyboard = resolveStageContract(input({ stage: "storyboard" }));
    expect(storyboard?.system).toMatch(/completePrompt/);
    expect(storyboard?.system).toMatch(/JSON object/i);
  });

  it("omits the JSON payload wording for a plain-text stage", () => {
    const script = resolveStageContract(input({ stage: "script" }), {
      plainText: true,
    });
    expect(script?.system).toMatch(/scene heading/i);
    expect(script?.system).toMatch(/one or two spoken lines/i);
    expect(script?.system).not.toMatch(/completePrompt/);
    expect(script?.system).not.toMatch(/JSON object/i);
    // The spoken-line completeness rule survives without the payload wording.
    expect(script?.system).toMatch(/no spoken line is incomplete/i);

    const storyboard = resolveStageContract(
      input({ stage: "storyboard", prompt: "拆成六个分镜" }),
      { plainText: true },
    );
    expect(storyboard?.system).toContain("exactly 6");
    expect(storyboard?.system).not.toMatch(/completePrompt/);
    expect(storyboard?.system).not.toMatch(/JSON object/i);
    // Count enforcement survives without the payload wording.
    expect(storyboard?.system).toMatch(/count the shot lines/i);
    expect(storyboard?.system).toMatch(/do not merge/i);
  });

  it("leaves the unit contract the same in plain-text mode", () => {
    const unitInput = input({
      stage: "unit",
      video: { durationSeconds: 8, shotCount: 6 },
    });
    expect(resolveStageContract(unitInput, { plainText: true })?.system).toBe(
      resolveStageContract(unitInput)?.system,
    );
  });

  it("carries image descriptions and the dialogue requirement into a unit", () => {
    const materials = createUnitMaterials("first-frame");
    materials.slots[0] = {
      ...materials.slots[0],
      fileName: "saved-first.png",
      description: "A courier under a wet awning.",
    };
    const required = resolveStageContract(input({
      stage: "unit",
      video: { durationSeconds: 8, shotCount: 4 },
      unitMaterials: materials,
      dialogueRequirement: "required",
    }), { plainText: true });
    expect(required?.system).toContain("A courier under a wet awning.");
    expect(required?.system).toContain("speaker: line");

    const none = resolveStageContract(input({
      stage: "unit",
      video: { durationSeconds: 8, shotCount: 4 },
      dialogueRequirement: "none",
    }), { plainText: true });
    expect(none?.system).toContain("Do not write spoken dialogue");
  });

  it("splits the storyboard into the requested number of shots", () => {
    expect(
      resolveStageContract(
        input({ stage: "storyboard", prompt: "拆成六个分镜" }),
      )?.requiredShotCount,
    ).toBe(6);
    expect(
      resolveStageContract(
        input({ stage: "storyboard", prompt: "拆成 8 个分镜" }),
      )?.requiredShotCount,
    ).toBe(8);
    expect(
      resolveStageContract(input({ stage: "storyboard", prompt: "拆成十二镜" }))
        ?.requiredShotCount,
    ).toBe(12);
    expect(
      resolveStageContract(input({ stage: "storyboard", prompt: "拆成分镜" }))
        ?.requiredShotCount,
    ).toBe(6);
  });

  it("prefers the explicit shot count over the intent text", () => {
    const contract = resolveStageContract(
      input({ stage: "storyboard", prompt: "拆成六个分镜", shotCount: 9 }),
    );
    expect(contract?.requiredShotCount).toBe(9);
    expect(contract?.system).toContain("exactly 9");
  });

  it("falls back when the explicit shot count is out of range", () => {
    expect(
      resolveStageContract(
        input({ stage: "storyboard", prompt: "拆成六个分镜", shotCount: 0 }),
      )?.requiredShotCount,
    ).toBe(6);
    expect(
      resolveStageContract(input({ stage: "storyboard", shotCount: 99 }))
        ?.requiredShotCount,
    ).toBe(6);
  });

  it("names the shot count inside the system text", () => {
    const contract = resolveStageContract(
      input({ stage: "storyboard", prompt: "拆成六个分镜" }),
    );
    expect(contract?.system).toContain("exactly 6");
    expect(contract?.system).toMatch(/do not merge/i);
  });

  it("fixes the storyboard to six pipe-separated fields per shot line", () => {
    const contract = resolveStageContract(
      input({ stage: "storyboard", prompt: "拆成六个分镜" }),
    );
    const system = contract?.system ?? "";
    expect(system).toMatch(/exactly six fields/i);
    expect(system).toContain("|");
    expect(system).toMatch(/no header row/i);
    expect(system).toMatch(/no `---` separator/i);
    // The six columns are named in order, not left to the model to pick.
    const order = [
      "shot number",
      "shot size",
      "camera position",
      "camera movement",
      "visual line",
      "duration in seconds",
    ];
    const positions = order.map((label) => system.indexOf(label));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((left, right) => left - right)).toEqual(
      positions,
    );
    // Dialogue rides inside the visual line instead of adding a seventh field.
    expect(system).toMatch(/never add a seventh field/i);
  });

  it("leaves outline length and ending open to the story", () => {
    const contract = resolveStageContract(input({ stage: "outline" }));
    expect(contract?.system).toMatch(/do not compress/i);
    expect(contract?.system).not.toMatch(/do not resolve/i);
    expect(contract?.system).not.toMatch(/no more than/i);
  });

  it("keeps the unit stage on the requested duration", () => {
    const contract = resolveStageContract(
      input({
        stage: "unit",
        mode: "video-text",
        outputFormat: "h3",
        video: { durationSeconds: 8, shotCount: 3 },
      }),
    );
    expect(contract?.system).toContain("8");
    expect(contract?.system).toMatch(/sound/i);
  });

  it("makes the unit contract speak to the declared material branch", () => {
    const firstFrame = resolveStageContract(
      input({
        stage: "unit",
        unitMaterials: createUnitMaterials("first-frame"),
      }),
    );
    expect(firstFrame?.system).toMatch(/first frame/i);

    const firstLast = resolveStageContract(
      input({
        stage: "unit",
        unitMaterials: createUnitMaterials("first-last"),
      }),
    );
    expect(firstLast?.system).toMatch(/first frame/i);
    expect(firstLast?.system).toMatch(/last frame/i);

    const references = resolveStageContract(
      input({
        stage: "unit",
        unitMaterials: createUnitMaterials("references", 3),
      }),
    );
    expect(references?.system).toMatch(/reference image/i);
    expect(references?.system).toContain("3");

    const textOnly = resolveStageContract(
      input({ stage: "unit", unitMaterials: createUnitMaterials("text") }),
    );
    expect(textOnly?.system).not.toMatch(/first frame/i);
  });

  it("does not leak the material branch into other stages", () => {
    const contract = resolveStageContract(
      input({
        stage: "script",
        unitMaterials: createUnitMaterials("first-frame"),
      }),
    );
    expect(contract?.system).not.toMatch(/first frame/i);
  });

  it("adds nothing when no stage is declared", () => {
    expect(resolveStageContract(input())).toBeNull();
    const messages = buildCompositionMessages(input(), [], []);
    expect(messages.system).not.toContain("This stage produces");
  });

  it("puts the stage contract into the system prompt only", () => {
    const messages = buildCompositionMessages(
      input({ stage: "script" }),
      [],
      [],
    );
    expect(messages.system).toContain("This stage produces");
    expect(messages.system).toMatch(/scene heading/i);
    const user = JSON.parse(messages.user) as Record<string, unknown>;
    expect(user.intent).toBe("写第 3 场剧本");
    expect(user.stage).toBe("script");
  });
});
