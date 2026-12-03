import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type {
  PromptSessionSkillCard,
  PromptSessionSkillPrepareResult,
} from "@prompthub/shared/types";
import { Modal } from "../ui/Modal";

export interface SessionOriginalModalProps {
  isOpen: boolean;
  onClose: () => void;
  prepared: PromptSessionSkillPrepareResult | null;
  card: PromptSessionSkillCard | null;
}

/**
 * Shows the Skill text the session is routed with: the prepared entrypoint when
 * it exists, otherwise the file inventory of the selected Skill.
 */
export function SessionOriginalModal({
  isOpen,
  onClose,
  prepared,
  card,
}: SessionOriginalModalProps): ReactElement {
  const { t } = useTranslation();

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t("session.viewOriginal")}
      size="lg"
    >
      <div
        className="max-h-[70vh] overflow-y-auto"
        data-testid="session-original"
      >
        {prepared ? (
          <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">
            {prepared.content}
          </pre>
        ) : (
          <ul className="space-y-1 text-[11px]">
            {(card?.files ?? []).map((file) => (
              <li key={file.path} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{file.path}</span>
                <span className="shrink-0 text-muted-foreground">
                  {file.tokens}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
