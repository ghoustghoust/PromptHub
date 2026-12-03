import { beforeEach, describe, expect, it } from "vitest";
import {
  PromptOrchestrationRunDB,
  migratePromptOrchestrationRuns,
} from "@prompthub/db";
import { resolvePromptTaskContract } from "@prompthub/shared/utils/prompt-task-contract";
import DatabaseAdapter from "../../../src/main/database/sqlite";

let rawDb: DatabaseAdapter.Database;
let runs: PromptOrchestrationRunDB;

beforeEach(() => {
  rawDb = new DatabaseAdapter(":memory:");
  migratePromptOrchestrationRuns(rawDb);
  runs = new PromptOrchestrationRunDB(rawDb);
});

describe("PromptOrchestrationRunDB", () => {
  it("stores the contract, evidence and assembly report for one run", () => {
    const stored = runs.add({
      mode: "expand",
      skill: "moss",
      outputFormat: "caption",
      guidanceMode: "agent-led",
      status: "complete",
      modelId: "local",
      durationMs: 1200,
      promptExcerpt: "A courier at night",
      resultExcerpt: "A courier walks under neon.",
      taskContract: resolvePromptTaskContract({
        mode: "expand",
        skill: "moss",
        outputFormat: "caption",
        guidanceMode: "agent-led",
      }),
      evidence: {
        observations: {
          retrievalRounds: 0,
          retrievalQueries: 0,
          candidatesShown: 0,
          knowledgeModules: 0,
          referenceCards: 0,
          modelDecisions: 0,
          policyDecisions: 1,
          fixedFields: 2,
        },
        modelClaims: 0,
        effectInferences: [],
      },
      assembly: {
        strategy: "model-assisted",
        deterministicParts: ["selected-vocabulary"],
        verifiedFacts: ["neon"],
        missingFacts: [],
      },
      warnings: ["kept a warning"],
    });

    expect(runs.list()).toEqual([
      expect.objectContaining({
        id: stored.id,
        mode: "expand",
        skill: "moss",
        durationMs: 1200,
        promptExcerpt: "A courier at night",
      }),
    ]);
    expect(runs.get(stored.id)).toMatchObject({
      taskContract: expect.objectContaining({ taskKind: "expand" }),
      evidence: expect.objectContaining({ modelClaims: 0 }),
      assembly: expect.objectContaining({ strategy: "model-assisted" }),
      warnings: ["kept a warning"],
    });
  });

  it("keeps the newest records when the list is capped", () => {
    for (let index = 0; index < 205; index += 1) {
      runs.add({
        createdAt: index,
        mode: "expand",
        skill: "moss",
        status: "complete",
        promptExcerpt: `p${index}`,
        resultExcerpt: `r${index}`,
        warnings: [],
      });
    }
    const list = runs.list(500);
    expect(list).toHaveLength(200);
    expect(list[0]?.promptExcerpt).toBe("p204");
    expect(list.at(-1)?.promptExcerpt).toBe("p5");
  });
});
