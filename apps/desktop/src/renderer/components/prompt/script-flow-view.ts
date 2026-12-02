import {
  SCRIPT_STAGE_ORDER,
  currentScriptVersion,
  nextScriptStage,
  staleScriptStages,
  type PromptScriptFlow,
  type PromptScriptStage,
  type PromptScriptVersion,
  type PromptUnitMaterials,
} from "@prompthub/core/prompt-script-flow";

export type ScriptStageStatus = "done" | "next" | "stale" | "empty";

/** What the stage badge should say, given the stored flow. */
export function scriptStageStatus(
  flow: PromptScriptFlow,
  stage: PromptScriptStage,
): ScriptStageStatus {
  const current = currentScriptVersion(flow, stage);
  if (!current) return stage === nextScriptStage(flow) ? "next" : "empty";
  return staleScriptStages(flow).includes(stage) ? "stale" : "done";
}

/**
 * A stage can be written once its immediate upstream exists. Revising a stage
 * that already has text is always allowed.
 */
export function canSaveStage(flow: PromptScriptFlow, stage: PromptScriptStage): boolean {
  const index = SCRIPT_STAGE_ORDER.indexOf(stage);
  if (index < 0) return false;
  if (currentScriptVersion(flow, stage)) return true;
  if (index === 0) return true;
  return currentScriptVersion(flow, SCRIPT_STAGE_ORDER[index - 1]) !== undefined;
}

/**
 * The text a stage builds on: the latest version of the stage immediately
 * before it. The outline and an unread flow have no upstream, so they return an
 * empty string rather than blocking the run on text nobody can supply.
 */
export function previousStageText(
  flow: PromptScriptFlow | null,
  stage: PromptScriptStage,
): string {
  if (!flow) return "";
  const index = SCRIPT_STAGE_ORDER.indexOf(stage);
  if (index <= 0) return "";
  return currentScriptVersion(flow, SCRIPT_STAGE_ORDER[index - 1])?.text ?? "";
}

function copyMaterials(materials: PromptUnitMaterials): PromptUnitMaterials {
  return { ...materials, slots: materials.slots.map((slot) => ({ ...slot })) };
}

/**
 * A version record is handed to the picker, not shared. Its nested records are
 * copied so a renderer that edits them cannot mutate the flow held in state.
 */
function copyVersion(version: PromptScriptVersion): PromptScriptVersion {
  return {
    ...version,
    ...(version.basedOn ? { basedOn: { ...version.basedOn } } : {}),
    ...(version.materials ? { materials: copyMaterials(version.materials) } : {}),
    ...(version.run ? { run: { ...version.run } } : {}),
  };
}

/** Stored versions newest first, as full records so the picker can show the run. */
export function stageVersions(
  flow: PromptScriptFlow,
  stage: PromptScriptStage,
): PromptScriptVersion[] {
  return [...flow.versions[stage]].reverse().map(copyVersion);
}
