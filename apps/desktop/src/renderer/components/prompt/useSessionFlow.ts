import { useCallback, useEffect, useState } from "react";
import { scriptFlowHasContent } from "@prompthub/core/prompt-script-flow";
import { SCRIPT_FLOW_DRAFT_ID } from "@prompthub/shared/constants/prompt-script-flow";
import { isDraftFlowScope, sessionFlowScopeId } from "./session-flow-lifecycle";
import { useScriptFlow, type ScriptFlowState } from "./useScriptFlow";

/** What moving the draft flow into a session did. */
export type SessionFlowAttachOutcome =
  /** The draft row now belongs to the session and no longer holds content. */
  | "attached"
  /** The session already built its own flow; the draft was left alone. */
  | "existing"
  /** There was no draft row to hand over, so the session still has no flow. */
  | "empty"
  /** The target could not be read or written; nothing was moved. */
  | "failed";

export interface SessionFlowState extends ScriptFlowState {
  /**
   * Hands the draft flow to a saved session. The target is read first: a session
   * that already stores a version keeps its flow and the draft stays where it is.
   */
  attachToSession: (sessionId: string) => Promise<SessionFlowAttachOutcome>;
  /** Deletes one session's flow without changing which flow is shown. */
  deleteFlow: (sessionId: string) => Promise<void>;
  /** Deletes the draft row and reads it back, so the workbench starts empty. */
  resetDraft: () => Promise<void>;
}

/**
 * The session workbench reads one flow per owner: the draft until the session is
 * saved, then that session's own row. Only the scope decides which flow is shown;
 * a lifecycle call never re-adopts the id it just removed. Lifecycle failures are
 * reported through the same `error` field as flow failures, so the workbench shows
 * one message.
 */
export function useSessionFlow(activeSessionId: string | null): SessionFlowState {
  // Saved session ids arrive from the session table; the shared derivation trims
  // them and falls back to the draft, so a padded id never reaches the db id guard.
  const flowId = sessionFlowScopeId(activeSessionId);
  const flow = useScriptFlow(flowId);
  const { reload, flush } = flow;
  const [lifecycleError, setLifecycleError] = useState("");

  // A message about the previous session's flow must not hang over the next one.
  useEffect(() => {
    setLifecycleError("");
  }, [flowId]);

  /**
   * A reload makes the stored flow (or its read error) the current state, so a
   * message left by an earlier lifecycle call must not sit on top of it.
   */
  const reloadAndClear = useCallback(
    async (id?: string) => {
      await reload(id);
      setLifecycleError("");
    },
    [reload],
  );

  const attachToSession = useCallback(
    async (sessionId: string): Promise<SessionFlowAttachOutcome> => {
      const id = sessionId.trim();
      if (!id || isDraftFlowScope(id)) {
        setLifecycleError("A saved session id is required to attach the script flow");
        return "failed";
      }
      setLifecycleError("");
      try {
        // A queued debounced write belongs to the row this hook shows. Writing it
        // now keeps its timer from recreating that row after the move.
        await flush();
        const target = await window.api.promptOrchestrator.getScriptFlow(id);
        if (target.ok !== true) {
          // Without the target state the move could overwrite a session's own flow.
          setLifecycleError(target.error.message);
          return "failed";
        }
        if (scriptFlowHasContent(target.data)) {
          // The session already stores versions: keep them and leave the draft.
          await reload(id);
          return "existing";
        }
        if (target.data) {
          // Settings without a version carry no work, but the row blocks the move.
          const cleared = await window.api.promptOrchestrator.deleteScriptFlow(id);
          if (cleared.ok !== true) {
            setLifecycleError(cleared.error.message);
            return "failed";
          }
        }
        const moved = await window.api.promptOrchestrator.attachScriptFlow(id);
        if (moved.ok !== true) {
          setLifecycleError(moved.error.message);
          return "failed";
        }
        // A null target means no draft row existed, so nothing was handed over.
        if (moved.data === null) return "empty";
        // The move is refused when the target fills between the read and the move.
        // The draft row would still exist then; report the session's own flow.
        const draftLeft = await window.api.promptOrchestrator.getScriptFlow(SCRIPT_FLOW_DRAFT_ID);
        if (draftLeft.ok === true && draftLeft.data !== null) {
          await reload(id);
          return "existing";
        }
        await reload(id);
        return "attached";
      } catch (cause) {
        setLifecycleError(cause instanceof Error ? cause.message : String(cause));
        return "failed";
      }
    },
    [flush, reload],
  );

  const deleteFlow = useCallback(
    async (sessionId: string): Promise<void> => {
      const id = sessionId.trim();
      if (!id) {
        setLifecycleError("A script flow id is required to delete a flow");
        return;
      }
      if (isDraftFlowScope(id)) {
        // The draft has its own reset path; deleting it here would bypass it.
        setLifecycleError("The draft flow is reset, not deleted");
        return;
      }
      setLifecycleError("");
      try {
        // Same reason as the move: a queued write would recreate the deleted row.
        await flush();
        const reply = await window.api.promptOrchestrator.deleteScriptFlow(id);
        if (reply.ok !== true) {
          setLifecycleError(reply.error.message);
          return;
        }
        // Nothing is read back here. Reloading by the removed id would adopt it
        // again and send the next version to an orphan row: deleting the shown
        // session re-scopes this hook to the draft through the session prop, and
        // deleting any other session leaves the shown flow alone.
      } catch (cause) {
        setLifecycleError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [flush],
  );

  const resetDraft = useCallback(async (): Promise<void> => {
    setLifecycleError("");
    try {
      await flush();
      const reply = await window.api.promptOrchestrator.deleteScriptFlow(SCRIPT_FLOW_DRAFT_ID);
      if (reply.ok !== true) {
        setLifecycleError(reply.error.message);
        return;
      }
      await reload();
    } catch (cause) {
      setLifecycleError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [flush, reload]);

  return {
    ...flow,
    error: lifecycleError || flow.error,
    reload: reloadAndClear,
    attachToSession,
    deleteFlow,
    resetDraft,
  };
}
