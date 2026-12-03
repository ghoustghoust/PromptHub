import {
  canStartPromptFlowStep,
  currentPromptFlowVersion,
  flowNeedsOwnerBinding,
} from "@prompthub/core/prompt-flow";
import {
  DEFAULT_SCRIPT_SHOT_COUNT,
  DEFAULT_UNIT_DURATION_SECONDS,
  createUnitMaterials,
  isValidUnitDuration,
  missingUnitMaterialSlots,
  type PromptUnitDialogue,
  type PromptUnitMaterialKind,
  type PromptUnitMaterialMode,
  type PromptUnitMaterials,
} from "@prompthub/core/prompt-script-flow";
import { resolveStageContract } from "@prompthub/core/prompt-stage-contract";
import type {
  PromptFlow,
  PromptFlowStep,
  PromptFlowStepSettings,
  PromptScriptRunSnapshot,
} from "@prompthub/shared/types";

/**
 * One step run of a Skill-declared flow: the skill the chat already holds, the
 * text the completed dependencies produced, the text typed in the step card, and
 * the settings a unit step is planned for.
 */
export interface SessionFlowStepRunInput {
  step: PromptFlowStep;
  skillContent: string;
  /** A selected skill is enough; its content is prepared on demand at run time. */
  skillSelected?: boolean;
  /** Completed dependency versions, joined under their step titles. */
  upstream: string;
  draft: string;
  settings: PromptFlowStepSettings;
  /** Stored flow; a missing one leaves only dependency-free steps runnable. */
  flow?: PromptFlow;
  /**
   * The stored flow has no Skill owner. A non-legacy flow may not run until it
   * is bound, so the wrong Skill's method cannot write these steps.
   */
  ownerMissing?: boolean;
  llmModelId?: string;
}

/** Why a step cannot run yet; each value maps to a concrete fix. */
export type FlowStepBlocker =
  | "model"
  | "skill"
  | "skillOwnerMismatch"
  | "skillOwnerMissing"
  | "dependency"
  | "duration"
  | "materials";

export interface SessionFlowStepRunResult {
  text: string;
  truncated: boolean;
  canceled: boolean;
  run: PromptScriptRunSnapshot;
}

export interface SessionFlowStepRunStats {
  elapsedMs: number;
  truncated: boolean;
  canceled: boolean;
}

/** What finishing one step run does to the flow. */
export type SessionFlowStepCompletion =
  /** The reply finished: its text becomes a version with its run snapshot. */
  | { action: "save"; text: string; run: PromptScriptRunSnapshot }
  /** The user stopped the run: the streamed text stays a draft. */
  | { action: "keep-draft"; draft: string };

/** A unit step reads these three settings; the defaults keep the card and the run equal. */
export interface ResolvedFlowUnitSettings {
  shotCount: number;
  durationSeconds: number;
  materials: PromptUnitMaterials;
  dialogue: PromptUnitDialogue;
  aspectRatio: string;
  resolution: string;
}

/**
 * The card asks the same core gate the record rule uses, so a step is never
 * shown as runnable and then refused when its version is written. A
 * dependency-free step needs no flow, so a fresh template can offer its first
 * step before anything is stored.
 */
export function dependencyIsReady(
  flow: PromptFlow | undefined,
  step: PromptFlowStep,
): boolean {
  if (!flow) return step.dependsOn.length === 0;
  return canStartPromptFlowStep(flow, step.id);
}

/** The stored settings a unit step reads, with the defaults both surfaces share. */
export function resolveFlowUnitSettings(
  settings: PromptFlowStepSettings,
  step?: PromptFlowStep,
): ResolvedFlowUnitSettings {
  const params = step?.kind === "unit" ? step.params : undefined;
  return {
    shotCount: settings.shotCount ?? params?.shotCount ?? DEFAULT_SCRIPT_SHOT_COUNT,
    durationSeconds:
      settings.durationSeconds ??
      params?.durationSeconds ??
      DEFAULT_UNIT_DURATION_SECONDS,
    materials:
      settings.materials ?? createUnitMaterials(params?.imageMode ?? "text"),
    dialogue: settings.dialogue ?? params?.dialogue ?? "optional",
    aspectRatio: settings.aspectRatio ?? params?.aspectRatio ?? "",
    resolution: settings.resolution ?? params?.resolution ?? "",
  };
}

/**
 * Skill text plus the step's own output contract, in that order. A unit step
 * gets the timed plain-text contract the video skills accept; a text step gets
 * its declared guidance, or a generic instruction to write this step's text.
 */
export function buildFlowStepSystem(input: SessionFlowStepRunInput): string {
  const step = input.step;
  const skill = input.skillContent.trim();
  const finalText =
    "Write only the final text for this step. Return no commentary and no markdown fences.";
  if (step.kind === "unit") {
    const settings = resolveFlowUnitSettings(input.settings, step);
    const contract = resolveStageContract(
      {
        prompt: input.draft.trim() || input.upstream.trim() || step.title,
        mode: "video-text",
        skill: "minimaxH3",
        outputFormat: "h3",
        guidanceMode: "agent-led",
        stage: "unit",
        shotCount: settings.shotCount,
        video: {
          durationSeconds: settings.durationSeconds,
          shotCount: settings.shotCount,
        },
        ...(settings.materials.mode !== "text"
          ? { unitMaterials: settings.materials }
          : {}),
        dialogueRequirement: settings.dialogue,
        ...(settings.aspectRatio ? { unitAspectRatio: settings.aspectRatio } : {}),
        ...(settings.resolution ? { unitResolution: settings.resolution } : {}),
      },
      { plainText: true },
    );
    return [skill, contract?.system ?? "", finalText]
      .filter(Boolean)
      .join("\n\n");
  }
  const guidance =
    step.guidance?.trim() || `Write the ${step.title} text for this step.`;
  return [skill, guidance, finalText].filter(Boolean).join("\n\n");
}

/** Upstream text, the current draft, and the final-text-only instruction. */
export function buildFlowStepUserMessage(
  input: SessionFlowStepRunInput,
): string {
  const upstream = input.upstream.trim();
  const draft = input.draft.trim();
  return [
    upstream ? `Upstream:\n${upstream}` : "",
    draft ? `Current ${input.step.title} draft:\n${draft}` : "",
    `Return the complete ${input.step.title} text.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Every reason the step cannot run yet, in resolution order: model, skill, an
 * unfinished dependency, then the unit duration and its material slots. The UI
 * presents the first entry as the next action, so the order must not be sorted.
 */
export function resolveFlowStepBlockers(
  input: SessionFlowStepRunInput,
): FlowStepBlocker[] {
  const blockers: FlowStepBlocker[] = [];
  if (!input.llmModelId?.trim()) blockers.push("model");
  if (!input.skillContent.trim() && input.skillSelected !== true)
    blockers.push("skill");
  // A non-legacy flow without an owner may not run: the selected Skill's
  // instructions must not write steps that were never bound to it.
  if (input.ownerMissing === true && input.flow && flowNeedsOwnerBinding(input.flow))
    blockers.push("skillOwnerMissing");
  if (!dependencyIsReady(input.flow, input.step)) blockers.push("dependency");
  if (input.step.kind === "unit") {
    const settings = resolveFlowUnitSettings(input.settings, input.step);
    if (!isValidUnitDuration(settings.durationSeconds))
      blockers.push("duration");
    if (missingUnitMaterialSlots(settings.materials).length > 0)
      blockers.push("materials");
  }
  return blockers;
}

/**
 * The text a step builds on: the current version of every completed dependency,
 * each under its step title and in template order. A skipped dependency left the
 * run, so it contributes nothing even when it keeps older text.
 */
export function buildFlowUpstream(
  flow: PromptFlow | null,
  step: PromptFlowStep,
): string {
  if (!flow) return "";
  const skipped = flow.skipped ?? [];
  const parts: string[] = [];
  for (const dependency of step.dependsOn) {
    if (skipped.includes(dependency)) continue;
    const text = currentPromptFlowVersion(flow, dependency)?.text.trim() ?? "";
    if (!text) continue;
    const title =
      flow.template.steps.find((entry) => entry.id === dependency)?.title ??
      dependency;
    parts.push(`${title}:\n${text}`);
  }
  return parts.join("\n\n");
}

/** The dependencies a step still waits for, as titles the card can name. */
export function missingFlowDependencies(
  flow: PromptFlow | null,
  step: PromptFlowStep,
): string[] {
  if (!flow) return [];
  const skipped = flow.skipped ?? [];
  return step.dependsOn
    .filter(
      (id) =>
        !skipped.includes(id) &&
        currentPromptFlowVersion(flow, id) === undefined,
    )
    .map(
      (id) => flow.template.steps.find((entry) => entry.id === id)?.title ?? id,
    );
}

/**
 * Decides whether a finished run is saved. A canceled run never writes a version
 * the model did not finish; a truncated one is still complete enough to save,
 * and its snapshot already carries the truncation mark.
 */
export function planFlowStepCompletion(
  result: SessionFlowStepRunResult,
): SessionFlowStepCompletion {
  if (result.canceled) return { action: "keep-draft", draft: result.text };
  return { action: "save", text: result.text, run: result.run };
}

/** Writes one unit length without touching the other settings. */
export function withUnitDuration(
  settings: PromptFlowStepSettings,
  durationSeconds: number,
): PromptFlowStepSettings {
  return { ...settings, durationSeconds };
}

/** Writes the shot count the unit step must produce. */
export function withUnitShotCount(
  settings: PromptFlowStepSettings,
  shotCount: number,
): PromptFlowStepSettings {
  return { ...settings, shotCount };
}

/** Writes the spoken-dialogue requirement without touching other settings. */
export function withUnitDialogue(
  settings: PromptFlowStepSettings,
  dialogue: PromptUnitDialogue,
): PromptFlowStepSettings {
  return { ...settings, dialogue };
}

export function withUnitAspectRatio(
  settings: PromptFlowStepSettings,
  aspectRatio: string,
): PromptFlowStepSettings {
  return { ...settings, aspectRatio: aspectRatio.trim() || undefined };
}

export function withUnitResolution(
  settings: PromptFlowStepSettings,
  resolution: string,
): PromptFlowStepSettings {
  return { ...settings, resolution: resolution.trim() || undefined };
}

/**
 * A required unit must contain at least one speaker line. A time range or a
 * camera field is not dialogue, so the line must start with a non-numeric label
 * and a colon.
 */
export function unitDialogueSatisfied(text: string): boolean {
  return text.split(/\r?\n/).some((line) => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    if (/^(镜头|分镜|shot|scene)\b/i.test(trimmed)) return false;
    return /^[^\d|:：\s][^|:：]{0,31}[:：]\s*\S+/.test(trimmed);
  });
}
/**
 * Rebuilds the material slots of another mode. Reference images that still have
 * a slot keep their file, so switching modes and back does not drop them.
 */
export function withUnitMode(
  settings: PromptFlowStepSettings,
  mode: PromptUnitMaterialMode,
): PromptFlowStepSettings {
  const current = resolveFlowUnitSettings(settings);
  const next = createUnitMaterials(mode, current.materials.referenceCount);
  return {
    ...settings,
    materials: {
      ...next,
      slots: next.slots.map(
        (slot) =>
          current.materials.slots.find(
            (previous) =>
              previous.kind === slot.kind &&
              previous.index === slot.index &&
              previous.fileName,
          ) ?? slot,
      ),
    },
  };
}

/** Fills or clears one slot; an empty patch value removes the stored name. */
export function withUnitMaterialSlot(
  settings: PromptFlowStepSettings,
  kind: PromptUnitMaterialKind,
  index: number | undefined,
  patch: { fileName?: string; label?: string; description?: string },
): PromptFlowStepSettings {
  const current = resolveFlowUnitSettings(settings);
  return {
    ...settings,
    materials: {
      ...current.materials,
      slots: current.materials.slots.map((slot) =>
        slot.kind === kind && slot.index === index
          ? { ...slot, ...patch }
          : slot,
      ),
    },
  };
}
