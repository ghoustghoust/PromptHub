import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PromptCompilationReportModal } from "../../../src/renderer/components/prompt/PromptCompilationReportModal";
import { buildPromptCompilationReport } from "@prompthub/shared/utils/prompt-compilation-report";
import { resolvePromptTaskContract } from "@prompthub/shared/utils/prompt-task-contract";
import { renderWithI18n } from "../../helpers/i18n";

describe("PromptCompilationReportModal", () => {
  it("shows the final prompt and compilation sections", async () => {
    const report = buildPromptCompilationReport({
      runId: "run-1",
      mode: "expand",
      skill: "moss",
      finalPrompt: "A courier under neon.",
      taskContract: resolvePromptTaskContract({
        mode: "expand",
        skill: "moss",
        outputFormat: "caption",
        guidanceMode: "agent-led",
      }),
      assembly: {
        strategy: "model-assisted",
        deterministicParts: [],
        verifiedFacts: ["neon"],
        missingFacts: [],
      },
      warnings: [],
    });
    await renderWithI18n(
      <PromptCompilationReportModal
        isOpen
        report={report}
        onClose={() => undefined}
      />,
    );
    expect(screen.getByText("A courier under neon.")).toBeInTheDocument();
    expect(screen.getByText("Task contract")).toBeInTheDocument();
    expect(screen.getByText("Assembly")).toBeInTheDocument();
    expect(screen.getByText("Copy report")).toBeInTheDocument();
  });
});
