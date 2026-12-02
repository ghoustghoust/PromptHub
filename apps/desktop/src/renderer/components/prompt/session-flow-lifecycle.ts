import { scriptFlowHasContent, type PromptScriptFlow } from "@prompthub/core/prompt-script-flow";
import { SCRIPT_FLOW_DRAFT_ID } from "@prompthub/shared/constants/prompt-script-flow";

/**
 * The flow a workbench scope shows: a saved session's own row, or the shared
 * draft row while no session is attached. A whitespace-only id is no session, so
 * it resolves to the draft exactly like the flow hook's own id derivation.
 */
export function sessionFlowScopeId(activeSessionId: string | null): string {
  return activeSessionId?.trim() || SCRIPT_FLOW_DRAFT_ID;
}

/** True when the scope shows the shared draft row instead of a saved session's. */
export function isDraftFlowScope(activeSessionId: string | null): boolean {
  return sessionFlowScopeId(activeSessionId) === SCRIPT_FLOW_DRAFT_ID;
}

/** The two calls that remove a session and the flow stored under the same id. */
export interface SessionFlowRemoval {
  sessionId: string;
  deleteSession: (sessionId: string) => Promise<boolean>;
  deleteFlow: (sessionId: string) => Promise<void>;
}

/**
 * Removes a session and then its flow. The flow is only removed once the session
 * row is gone, so a refused or failed removal leaves the stored flow untouched.
 *
 * Failures surface where the hooks already report them: the session hook sets its
 * history error when the session row cannot be removed, and the flow hook sets its
 * flow error when the flow row cannot be deleted. This helper adds no channel of
 * its own, so it returns nothing.
 */
export async function deleteSessionWithFlow(removal: SessionFlowRemoval): Promise<void> {
  const removed = await removal.deleteSession(removal.sessionId);
  if (!removed) return;
  await removal.deleteFlow(removal.sessionId);
}

/**
 * A saved session keeps its flow, so its versions are never at risk. A draft flow
 * with a version has no session to hold it and would be lost on a new session.
 */
export function draftNeedsDiscardConfirmation(
  flow: PromptScriptFlow | null,
  activeSessionId: string | null,
): boolean {
  if (!isDraftFlowScope(activeSessionId)) return false;
  return scriptFlowHasContent(flow);
}

export interface NewSessionGuardOptions {
  flow: PromptScriptFlow | null;
  activeSessionId: string | null;
  /** Asks the user before an unattached draft is cleared. */
  confirmDiscard: () => Promise<boolean>;
  /**
   * Clears the draft row. Its failure is reported through the flow hook's error
   * and leaves the row in place; see `startNewSessionWithGuard`.
   */
  resetDraft: () => Promise<void>;
  startNewSession: () => void;
}

/**
 * Starts a new session. An unattached draft with a version is only cleared after
 * the user confirms, and a cancel starts nothing.
 *
 * The guard cannot observe a failed `resetDraft`: the flow hook reports it and
 * keeps the draft row, which the new session still shows. The session therefore
 * starts either way, and this function claims nothing about the draft state.
 */
export async function startNewSessionWithGuard(
  options: NewSessionGuardOptions,
): Promise<void> {
  if (draftNeedsDiscardConfirmation(options.flow, options.activeSessionId)) {
    if (!(await options.confirmDiscard())) return;
    await options.resetDraft();
  }
  options.startNewSession();
}
