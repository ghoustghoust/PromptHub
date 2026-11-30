import type {
  PromptOrchestrationInput,
  PromptOrchestrationMode,
  PromptOrchestrationOutputFormat,
  PromptOrchestrationSkill,
} from "@prompthub/shared/types";
import type {
  PromptScriptStage,
  PromptUnitMaterials,
} from "@prompthub/core/prompt-script-flow";

export interface SessionStageSpec {
  skill: PromptOrchestrationSkill;
  mode: PromptOrchestrationMode;
  outputFormat: PromptOrchestrationOutputFormat;
}

/** Text stages use the caption rule card; the generation unit uses H3. */
export function sessionStageSpec(stage: PromptScriptStage): SessionStageSpec {
  if (stage === "unit") {
    return { skill: "minimaxH3", mode: "video-text", outputFormat: "h3" };
  }
  return { skill: "k2", mode: "expand", outputFormat: "caption" };
}

export interface SessionRunInputOptions {
  stage: PromptScriptStage;
  intent: string;
  stepContext: string;
  shotCount: number;
  materials: PromptUnitMaterials;
  durationSeconds?: number;
}

/** Builds the same contract the single-shot workbench sends for a flow stage. */
export function buildSessionRunInput(options: SessionRunInputOptions): PromptOrchestrationInput {
  const spec = sessionStageSpec(options.stage);
  const stepContext = options.stepContext.trim();
  return {
    prompt: options.intent.trim(),
    mode: spec.mode,
    skill: spec.skill,
    outputFormat: spec.outputFormat,
    guidanceMode: "agent-led",
    stage: options.stage,
    shotCount: options.shotCount,
    systemPromptLayerContextSize: 32768,
    ...(stepContext ? { stepContext } : {}),
    ...(options.stage === "unit" && options.materials.mode !== "text"
      ? { unitMaterials: options.materials }
      : {}),
    ...(options.stage === "unit"
      ? {
          video: {
            durationSeconds: options.durationSeconds ?? 8,
            shotCount: options.shotCount,
          },
        }
      : {}),
  };
}

export type SessionRunBlocker = "model" | "intent";

export interface SessionRunBlockerOptions {
  llmModelId: string;
  intent: string;
  stage: PromptScriptStage;
}

export function resolveSessionRunBlockers(
  options: SessionRunBlockerOptions,
): SessionRunBlocker[] {
  const blockers: SessionRunBlocker[] = [];
  if (!options.llmModelId) blockers.push("model");
  if (!options.intent.trim()) blockers.push("intent");
  return blockers;
}

const INFORMATIONAL_SESSION_WARNINGS = new Set([
  "No compatible vocabulary terms were selected.",
  "Token counts are deterministic estimates, not official MOSS/MiniMax tokenizer counts.",
]);

/** Session runs use no vocabulary bench, so its two informational notes are noise. */
export function filterSessionWarnings(warnings: string[]): string[] {
  return warnings.filter((warning) => {
    const text = warning.trim();
    return !INFORMATIONAL_SESSION_WARNINGS.has(text) && !text.startsWith("Token counts ");
  });
}