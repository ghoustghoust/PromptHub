import type {
  PromptOrchestrationInput,
  PromptSessionAttachment,
} from "@prompthub/shared/types";
import type {
  PromptScriptStage,
  PromptUnitMaterials,
} from "@prompthub/core/prompt-script-flow";
import { buildSessionRunInput } from "./session-view";

export type SessionMessageRole = "user" | "assistant";

export interface SessionMessage {
  id: string;
  role: SessionMessageRole;
  text: string;
  attachments?: PromptSessionAttachment[];
}

export interface SessionTurnOptions {
  stage: PromptScriptStage;
  upstream: string;
  history: SessionMessage[];
  userMessage: string;
  shotCount: number;
  materials: PromptUnitMaterials;
  durationSeconds?: number;
}

/** Keeps the last few turns so a 32K local model still has room for the stage contract. */
export function buildSessionTurnPrompt(
  history: SessionMessage[],
  userMessage: string,
): string {
  const recent = history
    .slice(-6)
    .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.text}`)
    .join("\n\n");
  return [
    recent ? `Conversation so far:\n${recent}` : "",
    `Latest user request: ${userMessage}`,
    "Return only the next version for the current stage. Do not explain the process.",
  ].filter(Boolean).join("\n\n");
}

export function buildSessionTurnInput(options: SessionTurnOptions): PromptOrchestrationInput {
  return buildSessionRunInput({
    stage: options.stage,
    intent: buildSessionTurnPrompt(options.history, options.userMessage),
    stepContext: options.upstream,
    shotCount: options.shotCount,
    materials: options.materials,
    durationSeconds: options.durationSeconds,
  });
}