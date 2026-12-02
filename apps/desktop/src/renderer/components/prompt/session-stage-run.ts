import { resolveStageContract } from "@prompthub/core/prompt-stage-contract";
import {
  SCRIPT_STAGE_ORDER,
  isValidUnitDuration,
  missingUnitMaterialSlots,
  type PromptScriptStage,
  type PromptUnitMaterials,
} from "@prompthub/core/prompt-script-flow";
import type { PromptOrchestrationInput } from "@prompthub/shared/types";

/**
 * One session stage run: the skill the chat already holds, the upstream stage
 * text, the text typed in the stage card, and the unit settings that the stage
 * contract and the blockers both read.
 */
export interface SessionStageRunInput {
  stage: PromptScriptStage;
  skillContent: string;
  upstream: string;
  draft: string;
  shotCount: number;
  durationSeconds: number;
  materials: PromptUnitMaterials;
  llmModelId?: string;
}

/** Why a stage cannot run yet; each value maps to a concrete fix. */
export type SessionStageBlocker =
  | "model"
  | "skill"
  | "upstream"
  | "duration"
  | "materials";

/**
 * The contract input follows the stage: earlier stages are text expansions, the
 * unit stage is a timed video prompt that also declares its material branch.
 */
function contractInput(input: SessionStageRunInput): PromptOrchestrationInput {
  const isUnit = input.stage === "unit";
  const contract: PromptOrchestrationInput = {
    prompt: input.draft.trim() || input.upstream.trim() || input.stage,
    mode: isUnit ? "video-text" : "expand",
    skill: isUnit ? "minimaxH3" : "k2",
    outputFormat: isUnit ? "h3" : "caption",
    guidanceMode: "agent-led",
    stage: input.stage,
    shotCount: input.shotCount,
  };
  if (!isUnit) return contract;
  return {
    ...contract,
    video: {
      durationSeconds: input.durationSeconds,
      shotCount: input.shotCount,
    },
    ...(input.materials.mode === "text"
      ? {}
      : { unitMaterials: input.materials }),
  };
}

/** Skill text plus the stage output contract, in that order. */
export function buildSessionStageSystem(input: SessionStageRunInput): string {
  const contract = resolveStageContract(contractInput(input));
  return [input.skillContent.trim(), contract?.system ?? ""]
    .filter(Boolean)
    .join("\n\n");
}

/** Upstream stage text, current draft, and the final-text-only instruction. */
export function buildSessionStageUserMessage(
  input: SessionStageRunInput,
): string {
  const index = SCRIPT_STAGE_ORDER.indexOf(input.stage);
  const upstreamStage = index > 0 ? SCRIPT_STAGE_ORDER[index - 1] : null;
  const upstream = input.upstream.trim();
  const draft = input.draft.trim();
  return [
    upstreamStage && upstream ? `Upstream ${upstreamStage}:\n${upstream}` : "",
    draft ? `Current ${input.stage} draft:\n${draft}` : "",
    `Write only the final ${input.stage} text. Return no commentary and no markdown fences.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Everything the stage still lacks. Order follows the stage flow so the UI can
 * present the first blocker as the next action.
 */
export function resolveSessionStageBlockers(
  input: SessionStageRunInput,
): SessionStageBlocker[] {
  const blockers: SessionStageBlocker[] = [];
  if (!input.llmModelId?.trim()) blockers.push("model");
  if (!input.skillContent.trim()) blockers.push("skill");
  const index = SCRIPT_STAGE_ORDER.indexOf(input.stage);
  if (index > 0 && !input.upstream.trim()) blockers.push("upstream");
  if (input.stage === "unit") {
    if (!isValidUnitDuration(input.durationSeconds)) blockers.push("duration");
    if (missingUnitMaterialSlots(input.materials).length > 0)
      blockers.push("materials");
  }
  return blockers;
}
