import type { TFunction } from "i18next";
import type { PromptFlowStep } from "@prompthub/shared/types";

/**
 * Labels for the four legacy stages, keyed by step id. A migrated legacy step
 * stores its id as the title, so the id is the only thing left to translate;
 * the keys are the same four stage names the fixed-stage flow used.
 */
const LEGACY_STEP_LABELS: Record<string, (t: TFunction) => string> = {
  outline: (t) => t("session.flow.stage.outline"),
  script: (t) => t("session.flow.stage.script"),
  storyboard: (t) => t("session.flow.stage.storyboard"),
  unit: (t) => t("session.flow.stage.unit"),
};

/**
 * A step's display title. A step with no distinct title (its title equals its
 * id, as migrated legacy steps do) is labeled by id in the user's locale so a
 * stored neutral title never reaches the screen untranslated. Every other step
 * shows the title its Skill declared.
 */
export function flowStepLabel(
  step: Pick<PromptFlowStep, "id" | "title">,
  t: TFunction,
): string {
  if (step.title !== step.id) return step.title;
  const label = LEGACY_STEP_LABELS[step.id];
  return label ? label(t) : step.title;
}