import { describe, expect, it } from "vitest";
import {
  buildSessionRunInput,
  filterSessionWarnings,
  resolveSessionRunBlockers,
  sessionStageSpec,
} from "../../../src/renderer/components/prompt/session-view";
import type { PromptUnitMaterials } from "@prompthub/core/prompt-script-flow";

const TEXT_MATERIALS: PromptUnitMaterials = { mode: "text", referenceCount: 0, slots: [] };

describe("session stage spec", () => {
  it("uses the caption rule card for text stages", () => {
    for (const stage of ["outline", "script", "storyboard"] as const) {
      expect(sessionStageSpec(stage)).toEqual({
        skill: "k2",
        mode: "expand",
        outputFormat: "caption",
      });
    }
  });

  it("uses the H3 rule card for the generation unit", () => {
    expect(sessionStageSpec("unit")).toEqual({
      skill: "minimaxH3",
      mode: "video-text",
      outputFormat: "h3",
    });
  });
});

describe("session run input", () => {
  it("builds an outline run from the intent alone", () => {
    const input = buildSessionRunInput({
      stage: "outline",
      intent: "四拍大纲：信使在雨夜送信。",
      stepContext: "",
      shotCount: 6,
      materials: TEXT_MATERIALS,
    });
    expect(input).toMatchObject({
      prompt: "四拍大纲：信使在雨夜送信。",
      mode: "expand",
      skill: "k2",
      outputFormat: "caption",
      guidanceMode: "agent-led",
      stage: "outline",
      shotCount: 6,
      systemPromptLayerContextSize: 32768,
    });
    expect(input.stepContext).toBeUndefined();
    expect(input.unitMaterials).toBeUndefined();
  });

  it("carries upstream material and the shot count into the storyboard run", () => {
    const input = buildSessionRunInput({
      stage: "storyboard",
      intent: "把剧本拆成六个分镜。",
      stepContext: "EXT. 雨夜市场街 - NIGHT",
      shotCount: 6,
      materials: TEXT_MATERIALS,
    });
    expect(input.stepContext).toBe("EXT. 雨夜市场街 - NIGHT");
    expect(input.shotCount).toBe(6);
    expect(input.stage).toBe("storyboard");
  });

  it("builds the H3 unit run with its video fields and material branch", () => {
    const materials: PromptUnitMaterials = {
      mode: "first-last",
      referenceCount: 0,
      slots: [
        { kind: "first-frame", fileName: "first.jpg" },
        { kind: "last-frame", fileName: "last.jpg" },
      ],
    };
    const input = buildSessionRunInput({
      stage: "unit",
      intent: "写成一段 8 秒视频。",
      stepContext: "分镜 1-3",
      shotCount: 3,
      materials,
      durationSeconds: 8,
    });
    expect(input).toMatchObject({
      skill: "minimaxH3",
      mode: "video-text",
      outputFormat: "h3",
      stage: "unit",
      unitMaterials: materials,
      video: { durationSeconds: 8, shotCount: 3 },
    });
  });
});

describe("session run blockers", () => {
  it("blocks when no model is selected", () => {
    expect(resolveSessionRunBlockers({
      llmModelId: "",
      intent: "写一个大纲",
      stage: "outline",
    })).toEqual(["model"]);
  });

  it("blocks when the stage has no intent", () => {
    expect(resolveSessionRunBlockers({
      llmModelId: "chat",
      intent: "   ",
      stage: "outline",
    })).toEqual(["intent"]);
  });

  it("allows a run when model and intent exist", () => {
    expect(resolveSessionRunBlockers({
      llmModelId: "chat",
      intent: "写一个大纲",
      stage: "outline",
    })).toEqual([]);
  });
});

describe("session warning display", () => {
  it("drops informational vocabulary and token-estimate warnings", () => {
    expect(filterSessionWarnings([
      "No compatible vocabulary terms were selected.",
      "Token counts are deterministic estimates, not official MOSS/MiniMax tokenizer counts.",
      "Token counts use the connected local LLM tokenizer, not an official MOSS/MiniMax tokenizer.",
    ])).toEqual([]);
  });

  it("keeps model failures and real shape warnings", () => {
    expect(filterSessionWarnings([
      "LLM composition failed; deterministic fallback used: fetch failed",
      "The storyboard has 4 shot lines but 6 shots were configured; the text was not changed.",
    ])).toEqual([
      "LLM composition failed; deterministic fallback used: fetch failed",
      "The storyboard has 4 shot lines but 6 shots were configured; the text was not changed.",
    ]);
  });
});