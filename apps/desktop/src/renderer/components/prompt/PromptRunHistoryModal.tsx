import { useEffect, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { PromptOrchestrationRunRecord } from "@prompthub/shared/types";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onOpenReport?: (record: PromptOrchestrationRunRecord) => void;
  onOpenDetail?: (id: string) => void;
}

function timeText(value: number): string {
  return new Date(value).toLocaleString();
}

function durationText(value: number | undefined): string {
  if (value === undefined) return "";
  return value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${value}ms`;
}

/**
 * Stored run summaries only. This view never claims that a run caused a
 * downstream image or video result; that attribution belongs to a later task.
 */
export function PromptRunHistoryModal({ isOpen, onClose, onOpenReport, onOpenDetail }: Props): ReactElement {
  const { t } = useTranslation();
  const [runs, setRuns] = useState<PromptOrchestrationRunRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoading(true);
    setError("");
    void window.api.promptOrchestrator.listRuns(50)
      .then((reply) => {
        if (!active) return;
        if (reply.ok === true) setRuns(reply.data);
        else setError(reply.error.message);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t("orchestrator.runHistory.title")}
      subtitle={t("orchestrator.runHistory.subtitle")}
      size="lg"
    >
      <div className="space-y-2" data-testid="orchestrator-run-history">
        {loading && (
          <p className="text-xs text-muted-foreground">
            {t("common.loading")}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {t("orchestrator.runHistory.readFailed", { message: error })}
          </p>
        )}
        {!loading && !error && runs.length === 0 && (
          <p className="rounded-lg border border-dashed border-border/60 p-5 text-center text-xs text-muted-foreground">
            {t("orchestrator.runHistory.empty")}
          </p>
        )}
        {runs.length > 0 && (
          <ul className="max-h-[65vh] space-y-2 overflow-y-auto pr-1" data-testid="orchestrator-run-history-list">
            {runs.map((run) => (
              <li key={run.id}>
                <details className="rounded-lg border border-border/70 bg-card px-3 py-2">
                  <summary className="cursor-pointer list-none">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                      <span className="rounded bg-muted px-1.5 py-0.5 font-medium">
                        {t(`orchestrator.modes.${run.mode}`, { defaultValue: run.mode })}
                      </span>
                      <span className="font-medium">{run.skill || "—"}</span>
                      {run.outputFormat && <span>{run.outputFormat}</span>}
                      <span
                        className={
                          run.status === "complete"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-amber-700 dark:text-amber-400"
                        }
                      >
                        {run.status}
                      </span>
                      <span className="ml-auto text-muted-foreground">
                        {timeText(run.createdAt)}
                        {run.durationMs !== undefined ? ` · ${durationText(run.durationMs)}` : ""}
                      </span>
                    </span>
                    <span className="mt-1 block truncate text-xs">
                      {run.promptExcerpt || t("orchestrator.runHistory.noPrompt")}
                    </span>
                  </summary>
                  <dl className="mt-2 grid gap-1 border-t border-border/50 pt-2 text-[11px] text-muted-foreground sm:grid-cols-2">
                    <div>
                      <dt className="inline font-medium text-foreground">
                        {t("orchestrator.runHistory.model")}:
                      </dt>{" "}
                      <dd className="inline">{run.modelId || "—"}</dd>
                    </div>
                    <div>
                      <dt className="inline font-medium text-foreground">
                        {t("orchestrator.runHistory.result")}:
                      </dt>{" "}
                      <dd className="inline">{run.resultExcerpt.length} chars</dd>
                    </div>
                  </dl>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {run.resultExcerpt || t("orchestrator.runHistory.noResult")}
                  </p>
                  <dl className="mt-2 space-y-1 border-t border-border/50 pt-2 text-[10px] text-muted-foreground">
                    {run.taskContract && (
                      <div>
                        <dt className="inline font-medium">{t("orchestrator.runHistory.contract")}:</dt>{" "}
                        <dd className="inline">
                          {run.taskContract.taskKind} · {run.taskContract.writing} ·{" "}
                          {Object.keys(run.taskContract.resources).length} resources
                          {run.taskContract.rejectedResources.length > 0
                            ? ` · ${run.taskContract.rejectedResources.length} rejected`
                            : ""}
                          {" · "}#{run.taskContract.signature.slice(0, 8)}
                        </dd>
                      </div>
                    )}
                    {run.evidence && (
                      <div>
                        <dt className="inline font-medium">{t("orchestrator.runHistory.evidence")}:</dt>{" "}
                        <dd className="inline">
                          rounds {run.evidence.observations.retrievalRounds} · candidates{" "}
                          {run.evidence.observations.candidatesShown} · knowledge{" "}
                          {run.evidence.observations.knowledgeModules} · cards{" "}
                          {run.evidence.observations.referenceCards} · model claims{" "}
                          {run.evidence.modelClaims}
                        </dd>
                      </div>
                    )}
                    {run.assembly && (
                      <div>
                        <dt className="inline font-medium">{t("orchestrator.runHistory.assembly")}:</dt>{" "}
                        <dd className="inline">
                          {run.assembly.strategy} · verified {run.assembly.verifiedFacts.length} ·
                          missing {run.assembly.missingFacts.length}
                        </dd>
                      </div>
                    )}
                    {run.load && (
                      <div>
                        <dt className="inline font-medium">{t("orchestrator.runHistory.load")}:</dt>{" "}
                        <dd className="inline">
                          {run.load.totalTokens} tokens · knowledge {run.load.breakdown.knowledge} ·
                          reference {run.load.breakdown.reference}
                        </dd>
                      </div>
                    )}
                    {run.warnings.length > 0 && (
                      <div>
                        <dt className="inline font-medium">{t("orchestrator.runHistory.warnings")}:</dt>{" "}
                        <dd className="inline">{run.warnings.join(" · ")}</dd>
                      </div>
                    )}
                  </dl>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="text-[10px] text-muted-foreground">
                      {t("orchestrator.runHistory.boundary")}
                    </p>
                    <div className="flex items-center gap-1">
                      {onOpenDetail && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => onOpenDetail(run.id)}
                          data-testid="orchestrator-run-history-detail"
                        >
                          {t("orchestrator.runDetail.open")}
                        </Button>
                      )}
                      {onOpenReport && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => onOpenReport(run)}
                          data-testid="orchestrator-run-history-report"
                        >
                          {t("orchestrator.compilationReport.title")}
                        </Button>
                      )}
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}