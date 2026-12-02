import type { PromptScriptRunSnapshot } from "@prompthub/core/prompt-script-flow";
import type { SessionStageRunResult } from "./useSessionStageRun";

/** What finishing one stage run does to the flow. */
export type SessionStageCompletion =
  /** The reply finished: its text becomes a version with its run snapshot. */
  | { action: "save"; text: string; run: PromptScriptRunSnapshot }
  /** The user stopped the run: the streamed text stays a draft. */
  | { action: "keep-draft"; draft: string };

/**
 * Decides whether a finished run is saved. A canceled run never writes a version
 * the model did not finish; a truncated one is still complete enough to save,
 * and its snapshot already carries the truncation mark.
 */
export function planStageCompletion(result: SessionStageRunResult): SessionStageCompletion {
  if (result.canceled) return { action: "keep-draft", draft: result.text };
  return { action: "save", text: result.text, run: result.run };
}
