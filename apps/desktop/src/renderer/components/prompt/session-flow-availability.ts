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
