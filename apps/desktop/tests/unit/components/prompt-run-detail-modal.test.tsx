import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PromptRunDetailModal } from "../../../src/renderer/components/prompt/PromptRunDetailModal";
import { renderWithI18n } from "../../helpers/i18n";
import { installWindowMocks } from "../../helpers/window";

beforeEach(() => {
  vi.restoreAllMocks();
  installWindowMocks({
    api: {
      promptOrchestrator: {
        getRunDetail: vi.fn().mockResolvedValue({
          ok: true,
          data: {
            run: {
              id: "run-1",
              createdAt: 1_700_000_000_000,
              mode: "expand",
              skill: "moss",
              status: "complete",
              modelId: "local",
              promptExcerpt: "A courier at night",
              resultExcerpt: "A courier under neon.",
              warnings: [],
            },
            feedback: [{
              id: "f1",
              createdAt: "2026-12-03T00:00:00.000Z",
              runId: "run-1",
              mode: "expand",
              skill: "moss",
              outputFormat: "caption",
              guidanceMode: "agent-led",
              status: "complete",
              rating: "usable",
              reasons: ["style-off"],
              note: "too warm",
              promptExcerpt: "A courier",
              resultExcerpt: "result",
            }],
            testRuns: [{
              id: "t1",
              createdAt: 1_700_000_000_001,
              runId: "run-1",
              mode: "single",
              models: ["model-a"],
              successCount: 1,
              resultCount: 1,
            }],
          },
        }),
      },
    },
  });
});

describe("PromptRunDetailModal", () => {
  it("shows linked feedback and test runs", async () => {
    await renderWithI18n(
      <PromptRunDetailModal isOpen runId="run-1" onClose={() => undefined} />,
      { settleAsyncEffects: true },
    );
    expect(screen.getByText("usable")).toBeInTheDocument();
    expect(screen.getByText("too warm")).toBeInTheDocument();
    expect(screen.getByText("model-a")).toBeInTheDocument();
    expect(screen.getByText("1 / 1 succeeded")).toBeInTheDocument();
  });
});
