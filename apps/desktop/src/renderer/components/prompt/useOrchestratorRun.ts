import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import type {
  PromptOrchestrationInput,
  PromptOrchestratorStreamEvent,
  PromptOrchestratorStreamStage,
  PromptOrchestrationResult,
} from "@prompthub/shared/types";

/** Live view of one run; observational and cleared when the run settles. */
export interface OrchestratorStreamingState {
  runId: string;
  stage: PromptOrchestratorStreamStage;
  round: number;
  text: string;
  fields: string[];
  mode: "pending" | "stream" | "buffered";
  stopped?: boolean;
  firstTokenMs?: number;
  completionTokens?: number;
  tokensPerSecond?: number;
  source?: "provider" | "estimate";
}

const MAX_STREAM_PREVIEW = 40_000;

/** Final observational stats kept after the stream closes, for the result chip. */
export type RunStats = Extract<PromptOrchestratorStreamEvent, { type: "stats" }>;

export interface OrchestratorRunOptions {
  canRun: boolean;
  buildInput: () => PromptOrchestrationInput;
  llmModelId: string;
  setIsRunning: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string>>;
  setResult: Dispatch<SetStateAction<PromptOrchestrationResult | null>>;
  setSavedPromptId: Dispatch<SetStateAction<string | null>>;
  setRightPanel: Dispatch<SetStateAction<"prefab" | "result">>;
}

/** Owns the in-flight orchestration request and its live stream state. */
export function useOrchestratorRun(options: OrchestratorRunOptions) {
  const { t } = useTranslation();
  const {
    canRun,
    buildInput,
    llmModelId,
    setIsRunning,
    setError,
    setResult,
    setSavedPromptId,
    setRightPanel,
  } = options;
  const [streaming, setStreaming] = useState<OrchestratorStreamingState | null>(null);
  const [canceling, setCanceling] = useState(false);
  const [lastRunStats, setLastRunStats] = useState<RunStats | null>(null);
  const requestId = useRef(0);

  async function run(): Promise<void> {
    if (!canRun) return;
    const id = ++requestId.current;
    const runId = crypto.randomUUID();
    setIsRunning(true);
    setError("");
    setCanceling(false);
    setLastRunStats(null);
    setStreaming({
      runId,
      stage: "planning",
      round: 0,
      text: "",
      fields: [],
      mode: "pending",
    });
    const applyEvent = (event: PromptOrchestratorStreamEvent): void => {
      if (id !== requestId.current) return;
      setStreaming((current) => {
        if (!current || current.runId !== runId) return current;
        switch (event.type) {
          case "phase":
            return { ...current, stage: event.stage, round: event.round };
          case "delta":
            return {
              ...current,
              text: `${current.text}${event.text}`.slice(-MAX_STREAM_PREVIEW),
            };
          case "structure":
            return { ...current, fields: event.fields };
          case "stats":
            setLastRunStats((previous) => ({ ...previous, ...event }));
            return {
              ...current,
              mode: event.mode,
              ...(event.firstTokenMs !== undefined ? { firstTokenMs: event.firstTokenMs } : {}),
              ...(event.completionTokens !== undefined
                ? { completionTokens: event.completionTokens }
                : {}),
              ...(event.tokensPerSecond !== undefined
                ? { tokensPerSecond: event.tokensPerSecond }
                : {}),
              source: event.source,
            };
          default:
            return current;
        }
      });
    };
    requestId.current = id;
    try {
      const reply = await window.api.promptOrchestrator.run(
        {
          input: buildInput(),
          llmModelId,
          runId,
        },
        { onEvent: applyEvent },
      );
      if (id !== requestId.current) return;
      if (reply.ok === true) {
        setResult(reply.data);
        setSavedPromptId(null);
        setRightPanel("result");
      } else {
        setError(
          reply.error.code === "CANCELLED"
            ? t("orchestrator.streaming.canceled")
            : reply.error.message,
        );
      }
    } catch (cause) {
      if (id === requestId.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (id === requestId.current) {
        setIsRunning(false);
        setStreaming((current) => (current?.stopped ? current : null));
        setCanceling(false);
      }
    }
  }

  async function cancelRun(): Promise<void> {
    const runId = streaming?.runId;
    if (!runId || canceling) return;
    setCanceling(true);
    try {
      await window.api.promptOrchestrator.cancel(runId);
      setStreaming((current) => (current ? { ...current, stopped: true } : current));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setCanceling(false);
    }
  }

  return { streaming, canceling, lastRunStats, run, cancelRun };
}

