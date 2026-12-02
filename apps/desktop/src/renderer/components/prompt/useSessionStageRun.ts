import { useCallback, useRef, useState } from "react";
import type { PromptScriptRunSnapshot } from "@prompthub/core/prompt-script-flow";
import { SESSION_STAGE_OVER_BUDGET } from "./session-flow-error";
import {
  buildSessionStageSystem,
  buildSessionStageUserMessage,
  type SessionStageRunInput,
} from "./session-stage-run";

/** Reply budget a session stage run plans for; matches the chat reserve. */
const STAGE_OUTPUT_TOKENS = 4096;

export interface SessionStageRunResult {
  text: string;
  truncated: boolean;
  canceled: boolean;
  run: PromptScriptRunSnapshot;
}

export interface SessionStageRunStats {
  elapsedMs: number;
  truncated: boolean;
  canceled: boolean;
}

export interface SessionStageRunOptions {
  llmModelId: string;
  materialsText: string;
  contextTokens: number;
}

export interface SessionStageRunState {
  /**
   * Streams one stage run. `onComplete` runs only for a finished reply: a
   * canceled run still reports its streamed text through it, but the caller
   * must keep that text as a draft instead of saving a version.
   */
  run: (
    input: SessionStageRunInput,
    onComplete: (result: SessionStageRunResult) => void | Promise<void>,
  ) => Promise<void>;
  cancel: () => Promise<void>;
  /** Drops the last run's text, error and stats, e.g. when the stage changes. */
  reset: () => void;
  running: boolean;
  draftText: string;
  error: string;
  canceled: boolean;
  stats: SessionStageRunStats | null;
}

/**
 * Runs one script stage through the session chat stream. The run owns its
 * streamed text and cancellation run id; the workbench owns saving a version,
 * so a canceled or over-budget run never writes over the stored flow.
 */
export function useSessionStageRun(options: SessionStageRunOptions): SessionStageRunState {
  const { llmModelId, materialsText, contextTokens } = options;
  const [running, setRunning] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [error, setError] = useState("");
  const [canceled, setCanceled] = useState(false);
  const [stats, setStats] = useState<SessionStageRunStats | null>(null);
  const runIdRef = useRef<string | null>(null);

  const cancel = useCallback(async (): Promise<void> => {
    const runId = runIdRef.current;
    if (!runId) return;
    try {
      await window.api.promptSession.cancel(runId);
    } catch (cause) {
      // The stream stays open until its reply lands; report the failure instead
      // of leaving an unhandled rejection, and let the card localize it.
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  const reset = useCallback(() => {
    setDraftText("");
    setError("");
    setCanceled(false);
    setStats(null);
  }, []);

  const run = useCallback(
    async (
      input: SessionStageRunInput,
      onComplete: (result: SessionStageRunResult) => void | Promise<void>,
    ): Promise<void> => {
      setError("");
      setCanceled(false);
      setStats(null);
      setDraftText("");
      const system = `${buildSessionStageSystem(input)}\n\n${materialsText}`.trim();
      const user = buildSessionStageUserMessage(input);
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
        let promptTokens = 0;
        if (counted.ok === true) promptTokens = counted.data.tokens;
        if (promptTokens + STAGE_OUTPUT_TOKENS > contextTokens) {
          setError(SESSION_STAGE_OVER_BUDGET);
          return;
        }
        const reply = await window.api.promptSession.chat(
          {
            llmModelId,
            system,
            messages: [{ role: "user", content: user }],
            maxTokens: STAGE_OUTPUT_TOKENS,
            runId,
          },
          {
            onEvent: (event) => {
              if (event.type !== "delta") return;
              text += event.delta;
              setDraftText(text);
            },
          },
        );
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
            ...(input.stage === "unit" ? { durationSeconds: input.durationSeconds } : {}),
            ...(truncated ? { truncated: true } : {}),
            ...(promptTokens ? { budgetTotal: promptTokens + STAGE_OUTPUT_TOKENS } : {}),
            contextTokens,
            elapsedMs,
            generatedAt: new Date().toISOString(),
          },
        });
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        runIdRef.current = null;
        setRunning(false);
      }
    },
    [contextTokens, llmModelId, materialsText],
  );

  return { run, cancel, reset, running, draftText, error, canceled, stats };
}
