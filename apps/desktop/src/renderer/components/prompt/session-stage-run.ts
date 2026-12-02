import { resolveStageContract } from "@prompthub/core/prompt-stage-contract";
import {
  SCRIPT_STAGE_ORDER,
  isValidUnitDuration,
  missingUnitMaterialSlots,
  type PromptScriptStage,
  type PromptUnitMaterials,
} from "@prompthub/core/prompt-script-flow";
import type { PromptOrchestrationInput } from "@prompthub/shared/types";
import { unitDeclaresMaterials } from "./script-flow-run-input";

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
  /** A selected skill is enough; its content is prepared on demand at run time. */
  skillSelected?: boolean;
}

/** Why a stage cannot run yet; each value maps to a concrete fix. */
export type SessionStageBlocker =
  | "model"
  | "skill"
  | "upstream"
  | "duration"
  | "materials";

/**
 * Only the fields the stage contract actually reads are set: `prompt` feeds the
 * storyboard shot-count parser, and the unit stage declares its video plan and
 * material branch. Mode, skill and output format never reach
 * `resolveStageContract`, so the unit stage gets no rule card it does not use.
 */
function contractInput(input: SessionStageRunInput): PromptOrchestrationInput {
  const contract: PromptOrchestrationInput = {
    prompt: input.draft.trim() || input.upstream.trim() || input.stage,
    stage: input.stage,
    shotCount: input.shotCount,
  };
  if (input.stage !== "unit") return contract;
  return {
    ...contract,
    video: {
      durationSeconds: input.durationSeconds,
      shotCount: input.shotCount,
    },
    ...(unitDeclaresMaterials(input.stage, input.materials)
      ? { unitMaterials: input.materials }
      : {}),
  };
}

/**
 * Skill text plus the stage output contract, in that order. The session returns
 * the stage text itself, so the contract is requested in plain-text mode and
 * never asks for a JSON payload.
 */
export function buildSessionStageSystem(input: SessionStageRunInput): string {
  const contract = resolveStageContract(contractInput(input), {
    plainText: true,
  });
  const skill = input.skillContent.trim();
  // `contractInput` always declares a stage, so the resolver cannot return
  // null here; the branch keeps the null check explicit instead of asserting.
  if (!contract) return skill;
  return [skill, contract.system].filter(Boolean).join("\n\n");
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
 * Every reason the stage cannot run yet, in resolution order: model, skill,
 * upstream material, then unit duration and materials. The order is part of the
 * contract: the UI presents the first entry as the next action, so it must not
 * be sorted or regrouped.
 */
export function resolveSessionStageBlockers(
  input: SessionStageRunInput,
): SessionStageBlocker[] {
  const blockers: SessionStageBlocker[] = [];
  if (!input.llmModelId?.trim()) blockers.push("model");
  if (!input.skillContent.trim() && input.skillSelected !== true) blockers.push("skill");
  const index = SCRIPT_STAGE_ORDER.indexOf(input.stage);
  if (index > 0 && !input.upstream.trim()) blockers.push("upstream");
  if (input.stage === "unit") {
    if (!isValidUnitDuration(input.durationSeconds)) blockers.push("duration");
    if (missingUnitMaterialSlots(input.materials).length > 0)
      blockers.push("materials");
  }
  return blockers;
}
