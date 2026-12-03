import type { PromptFlow, PromptFlowTemplate } from "@prompthub/shared/types";

/** The two Session surfaces: free conversation and the Skill-declared flow. */
export type SessionMode = "chat" | "flow";

/**
 * Whether Session may offer the flow workspace. A Skill that declares a
 * `flow.json` template offers it, and a stored flow keeps it on screen even when
 * the currently selected Skill has none: its versions outlive the selection.
 */
export function canOfferFlow(
  template: PromptFlowTemplate | null,
  flow: PromptFlow | null,
): boolean {
  return Boolean(template || flow);
}

/**
 * Whether the flow on screen belongs to another Skill than the selected one.
 * The owner is the stored `ownerSkillId`, so a selection change alone cannot
 * rewrite which Skill's method writes these steps.
 */
export function flowFromOtherSkill(
  /** Stored owner of the flow; null for an unowned or missing flow. */
  flowOwnerSkillId: string | null,
  selectedSkillId: string,
  hasFlow: boolean,
): boolean {
  return (
    hasFlow && flowOwnerSkillId !== null && flowOwnerSkillId !== selectedSkillId
  );
}

/**
 * Whether a newly saved session may adopt the draft flow. A flow owned by
 * another Skill must not move into this session: its steps and versions belong
 * to the Skill that wrote them. An unowned draft can move and is bound to the
 * selected Skill on the way.
 */
export function canAttachDraftFlow(
  flowOwnerSkillId: string | null,
  selectedSkillId: string,
  hasDraftFlow: boolean,
): boolean {
  return !flowFromOtherSkill(flowOwnerSkillId, selectedSkillId, hasDraftFlow);
}
