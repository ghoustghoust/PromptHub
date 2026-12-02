import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { SessionMode } from "./session-flow-availability";

interface SessionModeTabsProps {
  mode: SessionMode;
  /** Only a Skill template or a stored flow offers the flow workspace. */
  hasFlow: boolean;
  onModeChange: (mode: SessionMode) => void;
}

const TAB_CLASS =
  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors";

/** The header switch between the free chat and the N-step flow workspace. */
export function SessionModeTabs({
  mode,
  hasFlow,
  onModeChange,
}: SessionModeTabsProps): ReactElement {
  const { t } = useTranslation();
  return (
    <div
      className="flex items-center gap-1"
      role="tablist"
      aria-label={t("session.mode.label")}
      data-testid="session-mode-tabs"
    >
      <button
        type="button"
        role="tab"
        data-testid="session-mode-chat"
        aria-selected={mode === "chat"}
        aria-pressed={mode === "chat"}
        onClick={() => onModeChange("chat")}
        className={`${TAB_CLASS} ${
          mode === "chat"
            ? "bg-primary/10 text-primary"
            : "text-muted-foreground hover:bg-muted hover:text-foreground"
        }`}
      >
        {t("session.mode.chat")}
      </button>
      {hasFlow && (
        <button
          type="button"
          role="tab"
          data-testid="session-mode-flow"
          aria-selected={mode === "flow"}
          aria-pressed={mode === "flow"}
          onClick={() => onModeChange("flow")}
          className={`${TAB_CLASS} ${
            mode === "flow"
              ? "bg-primary/10 text-primary"
              : "text-muted-foreground hover:bg-muted hover:text-foreground"
          }`}
        >
          {t("session.mode.flow")}
        </button>
      )}
    </div>
  );
}
