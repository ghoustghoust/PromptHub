import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { LoaderCircleIcon, SparklesIcon, XIcon } from "lucide-react";
import type {
  PromptSessionAttachment,
  PromptSessionAttachmentRole,
} from "@prompthub/shared/types";
import { resolveLocalImageSrc } from "../../utils/media-url";

const ROLES: PromptSessionAttachmentRole[] = ["first", "last", "reference"];

function roleLabel(
  t: ReturnType<typeof useTranslation>["t"],
  role: PromptSessionAttachmentRole,
): string {
  return t(`session.attachment.roles.${role}`);
}

export function SessionDraftAttachments({
  attachments,
  disabled,
  describingId,
  onRoleChange,
  onRemove,
  onDescribe,
}: {
  attachments: PromptSessionAttachment[];
  disabled: boolean;
  describingId: string | null;
  onRoleChange: (id: string, role: PromptSessionAttachmentRole) => void;
  onRemove: (id: string) => void;
  onDescribe: (id: string) => void;
}): ReactElement | null {
  const { t } = useTranslation();
  if (attachments.length === 0) return null;
  return (
    <div
      className="mb-2 flex max-w-full gap-2 overflow-x-auto pb-1"
      data-testid="session-draft-attachments"
    >
      {attachments.map((attachment) => (
        <div
          key={attachment.id}
          className="flex w-52 shrink-0 items-center gap-2 rounded-lg border border-border/70 bg-card p-1.5"
          data-testid="session-draft-attachment"
        >
          <img
            src={resolveLocalImageSrc(attachment.fileName)}
            alt={attachment.label}
            className="h-11 w-11 shrink-0 rounded-md object-cover"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[11px] font-medium" title={attachment.label}>
              {attachment.label}
            </p>
            <select
              value={attachment.role}
              onChange={(event) =>
                onRoleChange(
                  attachment.id,
                  event.target.value as PromptSessionAttachmentRole,
                )
              }
              disabled={disabled}
              aria-label={`${t("session.attachment.role")}: ${attachment.label}`}
              className="mt-0.5 w-full rounded border border-border/60 bg-background px-1 py-0.5 text-[10px] text-foreground"
            >
              {ROLES.map((role) => (
                <option key={role} value={role}>
                  {roleLabel(t, role)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onDescribe(attachment.id)}
              disabled={disabled || describingId !== null}
              title={t("session.attachment.describe")}
              className="mt-1 inline-flex items-center gap-1 text-[10px] text-primary disabled:opacity-50"
              data-testid="session-attachment-describe"
            >
              {describingId === attachment.id ? (
                <LoaderCircleIcon className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <SparklesIcon className="h-3 w-3" aria-hidden="true" />
              )}
              {describingId === attachment.id
                ? t("session.attachment.describing")
                : attachment.description
                  ? t("session.attachment.describeAgain")
                  : t("session.attachment.describe")}
            </button>
            {attachment.description && (
              <p
                className="mt-1 line-clamp-2 text-[10px] leading-snug text-muted-foreground"
                title={attachment.description}
                data-testid="session-attachment-description"
              >
                {attachment.description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onRemove(attachment.id)}
            disabled={disabled}
            aria-label={`${t("session.attachment.remove")}: ${attachment.label}`}
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <XIcon className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function SessionMessageAttachments({
  attachments,
  variant,
}: {
  attachments: PromptSessionAttachment[];
  variant: "user" | "assistant";
}): ReactElement | null {
  const { t } = useTranslation();
  if (attachments.length === 0) return null;
  const onPrimary = variant === "user";
  return (
    <div
      className={`mt-2 rounded-lg border p-2 ${
        onPrimary
          ? "border-primary-foreground/25 bg-primary-foreground/10"
          : "border-border/50 bg-background/60"
      }`}
      data-testid="session-message-attachments"
    >
      <p
        className={`text-[10px] font-medium ${
          onPrimary ? "text-primary-foreground/90" : "text-foreground"
        }`}
      >
        {t("session.attachment.requiredTitle")}
      </p>
      <ul className="mt-1 space-y-1">
        {attachments.map((attachment) => (
          <li key={attachment.id} className="flex items-start gap-2">
            <img
              src={resolveLocalImageSrc(attachment.fileName)}
              alt={attachment.label}
              className="h-7 w-7 shrink-0 rounded object-cover"
            />
            <div className="min-w-0">
              <p
                className={`truncate text-[10px] ${
                  onPrimary ? "text-primary-foreground/90" : "text-muted-foreground"
                }`}
              >
                {roleLabel(t, attachment.role)} · {attachment.label}
              </p>
              {attachment.description && (
                <p
                  className={`mt-0.5 line-clamp-3 text-[10px] leading-snug ${
                    onPrimary ? "text-primary-foreground/80" : "text-muted-foreground"
                  }`}
                >
                  {attachment.description}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
      {!onPrimary && (
        <p className="mt-1 text-[10px] text-muted-foreground">
          {t("session.attachment.requiredHint")}
        </p>
      )}
    </div>
  );
}