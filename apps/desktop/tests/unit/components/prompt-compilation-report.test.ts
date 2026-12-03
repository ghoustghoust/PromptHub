import { describe, expect, it } from "vitest";
import { resolvePromptTaskContract } from "@prompthub/shared/utils/prompt-task-contract";
import {
  buildPromptCompilationReport,
  compilationReportMarkdown,
} from "@prompthub/shared/utils/prompt-compilation-report";

describe("prompt compilation report", () => {
  it("combines the final prompt with contract, assembly, evidence and load", () => {
    const report = buildPromptCompilationReport({
      runId: "run-1",
      mode: "expand",
      skill: "moss",
      finalPrompt: "A courier under neon.",
      sourcePrompt: "a courier",
      taskContract: resolvePromptTaskContract({
        mode: "expand",
        skill: "moss",
        outputFormat: "caption",
        guidanceMode: "agent-led",
      }),
      assembly: {
        strategy: "model-assisted",
        deterministicParts: ["selected-vocabulary"],
        verifiedFacts: ["neon"],
        missingFacts: [],
      },
      evidence: {
        observations: {
          retrievalRounds: 1,
          retrievalQueries: 2,
          candidatesShown: 3,
          knowledgeModules: 1,
          referenceCards: 0,
          modelDecisions: 1,
          policyDecisions: 2,
          fixedFields: 0,
        },
        modelClaims: 0,
        effectInferences: [],
      },
      load: {
        method: "estimate",
        promptTokens: 10,
        completionTokens: 5,
        totalTokens: 15,
        breakdown: {
          ruleCard: 1,
          contract: 2,
          writingLayer: 0,
          knowledge: 3,
          reference: 0,
          vocabulary: 4,
          images: 0,
          history: 0,
        },
        rounds: 1,
        toolCalls: 0,
        candidates: 3,
        elapsedMs: 100,
        taskKind: "expand",
        modelTools: false,
      },
      warnings: ["kept a warning"],
    });
    const markdown = compilationReportMarkdown(report);
    expect(markdown).toContain("A courier under neon.");
    expect(markdown).toContain("## Task contract");
    expect(markdown).toContain("## Assembly");
    expect(markdown).toContain("## Evidence");
    expect(markdown).toContain("## Load");
    expect(markdown).toContain("kept a warning");
    expect(markdown).toContain("does not claim downstream quality");
  });
});
