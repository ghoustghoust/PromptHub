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
 * Whether the flow on screen was opened for a Skill the user has since left.
 * The flow keeps the Skill it was written with — switching Skill never replaces
 * its template or versions — so the surface says whose flow is still shown.
 */
export function flowFromOtherSkill(
  /** Skill the flow was opened for; null before any flow exists. */
  flowOwnerSkillId: string | null,
  selectedSkillId: string,
  hasFlow: boolean,
): boolean {
  return (
    hasFlow && flowOwnerSkillId !== null && flowOwnerSkillId !== selectedSkillId
  );
}

/**
 * Whether a newly saved session may adopt the draft flow. Another Skill's flow
 * must not move into this session: its steps and versions belong to the Skill
 * that wrote them, and the notice already says so.
 */
export function canAttachDraftFlow(
  flowOwnerSkillId: string | null,
  selectedSkillId: string,
  hasDraftFlow: boolean,
): boolean {
  return !flowFromOtherSkill(flowOwnerSkillId, selectedSkillId, hasDraftFlow);
}

/**
 * The Skill a draft flow still belongs to after another Skill is installed. An
 * install starts a fresh conversation but does not rewrite the flow it kept, so
 * the previous-Skill notice is armed from this id.
 */
export function draftFlowOwnerAfterInstall(
  draftFlowKept: boolean,
  previousSkillId: string,
): string | null {
  if (!draftFlowKept) return null;
  return previousSkillId.trim() || null;
}
