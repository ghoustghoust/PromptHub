import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PromptOrchestrationRunRecord } from "@prompthub/shared/types";
import { PromptRunHistoryModal } from "../../../src/renderer/components/prompt/PromptRunHistoryModal";
import { resolvePromptTaskContract } from "@prompthub/shared/utils/prompt-task-contract";
import { renderWithI18n } from "../../helpers/i18n";
import { installWindowMocks } from "../../helpers/window";

const record: PromptOrchestrationRunRecord = {
  id: "run-1",
  createdAt: 1_700_000_000_000,
  mode: "expand",
  skill: "moss",
  outputFormat: "caption",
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
      retrievalRounds: 2,
      retrievalQueries: 3,
      candidatesShown: 12,
      knowledgeModules: 1,
      referenceCards: 2,
      modelDecisions: 4,
      policyDecisions: 3,
      fixedFields: 0,
    },
    modelClaims: 1,
    effectInferences: [],
  },
  assembly: {
    strategy: "model-assisted",
    deterministicParts: [],
    verifiedFacts: ["neon"],
    missingFacts: [],
  },
  load: {
    method: "estimate",
    promptTokens: 100,
    completionTokens: 50,
    totalTokens: 150,
    breakdown: {
      ruleCard: 10,
      contract: 20,
      writingLayer: 0,
      knowledge: 30,
      reference: 40,
      vocabulary: 10,
      images: 0,
      history: 0,
    },
    rounds: 1,
    toolCalls: 0,
    candidates: 12,
    elapsedMs: 1200,
    taskKind: "expand",
    modelTools: false,
  },
  warnings: ["kept a warning"],
};

beforeEach(() => {
  vi.restoreAllMocks();
  installWindowMocks({
    api: {
      promptOrchestrator: {
        listRuns: vi.fn().mockResolvedValue({ ok: true, data: [record] }),
      },
    },
  });
});

describe("PromptRunHistoryModal", () => {
  it("shows stored contract, evidence and load summaries", async () => {
    await renderWithI18n(
      <PromptRunHistoryModal isOpen onClose={() => undefined} />,
      { settleAsyncEffects: true },
    );
    await waitFor(() => expect(screen.getByText("A courier at night")).toBeInTheDocument());
    expect(screen.getByText(/resources/)).toBeInTheDocument();
    expect(screen.getByText(/candidates 12/)).toBeInTheDocument();
    expect(screen.getByText(/150 tokens/)).toBeInTheDocument();
    expect(screen.getByText(/kept a warning/)).toBeInTheDocument();
  });
});
