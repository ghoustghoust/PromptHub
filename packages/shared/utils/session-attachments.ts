import type {
  PromptSessionAttachment,
  PromptSessionAttachmentRole,
} from "../types/prompt-session";

export const MAX_SESSION_ATTACHMENTS = 9;

const ROLES: readonly PromptSessionAttachmentRole[] = [
  "first",
  "last",
  "reference",
];

const ROLE_TEXT: Record<PromptSessionAttachmentRole, string> = {
  first: "first frame",
  last: "last frame",
  reference: "reference image",
};

function isRole(value: unknown): value is PromptSessionAttachmentRole {
  return typeof value === "string" && ROLES.includes(value as PromptSessionAttachmentRole);
}

function isSafeFileName(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 200 &&
    !value.includes("\0") &&
    !value.includes("/") &&
    !value.includes("\\") &&
    value !== "." &&
    value !== ".."
  );
}

function invalid(message: string, strict: boolean): void {
  if (strict) throw new Error(message);
}

/**
 * Reads attachment records from JSON or IPC. Stored history is read
 * tolerantly; a save boundary passes `strict` so a malformed turn is rejected
 * instead of silently losing its images.
 */
export function parseSessionAttachments(
  input: unknown,
  options: { strict?: boolean } = {},
): PromptSessionAttachment[] {
  const strict = options.strict === true;
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    invalid("Session attachments must be an array", strict);
    return [];
  }
  const attachments: PromptSessionAttachment[] = [];
  for (const entry of input) {
    if (!entry || typeof entry !== "object") {
      invalid("Invalid session attachment", strict);
      continue;
    }
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    const fileName = typeof record.fileName === "string" ? record.fileName.trim() : "";
    if (!id || !isRole(record.role) || !isSafeFileName(fileName)) {
      invalid("Invalid session attachment", strict);
      continue;
    }
    if (attachments.some((attachment) => attachment.id === id)) {
      invalid(`Duplicate session attachment: ${id}`, strict);
      continue;
    }
    const rawLabel = typeof record.label === "string" ? record.label.trim() : "";
    const label = (rawLabel || fileName.replace(/\.[^.]+$/, "")).slice(0, 80);
    const description =
      typeof record.description === "string"
        ? record.description.trim().slice(0, 4000)
        : "";
    attachments.push({
      id,
      role: record.role,
      fileName,
      label,
      ...(description ? { description } : {}),
    });
  }
  if (attachments.length > MAX_SESSION_ATTACHMENTS) {
    invalid(
      `A message can carry at most ${MAX_SESSION_ATTACHMENTS} attachments`,
      strict,
    );
    return attachments.slice(0, MAX_SESSION_ATTACHMENTS);
  }
  return attachments;
}

export function sessionAttachmentRoleLabel(
  role: PromptSessionAttachmentRole,
): string {
  return ROLE_TEXT[role];
}

/**
 * Text-only models receive roles and labels, never pixels. The list stays out
 * of the prompt body so the renderer can display the delivery separately.
 */
export function composeHistoricalAttachmentNote(
  attachments: PromptSessionAttachment[],
): string {
  const described = attachments.filter((attachment) => attachment.description);
  if (described.length === 0) return "";
  return [
    "Earlier reference images in this conversation have text descriptions available. Pixels are still unavailable; use these descriptions as facts and do not invent beyond them.",
    ...described.map(
      (attachment, index) =>
        `${index + 1}. ${sessionAttachmentRoleLabel(attachment.role)} ${attachment.label}: ${attachment.description}`,
    ),
  ].join("\n");
}

export function composeSessionAttachmentNote(
  attachments: PromptSessionAttachment[],
): string {
  if (attachments.length === 0) return "";
  return [
    "Reference images are attached to this turn, but their pixels are not available to this model. Do not describe or infer what they show.",
    "The deliverable is the prompt text plus the attachment list. Refer to an image by its role and label only; do not output internal ids, placeholders, or file names in the prompt.",
    "Do not append the attachment list to the prompt text; the application displays it separately.",
    "",
    "Attachment list:",
    ...attachments.flatMap((attachment, index) => [
      `${index + 1}. ${sessionAttachmentRoleLabel(attachment.role)}: ${attachment.label}`,
      ...(attachment.description
        ? [`   Description: ${attachment.description}`]
        : []),
    ]),
  ].join("\n");
}