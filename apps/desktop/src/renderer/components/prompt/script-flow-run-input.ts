import type { PromptOrchestrationInput } from "@prompthub/shared/types";
import type {
  PromptScriptStage,
  PromptUnitMaterials,
} from "@prompthub/core/prompt-script-flow";
import type { ScriptFlowState } from "./useScriptFlow";

/**
 * A unit declares its material branch only when that branch is not text: text
 * materials carry no frame guidance, so neither the run nor the stage contract
 * receives them.
 */
export function unitDeclaresMaterials(
  stage: PromptScriptStage,
  materials: PromptUnitMaterials,
): boolean {
  return stage === "unit" && materials.mode !== "text";
}

/**
 * Fields a workbench run owes to the script flow. A run that belongs to no flow
 * and has no step material stays a plain single-shot run; a unit run also
 * declares its material branch so the stage contract can follow it.
 */
export function scriptFlowRunFields(
  state: Pick<
    ScriptFlowState,
    "flow" | "stepContext" | "stage" | "shotCount" | "materials"
  >,
): Partial<PromptOrchestrationInput> {
  const stepContext = state.stepContext.trim();
  if (!state.flow && !stepContext) return {};
  return {
    ...(stepContext ? { stepContext: state.stepContext } : {}),
    stage: state.stage,
    shotCount: state.shotCount,
    ...(unitDeclaresMaterials(state.stage, state.materials)
      ? { unitMaterials: state.materials }
      : {}),
  };
}
