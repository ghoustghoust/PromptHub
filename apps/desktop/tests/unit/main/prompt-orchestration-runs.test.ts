import { beforeEach, describe, expect, it } from "vitest";
import {
  PromptFeedbackDB,
  PromptOrchestrationRunDB,
  PromptTestHistoryDB,
  SCHEMA_TABLES,
  migratePromptOrchestrationRuns,
} from "@prompthub/db";
import { resolvePromptTaskContract } from "@prompthub/shared/utils/prompt-task-contract";
import DatabaseAdapter from "../../../src/main/database/sqlite";

let rawDb: DatabaseAdapter.Database;
let runs: PromptOrchestrationRunDB;

beforeEach(() => {
  rawDb = new DatabaseAdapter(":memory:");
  rawDb.pragma("foreign_keys = ON");
  rawDb.exec(SCHEMA_TABLES);
  migratePromptOrchestrationRuns(rawDb);
  runs = new PromptOrchestrationRunDB(rawDb);
});

function addRun(createdAt: number, promptExcerpt = `p${createdAt}`) {
  return runs.add({
    createdAt,
    mode: "expand",
    skill: "moss",
    status: "complete",
    promptExcerpt,
    resultExcerpt: "r",
    warnings: [],
  });
}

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
      addRun(index, `p${index}`);
    }
    const list = runs.list(500);
    expect(list).toHaveLength(200);
    expect(list[0]?.promptExcerpt).toBe("p204");
    expect(list.at(-1)?.promptExcerpt).toBe("p5");
  });

  it("keeps runs referenced by prompts, feedback and test history", () => {
    rawDb.run(
      "INSERT INTO prompts (id, title, user_prompt, created_at, updated_at) VALUES ('prompt-1', 'Saved', 'u', 1, 1)",
    );
    const promptRun = addRun(0, "from-prompt");
    rawDb.run("UPDATE prompts SET orchestration_run_id = ? WHERE id = ?", [
      promptRun.id,
      "prompt-1",
    ]);
    const feedbackRun = addRun(1, "from-feedback");
    new PromptFeedbackDB(rawDb).add({
      runId: feedbackRun.id,
      mode: "expand",
      skill: "moss",
      status: "complete",
      rating: "usable",
      reasons: [],
      promptExcerpt: "p",
      resultExcerpt: "r",
      snapshot: {},
    });
    const testRun = addRun(2, "from-test");
    new PromptTestHistoryDB(rawDb).add({
      id: "test-1",
      promptId: "prompt-1",
      runId: testRun.id,
      createdAt: 3,
      promptVersion: 1,
      mode: "single",
      systemPrompt: "s",
      userPrompt: "u",
      outputFormat: "caption",
      attachmentNames: [],
      results: [],
    });

    for (let index = 10; index < 215; index += 1) {
      addRun(index);
    }

    expect(runs.get(promptRun.id)?.promptExcerpt).toBe("from-prompt");
    expect(runs.get(feedbackRun.id)?.promptExcerpt).toBe("from-feedback");
    expect(runs.get(testRun.id)?.promptExcerpt).toBe("from-test");
    const count = rawDb.get(
      "SELECT COUNT(*) AS count FROM prompt_orchestration_runs",
    ) as { count: number };
    expect(count.count).toBe(203);
  });
});
