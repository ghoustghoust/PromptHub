import type { PromptKnowledgeDB } from "@prompthub/db";
import {
  PromptFlowTemplateError,
  parsePromptFlowTemplate,
} from "@prompthub/core";
import type { PromptFlowTemplate } from "@prompthub/shared/types";
import { readSessionSkillFile } from "./prompt-session-service";

const FLOW_FILE = "flow.json";

/**
 * `readSessionSkillFile` reports an absent file with this prefix. Only that
 * case means "the Skill declares no flow"; a missing pack, a path escape, or an
 * unreadable file stays an error so the caller can report a broken Skill.
 */
const FILE_NOT_FOUND = "Skill file was not found";

function isMissingFlowFile(cause: unknown): boolean {
  return cause instanceof Error && cause.message.startsWith(FILE_NOT_FOUND);
}

function detailOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Reads the optional `flow.json` a Skill package declares as its production
 * flow template. The template is data only: nothing here writes files or runs
 * Skill scripts. A template that fails validation is rejected with the pack id
 * and the offending field so the UI can report a broken template.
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
    if (isMissingFlowFile(cause)) return null;
    throw cause;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (cause) {
    throw new Error(
      `Skill flow.json is not valid JSON for pack ${id}: ${detailOf(cause)}`,
    );
  }
  try {
    return parsePromptFlowTemplate(parsed);
  } catch (cause) {
    throw new PromptFlowTemplateError(
      `Skill flow.json for pack ${id} is invalid: ${detailOf(cause)}`,
    );
  }
}