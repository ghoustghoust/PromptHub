import { describe, expect, it } from "vitest";
import type { PromptScriptRunSnapshot } from "@prompthub/core/prompt-script-flow";
import { planStageCompletion } from "../../../src/renderer/components/prompt/session-stage-completion";

const run: PromptScriptRunSnapshot = {
  modelId: "model-a",
  contextTokens: 32768,
  elapsedMs: 1200,
  generatedAt: "2026-12-05T00:00:00.000Z",
};

describe("stage completion plan", () => {
  it("saves a finished run with its text and snapshot", () => {
    expect(
      planStageCompletion({ text: "A finished script.", truncated: false, canceled: false, run }),
    ).toEqual({ action: "save", text: "A finished script.", run });
  });

  it("keeps a canceled run as a draft and saves nothing", () => {
    expect(
      planStageCompletion({ text: "half written", truncated: false, canceled: true, run }),
    ).toEqual({ action: "keep-draft", draft: "half written" });
  });

  it("still saves a truncated run, whose snapshot marks the truncation", () => {
    const truncatedRun: PromptScriptRunSnapshot = { ...run, truncated: true };
    expect(
      planStageCompletion({
        text: "A cut-off storyboard.",
        truncated: true,
        canceled: false,
        run: truncatedRun,
      }),
    ).toEqual({ action: "save", text: "A cut-off storyboard.", run: truncatedRun });
  });
});
