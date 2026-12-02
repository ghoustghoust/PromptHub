import type { PromptKnowledgeDB } from "@prompthub/db";
import {
  PromptFlowTemplateError,
  parsePromptFlowTemplate,
} from "@prompthub/core";
import type { PromptFlowTemplate } from "@prompthub/shared/types";
import {
  isSessionSkillFileNotFound,
  readSessionSkillFile,
} from "./prompt-session-service";

const FLOW_FILE = "flow.json";

function detailOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Reads the optional `flow.json` a Skill package declares as its production
 * flow template. The template is data only: nothing here writes files or runs
 * Skill scripts.
 *
 * Only an absent file means "the Skill declares no flow" and reads as null,
 * and that case is identified by the typed not-found error from the Skill file
 * reader, never by message text. Everything else is reported instead of being
 * treated as absent: a missing pack, a path escape, a `flow.json` that is a
 * directory or is unreadable, invalid JSON, and a template that fails
 * validation. A template that fails validation is rejected with the pack id and
 * the offending field so the UI can report a broken template.
 */
export function readSessionFlowTemplate(
  knowledge: PromptKnowledgeDB,
  packId: string,
): PromptFlowTemplate | null {
  if (typeof packId !== "string" || !packId.trim()) {
    throw new Error("packId is required");
  }
  const id = packId.trim();
  let content: string;
  try {
    content = readSessionSkillFile(knowledge, id, FLOW_FILE).content;
  } catch (cause) {
    if (isSessionSkillFileNotFound(cause)) return null;
    throw cause;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (cause) {
    throw new Error(
      `Skill flow.json is not valid JSON for pack ${id}: ${detailOf(cause)}`,
      { cause },
    );
  }
  try {
    return parsePromptFlowTemplate(parsed);
  } catch (cause) {
    const error = new PromptFlowTemplateError(
      `Skill flow.json for pack ${id} is invalid: ${detailOf(cause)}`,
    );
    // PromptFlowTemplateError has no cause option, so the parser error is
    // attached directly to keep the field-level detail for callers and logs.
    error.cause = cause;
    throw error;
  }
}
