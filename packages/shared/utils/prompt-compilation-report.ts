import type {
  PromptAssemblyReport,
  PromptEvidenceLedger,
  PromptRunLoad,
} from "../types/prompt-orchestrator";
import type { PromptTaskContract } from "../types/prompt-task-contract";

export interface PromptCompilationReportInput {
  runId?: string;
  mode: string;
  skill: string;
  outputFormat?: string;
  modelId?: string;
  createdAt?: number;
  finalPrompt: string;
  sourcePrompt?: string;
  taskContract?: PromptTaskContract;
  evidence?: PromptEvidenceLedger;
  assembly?: PromptAssemblyReport;
  load?: PromptRunLoad;
  warnings: string[];
  /** True when only a stored excerpt was available instead of the full prompt. */
  excerpted?: boolean;
}

export interface PromptCompilationReport extends PromptCompilationReportInput {
  generatedAt: string;
}

export function buildPromptCompilationReport(
  input: PromptCompilationReportInput,
): PromptCompilationReport {
  return {
    ...input,
    warnings: [...input.warnings],
    generatedAt: new Date().toISOString(),
  };
}

export function allowedResourceKeys(contract: PromptTaskContract): string[] {
  const keys: string[] = [];
  for (const [key, rule] of Object.entries(contract.resources)) {
    if (
      rule &&
      typeof rule === "object" &&
      "allowed" in rule &&
      rule.allowed === true
    ) {
      keys.push(key);
    }
  }
  return keys;
}

export function compilationReportMarkdown(
  report: PromptCompilationReport,
): string {
  const lines = [
    "# Prompt compilation report",
    "",
    `- Run: ${report.runId ?? "not recorded"}`,
    `- Mode: ${report.mode}`,
    `- Skill: ${report.skill}`,
    `- Output format: ${report.outputFormat ?? "—"}`,
    `- Model: ${report.modelId ?? "—"}`,
    `- Created: ${report.createdAt ? new Date(report.createdAt).toISOString() : "—"}`,
    `- Generated: ${report.generatedAt}`,
  ];
  if (report.excerpted) {
    lines.push("- Note: the stored prompt is an excerpt, not the full result.");
  }
  lines.push(
    "",
    "## Final prompt",
    "",
    report.finalPrompt.trim() || "(empty)",
  );
  if (report.sourcePrompt?.trim()) {
    lines.push("", "## Source prompt", "", report.sourcePrompt.trim());
  }
  if (report.taskContract) {
    const allowed = allowedResourceKeys(report.taskContract);
    lines.push(
      "",
      "## Task contract",
      "",
      `- Task: ${report.taskContract.taskKind}`,
      `- Writing: ${report.taskContract.writing}`,
      `- Signature: ${report.taskContract.signature}`,
      `- Allowed resources: ${allowed.join(", ") || "none"}`,
      `- Rejected resources: ${report.taskContract.rejectedResources.length}`,
    );
  }
  if (report.assembly) {
    lines.push(
      "",
      "## Assembly",
      "",
      `- Strategy: ${report.assembly.strategy}`,
      `- Deterministic parts: ${report.assembly.deterministicParts.join(", ") || "none"}`,
      `- Verified facts: ${report.assembly.verifiedFacts.join(", ") || "none"}`,
      `- Missing facts: ${report.assembly.missingFacts.join(", ") || "none"}`,
    );
  }
  if (report.evidence) {
    lines.push(
      "",
      "## Evidence",
      "",
      `- Retrieval rounds: ${report.evidence.observations.retrievalRounds}`,
      `- Retrieval queries: ${report.evidence.observations.retrievalQueries}`,
      `- Candidates shown: ${report.evidence.observations.candidatesShown}`,
      `- Knowledge modules: ${report.evidence.observations.knowledgeModules}`,
      `- Reference cards: ${report.evidence.observations.referenceCards}`,
      `- Model claims: ${report.evidence.modelClaims}`,
    );
  }
  if (report.load) {
    lines.push(
      "",
      "## Load",
      "",
      `- Total tokens: ${report.load.totalTokens}`,
      `- Rounds: ${report.load.rounds}`,
      `- Tool calls: ${report.load.toolCalls}`,
      `- Candidates: ${report.load.candidates}`,
      `- Breakdown: ${Object.entries(report.load.breakdown)
        .map(([key, value]) => `${key} ${value}`)
        .join(", ")}`,
    );
  }
  lines.push(
    "",
    "## Warnings",
    "",
    report.warnings.length > 0 ? report.warnings.join("\n") : "None.",
    "",
    "This report proves what ran and what it was allowed to use; it does not claim downstream quality.",
  );
  return lines.join("\n");
}