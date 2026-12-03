import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { FileTextIcon, GaugeIcon, RouteIcon, ZapIcon } from "lucide-react";
import type { useLocalLlamaEngine } from "../settings/useLocalLlamaEngine";
import type { usePromptSession } from "./usePromptSession";

type SessionState = ReturnType<typeof usePromptSession>;
type EngineState = ReturnType<typeof useLocalLlamaEngine>;

export interface SessionInsightsPaneProps {
  session: SessionState;
  engine: EngineState;
}

/**
 * The right rail of Session: context budget, the Skill route and the stream
 * statistics. Every value is derived from the session or engine snapshot; the
 * pane owns no state of its own.
 */
export function SessionInsightsPane({
  session,
  engine,
}: SessionInsightsPaneProps): ReactElement {
  const { t } = useTranslation();
  const budgetUsed = Math.max(
    0,
    session.budget.total - session.budget.outputReserve,
  );
  const budgetPct = Math.min(
    100,
    Math.round((session.budget.total / session.budget.contextTokens) * 100),
  );
  const budgetFree = Math.max(
    0,
    session.budget.contextTokens - session.budget.total,
  );
  const streamFirst =
    session.firstTokenMs !== null
      ? `${(session.firstTokenMs / 1000).toFixed(2)}s`
      : "—";
  const streamSpeed = session.streamStats?.tokensPerSecond
    ? session.streamStats.tokensPerSecond.toFixed(1)
    : "—";
  const streamOutput = session.streamStats?.completionTokens ?? "—";
  const budgetBarClass = session.overBudget
    ? "[&::-webkit-progress-value]:bg-destructive [&::-moz-progress-bar]:bg-destructive"
    : budgetPct > 85
      ? "[&::-webkit-progress-value]:bg-amber-500 [&::-moz-progress-bar]:bg-amber-500"
      : "[&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary";

  return (
    <aside className="shrink-0 space-y-3 overflow-y-auto border-t border-border bg-muted/5 p-3 lg:w-[340px] lg:border-l lg:border-t-0">
      <section
        className="rounded-xl border border-border/70 bg-card p-3 shadow-sm"
        data-testid="session-budget"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium">
            <GaugeIcon
              className="h-3.5 w-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            {t("session.budgetTitle")}
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
              session.overBudget
                ? "bg-destructive/10 text-destructive"
                : "bg-primary/10 text-primary"
            }`}
          >
            {session.overBudget
              ? t("session.budgetOverBadge")
              : `${budgetPct}%`}
          </span>
        </div>
        <div className="mt-3 flex items-baseline gap-1">
          <span className="text-xl font-semibold tabular-nums">
            {budgetUsed}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {t("session.budgetOf", {
              context: session.budget.contextTokens,
            })}
          </span>
        </div>
        <progress
          aria-label={t("session.budgetTitle")}
          aria-valuenow={budgetPct}
          max={100}
          value={budgetPct}
          className={`mt-2 block h-2 w-full overflow-hidden rounded-full bg-muted [&::-webkit-progress-bar]:bg-muted ${budgetBarClass}`}
        />
        <dl className="mt-3 grid grid-cols-3 gap-1.5 text-[11px]">
          <div className="rounded-lg bg-muted/30 px-2 py-1.5">
            <dt className="text-[10px] text-muted-foreground">
              {t("session.budgetPrompt")}
            </dt>
            <dd className="font-medium tabular-nums">{budgetUsed}</dd>
          </div>
          <div className="rounded-lg bg-muted/30 px-2 py-1.5">
            <dt className="text-[10px] text-muted-foreground">
              {t("session.budgetReserve")}
            </dt>
            <dd className="font-medium tabular-nums">
              {session.budget.outputReserve}
            </dd>
          </div>
          <div className="rounded-lg bg-muted/30 px-2 py-1.5">
            <dt className="text-[10px] text-muted-foreground">
              {t("session.budgetFree")}
            </dt>
            <dd
              className={`font-medium tabular-nums ${session.overBudget ? "text-destructive" : ""}`}
            >
              {budgetFree}
            </dd>
          </div>
        </dl>
        <p className="mt-1.5 text-[10px] text-muted-foreground">
          {t("session.budgetComposition", {
            skill: session.budget.skillTokens,
            materials: session.budget.materialTokens,
            chat: session.budget.messageTokens,
          })}
        </p>
        {session.budget.hostKvActive && (
          <p
            className="mt-2 text-[11px] text-amber-700 dark:text-amber-400"
            data-testid="session-host-kv"
          >
            {t("session.hostKv", {
              prompt: budgetUsed,
              pool: session.budget.fastPoolTokens ?? 0,
            })}
          </p>
        )}
        {engine.status?.kvPoolDegraded && (
          <p
            className="mt-2 text-[11px] text-amber-700 dark:text-amber-400"
            data-testid="session-kv-degraded"
          >
            {t("session.kvPoolDegraded", {
              pool: engine.status.kvPoolTokens ?? 0,
              requested: engine.status.kvPoolRequestedTokens ?? 0,
            })}
          </p>
        )}
        {session.overBudget && (
          <p className="mt-2 text-[11px] text-destructive">
            {t("session.budgetOver")}
          </p>
        )}
      </section>

      <section
        className="rounded-xl border border-border/70 bg-card p-3 shadow-sm"
        data-testid="session-skill-route"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium">
            <RouteIcon
              className="h-3.5 w-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            {t("session.routeTitle")}
          </div>
          {session.prepared && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                session.routeSource === "model"
                  ? "bg-primary/10 text-primary"
                  : "bg-amber-500/10 text-amber-700 dark:text-amber-400"
              }`}
            >
              {session.routeSource === "model"
                ? t("session.routeSourceModel")
                : t("session.routeSourceFallback")}
            </span>
          )}
        </div>
        {session.prepared ? (
          <>
            <div className="mt-2 flex items-center gap-2 rounded-lg bg-muted/30 px-2 py-1.5">
              <FileTextIcon
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 truncate text-[11px]">
                {session.skillFile?.path ?? ""}
              </span>
              <span className="shrink-0 text-[10px] text-muted-foreground">
                {session.budget.skillTokens}
              </span>
            </div>
            {session.routeSource === "fallback" && (
              <p className="mt-1.5 text-[11px] text-amber-700 dark:text-amber-400">
                {session.skillWarnings.join(" · ")}
              </p>
            )}
          </>
        ) : (
          <p className="mt-2 text-[11px] text-muted-foreground">
            {t("session.routeEmpty")}
          </p>
        )}
      </section>

      <section
        className="rounded-xl border border-border/70 bg-card p-3 shadow-sm"
        data-testid="session-stream-stats"
      >
        <div className="flex items-center gap-1.5 text-xs font-medium">
          <ZapIcon
            className="h-3.5 w-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          {t("session.streamTitle")}
        </div>
        <dl className="mt-2 grid grid-cols-3 gap-1.5 text-[11px]">
          <div>
            <dt className="text-[10px] text-muted-foreground">
              {t("session.streamFirstToken")}
            </dt>
            <dd className="font-medium tabular-nums">{streamFirst}</dd>
          </div>
          <div>
            <dt className="text-[10px] text-muted-foreground">
              {t("session.tokensPerSecond")}
            </dt>
            <dd className="font-medium tabular-nums">{streamSpeed}</dd>
          </div>
          <div>
            <dt className="text-[10px] text-muted-foreground">
              {t("session.outputTokens")}
            </dt>
            <dd className="font-medium tabular-nums">{streamOutput}</dd>
          </div>
        </dl>
        {session.running && (
          <p className="mt-2 text-[11px] text-muted-foreground">
            {t("session.generating")}
          </p>
        )}
      </section>
    </aside>
  );
}
