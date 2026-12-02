import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import {
  SCRIPT_STAGE_ORDER,
  type PromptScriptFlow,
  type PromptScriptStage,
} from "@prompthub/core/prompt-script-flow";
import { scriptStageStatus, type ScriptStageStatus } from "./script-flow-view";

const STATUS_DOT: Record<ScriptStageStatus, string> = {
  done: "bg-emerald-500",
  next: "bg-primary",
  stale: "bg-amber-500",
  empty: "bg-muted-foreground/40",
};

interface SessionFlowStripProps {
  /** Stored flow, or null before the first version exists. */
  flow: PromptScriptFlow | null;
  stage: PromptScriptStage;
  onStageChange: (stage: PromptScriptStage) => void;
}

/**
 * The four-step switch above the stage card. It only reports each stage's
 * status and moves the editor; saving and generation belong to the card.
 */
export function SessionFlowStrip({
  flow,
  stage,
  onStageChange,
}: SessionFlowStripProps): ReactElement {
  const { t } = useTranslation();
  return (
    <div
      className="flex min-w-0 shrink-0 gap-1 overflow-x-auto border-b border-border/60 px-3 py-1.5"
      data-testid="session-flow-strip"
      role="tablist"
      aria-label={t("session.flow.title")}
    >
      {SCRIPT_STAGE_ORDER.map((item) => {
        // A flow with no stored version still points at the outline as next.
        const status: ScriptStageStatus = flow
          ? scriptStageStatus(flow, item)
          : item === "outline"
            ? "next"
            : "empty";
        const active = stage === item;
        const stageLabel = t(`session.flow.stage.${item}`);
        const statusLabel = t(`session.flow.status.${status}`);
        const stepLabel = t("session.flow.stageStatus", {
          stage: stageLabel,
          status: statusLabel,
        });
        return (
          <button
            key={item}
            type="button"
            role="tab"
            data-testid={`session-flow-stage-${item}`}
            data-status={status}
            data-active={active}
            aria-selected={active}
            aria-label={stepLabel}
            title={statusLabel}
            onClick={() => onStageChange(item)}
            className={`flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors ${
              active
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[status]}`} aria-hidden="true" />
            <span>{stageLabel}</span>
            {status === "stale" && (
              <span className="text-amber-600 dark:text-amber-400" aria-hidden="true">
                *
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
