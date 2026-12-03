import { useCallback, useEffect, useRef, useState } from "react";
import { SESSION_STAGE_OVER_BUDGET } from "./session-flow-error";
import {
  buildFlowStepSystem,
  buildFlowStepUserMessage,
  resolveFlowUnitSettings,
  type SessionFlowStepRunInput,
  type SessionFlowStepRunResult,
  type SessionFlowStepRunStats,
} from "./session-flow-step-run";

/** Reply budget a step run plans for; matches the chat reserve. */
const STEP_OUTPUT_TOKENS = 4096;

export interface SessionFlowStepRunOptions {
  llmModelId: string;
  materialsText: string;
  contextTokens: number;
  /**
   * Owner of the flow on screen: a saved session id, or null for the draft.
   * A run that started on another owner must never report into this one.
   */
  flowId: string | null;
  /**
   * Which flow instance of that owner is on screen. Replacing the flow without
   * changing the owner (a discarded draft rebuilt from its template, a reset)
   * also ends the run: its text was written for the flow that is gone.
   */
  flowEpoch: number;
}

/** One run owner: the stored owner plus the instance the run was started on. */
function runOwnerToken(flowId: string | null, flowEpoch: number): string {
  return `${flowId ?? "draft"}#${flowEpoch}`;
}

export interface SessionFlowStepRunState {
  /**
   * Streams one step run. `onComplete` runs only for a finished reply: a
   * canceled run still reports its streamed text through it, but the caller
   * must keep that text as a draft instead of saving a version.
   */
  run: (
    input: SessionFlowStepRunInput,
    onComplete: (result: SessionFlowStepRunResult) => void | Promise<void>,
  ) => Promise<void>;
  cancel: () => Promise<void>;
  /** Drops the last run's text, error and stats, e.g. when the step changes. */
  reset: () => void;
  running: boolean;
  /**
   * Step the visible text, error and truncation mark belong to. A run keeps
   * reporting after the user opens another step, so the card may only show
   * them when this id is the step it displays.
   */
  runStepId: string | null;
  draftText: string;
  error: string;
  canceled: boolean;
  stats: SessionFlowStepRunStats | null;
}

/**
 * Runs one flow step through the session chat stream. The run owns its streamed
 * text and cancellation run id; the workspace owns saving a version, so a
 * canceled or over-budget run never writes over the stored flow.
 *
 * A run also belongs to the flow it started on: when the owner or the flow
 * instance changes (another session, the draft attached to a session, a discarded
 * draft rebuilt from its template, a reset), the run is stopped and a reply that
 * still arrives is dropped before it can reach the new flow.
 */
export function useSessionFlowStepRun(
  options: SessionFlowStepRunOptions,
): SessionFlowStepRunState {
  const { llmModelId, materialsText, contextTokens, flowId, flowEpoch } = options;
  const owner = runOwnerToken(flowId, flowEpoch);
  const [running, setRunning] = useState(false);
  const [runStepId, setRunStepId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState("");
  const [error, setError] = useState("");
  const [canceled, setCanceled] = useState(false);
  const [stats, setStats] = useState<SessionFlowStepRunStats | null>(null);
  const runIdRef = useRef<string | null>(null);
  /** Owner the visible run belongs to; a change ends the run. */
  const ownerRef = useRef<string>(owner);
  /** Bumped when the owner changes or the surface closes, so an older run cannot settle this scope. */
  const generationRef = useRef(0);
  /** False once the workspace is gone; StrictMode replays the setup back on. */
  const mountedRef = useRef(true);

  /** Stops one run; a failure is reported to the caller instead of thrown. */
  const stopRun = useCallback(async (runId: string): Promise<string | null> => {
    try {
      await window.api.promptSession.cancel(runId);
      return null;
    } catch (cause) {
      return cause instanceof Error ? cause.message : String(cause);
    }
  }, []);

  const cancel = useCallback(async (): Promise<void> => {
    const runId = runIdRef.current;
    if (!runId) return;
    // The stream stays open until its reply lands; report the failure instead
    // of leaving an unhandled rejection, and let the card localize it.
    const failure = await stopRun(runId);
    if (failure) setError(failure);
  }, [stopRun]);

  // A run belongs to the flow it started on. Leaving that flow (history switch,
  // new session, install, attach) or replacing it (a discarded draft rebuilt from
  // its template, a reset) stops the stream and clears what it showed, so a late
  // reply cannot be adopted by the next flow.
  useEffect(() => {
    if (ownerRef.current === owner) return;
    ownerRef.current = owner;
    generationRef.current += 1;
    const openRun = runIdRef.current;
    runIdRef.current = null;
    setRunning(false);
    setDraftText("");
    setError("");
    setCanceled(false);
    setStats(null);
    setRunStepId(null);
    if (!openRun) return;
    void stopRun(openRun).then((failure) => {
      // The run left with its flow, so its cancel failure is diagnostic only.
      if (failure) console.error(`Session flow run cancel failed: ${failure}`);
    });
  }, [owner, stopRun]);

  // Closing the surface (back to chat, another Skill) is leaving the flow too:
  // a reply that still arrives must not be saved by the surface it left.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      const openRun = runIdRef.current;
      runIdRef.current = null;
      if (!openRun) return;
      void stopRun(openRun).then((failure) => {
        if (failure) console.error(`Session flow run cancel failed: ${failure}`);
      });
    };
  }, [stopRun]);

  const reset = useCallback(() => {
    setDraftText("");
    setError("");
    setCanceled(false);
    setStats(null);
    setRunStepId(null);
  }, []);

  const run = useCallback(
    async (
      input: SessionFlowStepRunInput,
      onComplete: (result: SessionFlowStepRunResult) => void | Promise<void>,
    ): Promise<void> => {
      // A surface that already closed must not start a stream nobody can own.
      if (!mountedRef.current) return;
      const generation = generationRef.current;
      const runOwner = ownerRef.current;
      /**
       * The flow this run belongs to is no longer on screen, so neither its
       * streamed text nor its reply may be written anywhere.
       */
      const abandoned = (): boolean =>
        !mountedRef.current ||
        generationRef.current !== generation ||
        ownerRef.current !== runOwner;
      setError("");
      setCanceled(false);
      setStats(null);
      setDraftText("");
      setRunStepId(input.step.id);
      const system = `${buildFlowStepSystem(input)}\n\n${materialsText}`.trim();
      const user = buildFlowStepUserMessage(input);
      const runId = crypto.randomUUID();
      runIdRef.current = runId;
      const startedAt = Date.now();
      setRunning(true);
      let text = "";
      try {
        const counted = await window.api.promptSession.countTokens({
          llmModelId,
          system,
          messages: [{ role: "user", content: user }],
        });
        if (abandoned()) return;
        let promptTokens = 0;
        if (counted.ok === true) promptTokens = counted.data.tokens;
        if (promptTokens + STEP_OUTPUT_TOKENS > contextTokens) {
          setError(SESSION_STAGE_OVER_BUDGET);
          return;
        }
        const reply = await window.api.promptSession.chat(
          {
            llmModelId,
            system,
            messages: [{ role: "user", content: user }],
            maxTokens: STEP_OUTPUT_TOKENS,
            runId,
          },
          {
            onEvent: (event) => {
              if (event.type !== "delta") return;
              text += event.delta;
              if (!abandoned()) setDraftText(text);
            },
          },
        );
        if (abandoned()) return;
        if (reply.ok !== true) {
          setError(reply.error.message);
          return;
        }
        // A canceled run resolves with empty content; keep what already streamed.
        text = reply.data.content || text;
        setDraftText(text);
        const wasCanceled = reply.data.canceled === true;
        const truncated = reply.data.truncated === true;
        const elapsedMs = Date.now() - startedAt;
        setCanceled(wasCanceled);
        setStats({ elapsedMs, truncated, canceled: wasCanceled });
        await onComplete({
          text,
          truncated,
          canceled: wasCanceled,
          run: {
            modelId: llmModelId,
            ...(input.step.kind === "unit"
              ? {
                  durationSeconds: resolveFlowUnitSettings(input.settings, input.step)
                    .durationSeconds,
                }
              : {}),
            ...(truncated ? { truncated: true } : {}),
            ...(promptTokens
              ? { budgetTotal: promptTokens + STEP_OUTPUT_TOKENS }
              : {}),
            contextTokens,
            elapsedMs,
            generatedAt: new Date().toISOString(),
          },
        });
      } catch (cause) {
        if (!abandoned()) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      } finally {
        if (runIdRef.current === runId) runIdRef.current = null;
        if (!abandoned()) setRunning(false);
      }
    },
    [contextTokens, llmModelId, materialsText],
  );

  return { run, cancel, reset, running, runStepId, draftText, error, canceled, stats };
}
