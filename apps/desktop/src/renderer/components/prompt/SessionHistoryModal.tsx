import { useEffect, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckIcon,
  DownloadIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { Modal } from "../ui/Modal";
import type { usePromptSession } from "./usePromptSession";

type SessionState = ReturnType<typeof usePromptSession>;

export interface SessionHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  session: SessionState;
  onOpenSession: (id: string) => void;
  onNewSession: () => void;
  /** Confirms and removes one session together with its flow. */
  onDeleteSession: (id: string, title: string) => void;
}

/**
 * The session history list: search, rename, export, delete and open. The
 * modal owns only list-local UI state; every session mutation stays in the
 * session hook and the workbench's flow-aware handlers.
 */
export function SessionHistoryModal({
  isOpen,
  onClose,
  session,
  onOpenSession,
  onNewSession,
  onDeleteSession,
}: SessionHistoryModalProps): ReactElement {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  // Each opening starts from an unfiltered list with no row in rename mode.
  useEffect(() => {
    if (!isOpen) {
      setQuery("");
      setRenamingId(null);
      setRenameValue("");
    }
  }, [isOpen]);

  const matches = session.history.filter((entry) => {
    const text = query.trim().toLowerCase();
    if (!text) return true;
    const skillName =
      session.skills.find((skill) => skill.id === entry.skillPackId)?.name ??
      entry.skillPackId;
    return (
      entry.title.toLowerCase().includes(text) ||
      skillName.toLowerCase().includes(text)
    );
  });

  async function commitRename(id: string): Promise<void> {
    if (!renameValue.trim()) return;
    if (await session.renameSession(id, renameValue)) {
      setRenamingId(null);
      setRenameValue("");
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t("session.historyTitle")}
      size="lg"
      headerActions={
        <Button
          size="sm"
          onClick={() => {
            // Close the history list first so the discard question is not
            // stacked on top of another dialog.
            onClose();
            onNewSession();
          }}
          data-testid="session-new"
        >
          <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {t("session.newSession")}
        </Button>
      }
    >
      <div className="space-y-2" data-testid="session-history">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("session.searchSessions")}
          aria-label={t("session.searchSessions")}
          variant="outlined"
        />
        {session.historyLoading && (
          <p className="text-[11px] text-muted-foreground">
            {t("common.loading")}
          </p>
        )}
        {session.historyError && (
          <p className="text-[11px] text-destructive">{session.historyError}</p>
        )}
        {session.historyNotice && (
          <p className="text-[11px] text-muted-foreground">
            {session.historyNotice}
          </p>
        )}
        {session.history.length === 0 && !session.historyLoading ? (
          <p className="text-[11px] text-muted-foreground">
            {t("session.historyEmpty")}
          </p>
        ) : matches.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            {t("session.noHistoryMatch")}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {matches.map((entry) => {
              const skillName =
                session.skills.find((skill) => skill.id === entry.skillPackId)
                  ?.name ?? entry.skillPackId;
              const active = entry.id === session.activeSessionId;
              const renaming = renamingId === entry.id;
              return (
                <li
                  key={entry.id}
                  className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 ${
                    active
                      ? "border-primary/50 bg-primary/5"
                      : "border-border/70"
                  }`}
                >
                  {renaming ? (
                    <div className="flex min-w-0 flex-1 items-center gap-1">
                      <Input
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter")
                            void commitRename(entry.id);
                          if (event.key === "Escape") setRenamingId(null);
                        }}
                        aria-label={t("session.renameSession")}
                        className="min-w-0 flex-1 text-xs"
                        autoFocus
                        data-testid="session-rename-input"
                      />
                      <button
                        type="button"
                        className="rounded p-1 text-primary hover:bg-primary/10"
                        aria-label={t("common.save")}
                        onClick={() => void commitRename(entry.id)}
                      >
                        <CheckIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="rounded p-1 text-muted-foreground hover:bg-muted"
                        aria-label={t("common.cancel")}
                        onClick={() => setRenamingId(null)}
                      >
                        <XIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        onOpenSession(entry.id);
                        onClose();
                      }}
                    >
                      <p className="truncate text-xs font-medium">
                        {entry.title}
                      </p>
                      <p className="truncate text-[10px] text-muted-foreground">
                        {skillName} ·{" "}
                        {t("session.messageCount", {
                          count: entry.messageCount,
                        })}{" "}
                        · {new Date(entry.updatedAt).toLocaleString()}
                      </p>
                    </button>
                  )}
                  {!renaming && (
                    <>
                      <button
                        type="button"
                        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        aria-label={t("session.renameSession")}
                        onClick={() => {
                          setRenamingId(entry.id);
                          setRenameValue(entry.title);
                        }}
                        data-testid={`session-rename-${entry.id}`}
                      >
                        <PencilIcon
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      </button>
                      <button
                        type="button"
                        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        aria-label={t("session.exportSession")}
                        onClick={() => void session.exportSession(entry.id)}
                        data-testid={`session-export-${entry.id}`}
                      >
                        <DownloadIcon
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      </button>
                      <button
                        type="button"
                        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        aria-label={t("session.deleteSessionTitle")}
                        onClick={() => onDeleteSession(entry.id, entry.title)}
                        data-testid={`session-delete-${entry.id}`}
                      >
                        <Trash2Icon
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
