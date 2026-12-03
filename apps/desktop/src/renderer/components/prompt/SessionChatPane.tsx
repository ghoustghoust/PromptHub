import { useRef, type ReactElement, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, PaperclipIcon, PlayIcon, SaveIcon } from "lucide-react";
import type {
  PromptSessionAttachment,
  PromptSessionAttachmentRole,
} from "@prompthub/shared/types";
import { AgentConversationMarkdown } from "../agent/AgentConversationMarkdown";
import { Button } from "../ui/Button";
import { Textarea } from "../ui/Textarea";
import {
  SessionDraftAttachments,
  SessionMessageAttachments,
} from "./SessionAttachmentViews";
import type { usePromptSession } from "./usePromptSession";

type SessionState = ReturnType<typeof usePromptSession>;

export interface SessionChatPaneProps {
  session: SessionState;
  composer: string;
  canSend: boolean;
  /** Reasons the send action is disabled, shown as its tooltip. */
  blockers: string[];
  localBlocked: boolean;
  messagesEndRef: RefObject<HTMLDivElement | null>;
  draftAttachments: PromptSessionAttachment[];
  describingAttachmentId: string | null;
  onComposerChange: (text: string) => void;
  onDescribeAttachment: (id: string) => void;
  onAddAttachments: (files: File[]) => void | Promise<void>;
  onRemoveAttachment: (id: string) => void;
  onAttachmentRoleChange: (
    id: string,
    role: PromptSessionAttachmentRole,
  ) => void;
  onSend: () => void;
}

/**
 * The free-conversation half of Session: the message list, the plan banner and
 * the composer. It only renders the session state; sends and saves stay in the
 * session hook.
 */
export function SessionChatPane({
  session,
  composer,
  canSend,
  blockers,
  localBlocked,
  messagesEndRef,
  draftAttachments,
  describingAttachmentId,
  onComposerChange,
  onDescribeAttachment,
  onAddAttachments,
  onRemoveAttachment,
  onAttachmentRoleChange,
  onSend,
}: SessionChatPaneProps): ReactElement {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <div
        className="min-h-0 flex-1 overflow-y-auto p-4"
        data-testid="session-messages"
      >
        {session.plan && (
          <div
            className="mx-auto mb-3 max-w-3xl rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-[11px] text-primary"
            data-testid="session-skill-plan"
          >
            {session.plan}
          </div>
        )}
        {session.messages.length === 0 ? (
          <div className="mx-auto max-w-2xl rounded-lg border border-dashed border-border/60 p-6 text-center">
            <p className="text-sm font-medium">{t("session.emptyChat")}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {t("session.emptyChatHint")}
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-3">
            {session.messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
                data-testid={`session-message-${message.role}`}
              >
                <div
                  className={`max-w-[85%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                    message.role === "user"
                      ? "whitespace-pre-wrap bg-primary text-primary-foreground"
                      : "border border-border/60 bg-muted/20"
                  }`}
                >
                  {message.role === "user" ? (
                    <span data-testid="session-message-text">
                      {message.text}
                    </span>
                  ) : (
                    <div data-testid="session-message-text" className="min-w-0">
                      <AgentConversationMarkdown content={message.text} />
                    </div>
                  )}
                  {message.attachments?.length ? (
                    <SessionMessageAttachments
                      attachments={message.attachments}
                      variant={message.role}
                    />
                  ) : null}
                  {message.role === "assistant" &&
                    session.truncatedMessageIds[message.id] && (
                      <div
                        className="mt-2 flex flex-wrap items-center gap-2"
                        data-testid="session-truncated"
                      >
                        <span className="text-[10px] text-amber-700 dark:text-amber-400">
                          {t("session.truncated")}
                        </span>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 px-2 py-1 text-[10px] text-amber-700 transition-colors hover:bg-amber-500/10 disabled:opacity-60 dark:text-amber-400"
                          onClick={() =>
                            void session.sendMessage(t("session.continuePrompt"))
                          }
                          disabled={
                            session.running ||
                            session.overBudget ||
                            localBlocked
                          }
                          data-testid="session-continue"
                        >
                          <PlayIcon className="h-3 w-3" aria-hidden="true" />
                          {t("session.continue")}
                        </button>
                      </div>
                    )}
                  {message.role === "assistant" && message.text.trim() && (
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 text-[10px] text-muted-foreground transition-colors hover:bg-muted disabled:opacity-60"
                        onClick={() =>
                          void session.saveMessageAsPrompt(message)
                        }
                        disabled={
                          session.savingMessageId === message.id ||
                          Boolean(session.savedPromptIds[message.id])
                        }
                        data-testid="session-save-message"
                      >
                        {session.savedPromptIds[message.id] ? (
                          <CheckIcon
                            className="h-3 w-3 text-emerald-600 dark:text-emerald-400"
                            aria-hidden="true"
                          />
                        ) : (
                          <SaveIcon className="h-3 w-3" aria-hidden="true" />
                        )}
                        {session.savedPromptIds[message.id]
                          ? t("session.saved")
                          : session.savingMessageId === message.id
                            ? t("session.saving")
                            : t("session.saveToPrompt")}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {(session.running || session.routing) && (
              <p
                className="text-[11px] text-muted-foreground"
                data-testid="session-thinking"
              >
                {session.routing
                  ? t("session.routing")
                  : t("session.thinking")}
              </p>
            )}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      <div className="border-t border-border p-3">
        {session.error && (
          <p
            className="mb-2 text-xs text-destructive"
            data-testid="session-error"
          >
            {session.error}
          </p>
        )}
        <div className="mx-auto w-full max-w-3xl">
          <SessionDraftAttachments
            attachments={draftAttachments}
            disabled={session.running}
            describingId={describingAttachmentId}
            onRoleChange={onAttachmentRoleChange}
            onRemove={onRemoveAttachment}
            onDescribe={onDescribeAttachment}
          />
          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                if (files.length > 0) void onAddAttachments(files);
                event.currentTarget.value = "";
              }}
              data-testid="session-attachment-input"
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => fileInputRef.current?.click()}
              disabled={session.running}
              title={t("session.attachment.add")}
              data-testid="session-attach"
            >
              <PaperclipIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">{t("session.attachment.add")}</span>
            </Button>
            <div className="min-w-0 flex-1">
              <Textarea
                value={composer}
                onChange={(event) => onComposerChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    onSend();
                  }
                }}
                onPaste={(event) => {
                  const files = Array.from(event.clipboardData.files).filter((file) =>
                    file.type.startsWith("image/"),
                  );
                  if (files.length > 0) {
                    event.preventDefault();
                    void onAddAttachments(files);
                  }
                }}
                placeholder={t("session.composerPlaceholder")}
                rows={2}
                disabled={session.running}
                data-testid="session-composer"
              />
            </div>
            <Button
              size="sm"
              onClick={onSend}
              disabled={!canSend}
              title={blockers.join(" · ") || undefined}
              data-testid="session-send"
            >
              <PlayIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t("session.send")}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
