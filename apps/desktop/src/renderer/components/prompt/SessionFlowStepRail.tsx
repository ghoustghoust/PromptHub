import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { PromptFlowStep } from "@prompthub/shared/types";
import { flowStepLabel } from "./session-flow-step-label";

/** What the rail badge says about one step of the flow. */
export type FlowStepStatus = "done" | "next" | "stale" | "empty" | "skipped";

const STATUS_DOT: Record<FlowStepStatus, string> = {
  done: "bg-emerald-500",
  next: "bg-primary",
  stale: "bg-amber-500",
  empty: "bg-muted-foreground/40",
  skipped: "bg-muted-foreground/20",
};

interface FlowStepStatusOptions {
  /** Step ids that already store a current version. */
  completed: readonly string[];
  skipped: readonly string[];
  stale: readonly string[];
  /** The step a linear run writes next; null when every step is done. */
  nextStepId: string | null;
  currentStepId: string;
}

/**
 * One status per step, in reading order: a skipped optional step, a step written
 * against an older upstream, a finished step, the step to write next, and
 * everything else. The step the editor shows is only a fallback for "next", so a
 * revisiting user still sees which step the run expects.
 */
export function flowStepStatus(
  step: PromptFlowStep,
  options: FlowStepStatusOptions,
): FlowStepStatus {
  if (options.skipped.includes(step.id)) return "skipped";
  if (options.stale.includes(step.id)) return "stale";
  if (options.completed.includes(step.id)) return "done";
  const nextId = options.nextStepId ?? options.currentStepId;
  return step.id === nextId ? "next" : "empty";
}

interface SessionFlowStepRailProps extends Omit<
  FlowStepStatusOptions,
  "currentStepId"
> {
  steps: readonly PromptFlowStep[];
  currentStepId: string;
  /** A run is active for the current step; moving would abandon it. */
  disabled?: boolean;
  onSelect: (stepId: string) => void;
}

/**
 * The steps of the flow in template order. It only reports each step's status
 * and moves the editor; generating and saving belong to the step card.
 */
export function SessionFlowStepRail({
  steps,
  currentStepId,
  completed,
  skipped,
  stale,
  nextStepId,
  disabled = false,
  onSelect,
}: SessionFlowStepRailProps): ReactElement {
  const { t } = useTranslation();
  return (
    <nav
      className="shrink-0 space-y-1.5 overflow-y-auto border-b border-border/60 bg-muted/5 p-3 lg:w-[220px] lg:border-b-0 lg:border-r"
      data-testid="session-flow-step-rail"
      aria-label={t("session.flow.steps")}
    >
      <p className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        {t("session.flow.steps")}
        <span className="tabular-nums">{steps.length}</span>
      </p>
      <ol className="space-y-1">
        {steps.map((step, index) => {
          const status = flowStepStatus(step, {
            completed,
            skipped,
            stale,
            nextStepId,
            currentStepId,
          });
          const active = step.id === currentStepId;
          const label = flowStepLabel(step, t);
          const statusLabel = t(`session.flow.step.${status}`);
          return (
            <li key={step.id}>
              <button
                type="button"
                data-testid={`session-flow-step-${step.id}`}
                data-status={status}
                data-active={active}
                aria-current={active ? "step" : undefined}
                aria-label={t("session.flow.stepStatus", {
                  step: label,
                  status: statusLabel,
                })}
                title={statusLabel}
                disabled={disabled}
                onClick={() => onSelect(step.id)}
                className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  active
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <span className="w-3 shrink-0 text-[10px] tabular-nums opacity-70">
                  {index + 1}
                </span>
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT[status]}`}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate text-left">
                  {label}
                </span>
                {step.optional && (
                  <span className="shrink-0 text-[10px] opacity-70">
                    {t("session.flow.optional")}
                  </span>
                )}
                {status === "stale" && (
                  <span
                    className="shrink-0 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  >
                    *
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
