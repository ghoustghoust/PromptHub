import { scriptFlowHasContent, type PromptScriptFlow } from "@prompthub/core/prompt-script-flow";

/** The two calls that remove a session and the flow stored under the same id. */
export interface SessionFlowRemoval {
  sessionId: string;
  deleteSession: (sessionId: string) => Promise<boolean>;
  deleteFlow: (sessionId: string) => Promise<void>;
}

/**
 * Removes a session and then its flow. The flow is only removed once the session
 * row is gone, so a refused or failed removal leaves the stored flow untouched.
 */
export async function deleteSessionWithFlow(removal: SessionFlowRemoval): Promise<boolean> {
  const removed = await removal.deleteSession(removal.sessionId);
  if (!removed) return false;
  await removal.deleteFlow(removal.sessionId);
  return true;
}

/**
 * A saved session keeps its flow, so its versions are never at risk. A draft flow
 * with a version has no session to hold it and would be lost on a new session.
 */
export function draftNeedsDiscardConfirmation(
  flow: PromptScriptFlow | null,
  activeSessionId: string | null,
): boolean {
  if (activeSessionId !== null && activeSessionId.trim() !== "") return false;
  return scriptFlowHasContent(flow);
}

export interface NewSessionGuardOptions {
  flow: PromptScriptFlow | null;
  activeSessionId: string | null;
  /** Asks the user before an unattached draft is cleared. */
  confirmDiscard: () => Promise<boolean>;
  resetDraft: () => Promise<void>;
  startNewSession: () => void;
}

/**
 * Starts a new session, clearing the unattached draft first only when the user
 * confirms. Returns whether the new session was started.
 */
export async function startNewSessionWithGuard(
  options: NewSessionGuardOptions,
): Promise<boolean> {
  if (draftNeedsDiscardConfirmation(options.flow, options.activeSessionId)) {
    if (!(await options.confirmDiscard())) return false;
    await options.resetDraft();
  }
  options.startNewSession();
  return true;
}