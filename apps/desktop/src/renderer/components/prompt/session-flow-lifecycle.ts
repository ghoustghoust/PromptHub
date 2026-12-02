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

/** The one call that removes a session; its flow row shares the same id. */
export interface SessionFlowRemoval {
  sessionId: string;
  /** Writes any pending debounced flow edit before the row is removed. */
  flushFlow: () => Promise<void>;
  deleteSession: (sessionId: string) => Promise<boolean>;
}

/**
 * Removes a session after flushing its flow. The main-process delete handler
 * removes the session row and the flow stored under the same id in one
 * transaction, so the renderer never deletes the flow on its own.
 *
 * The flush runs first so a queued write cannot recreate the flow row after the
 * handler removed it. Failures surface where the hooks already report them: the
 * session hook sets its history error when the session row cannot be removed,
 * and the flow hook keeps the stored flow when the delete does not run. This
 * helper adds no channel of its own, so it returns nothing.
 */
export async function deleteSessionWithFlow(
  removal: SessionFlowRemoval,
): Promise<void> {
  await removal.flushFlow();
  await removal.deleteSession(removal.sessionId);
}

/**
 * A saved session keeps its flow, so its versions are never at risk. A draft flow
 * with a version has no session to hold it and would be lost on a new session.
 */
export function draftNeedsDiscardConfirmation(
  activeSessionId: string | null,
  draftHasContent: boolean,
): boolean {
  if (!isDraftFlowScope(activeSessionId)) return false;
  return draftHasContent;
}

export interface NewSessionGuardOptions {
  activeSessionId: string | null;
  /** Whether the unsaved draft holds work a new session would drop. */
  draftHasContent: boolean;
  /**
   * Writes every queued flow edit. The flow is about to leave the screen, so an
   * edit still in flight would otherwise land on the row the user left.
   */
  flushFlow: () => Promise<void>;
  /** Asks the user before an unattached draft is cleared. */
  confirmDiscard: () => Promise<boolean>;
  /**
   * Clears the draft flow. Its failure is reported through the flow hook's error
   * and leaves the draft in place; see `startNewSessionWithGuard`.
   */
  discardDraft: () => void | Promise<void>;
  startNewSession: () => void;
}

/**
 * Starts a new session. The current flow is flushed first, then an unattached
 * draft with a version is only cleared after the user confirms; a cancel starts
 * nothing and keeps the flushed draft.
 *
 * The guard cannot observe a failed `discardDraft`: the flow hook reports it and
 * keeps the draft, which the new session still shows. The session therefore
 * starts either way, and this function claims nothing about the draft state.
 */
export async function startNewSessionWithGuard(
  options: NewSessionGuardOptions,
): Promise<void> {
  await options.flushFlow();
  if (
    draftNeedsDiscardConfirmation(
      options.activeSessionId,
      options.draftHasContent,
    )
  ) {
    if (!(await options.confirmDiscard())) return;
    await options.discardDraft();
  }
  options.startNewSession();
}
