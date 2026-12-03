import { useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, CopyIcon } from "lucide-react";
import type { PromptCompilationReport } from "@prompthub/shared/utils/prompt-compilation-report";
import {
  allowedResourceKeys,
  compilationReportMarkdown,
} from "@prompthub/shared/utils/prompt-compilation-report";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";

interface Props {
  isOpen: boolean;
  report: PromptCompilationReport | null;
  onClose: () => void;
}

function Row({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className="flex gap-2 text-[11px]">
      <span className="w-32 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 break-words">{value || "—"}</span>
    </div>
  );
}

export function PromptCompilationReportModal({
  isOpen,
  report,
  onClose,
}: Props): ReactElement {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  async function copyReport(): Promise<void> {
    if (!report) return;
    await navigator.clipboard.writeText(compilationReportMarkdown(report));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t("orchestrator.compilationReport.title")}
      subtitle={t("orchestrator.compilationReport.subtitle")}
      size="lg"
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-muted-foreground">
            {t("orchestrator.compilationReport.boundary")}
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void copyReport()}
            disabled={!report}
            data-testid="orchestrator-compilation-report-copy"
          >
            {copied ? (
              <CheckIcon className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <CopyIcon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {copied
              ? t("orchestrator.compilationReport.copied")
              : t("orchestrator.compilationReport.copy")}
          </Button>
        </div>
      }
    >
      {!report ? (
        <p className="text-xs text-muted-foreground">
          {t("orchestrator.compilationReport.empty")}
        </p>
      ) : (
        <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1" data-testid="orchestrator-compilation-report">
          <section className="grid gap-1 rounded-lg border border-border/70 bg-muted/10 p-3 sm:grid-cols-2">
            <Row label={t("orchestrator.compilationReport.run")} value={report.runId ?? ""} />
            <Row label={t("orchestrator.compilationReport.mode")} value={report.mode} />
            <Row label={t("orchestrator.compilationReport.skill")} value={report.skill} />
            <Row
              label={t("orchestrator.compilationReport.model")}
              value={report.modelId ?? ""}
            />
            <Row
              label={t("orchestrator.compilationReport.created")}
              value={report.createdAt ? new Date(report.createdAt).toLocaleString() : ""}
            />
            <Row
              label={t("orchestrator.compilationReport.format")}
              value={report.outputFormat ?? ""}
            />
          </section>

          {report.excerpted && (
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              {t("orchestrator.compilationReport.excerpted")}
            </p>
          )}

          <section>
            <h3 className="mb-1 text-xs font-semibold">
              {t("orchestrator.compilationReport.finalPrompt")}
            </h3>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-border/70 bg-background p-3 text-xs">
              {report.finalPrompt || t("orchestrator.compilationReport.noPrompt")}
            </pre>
          </section>

          {report.taskContract && (
            <section>
              <h3 className="mb-1 text-xs font-semibold">
                {t("orchestrator.compilationReport.contract")}
              </h3>
              <div className="grid gap-1 rounded-lg border border-border/70 p-3 sm:grid-cols-2">
                <Row
                  label={t("orchestrator.compilationReport.task")}
                  value={report.taskContract.taskKind}
                />
                <Row
                  label={t("orchestrator.compilationReport.writing")}
                  value={report.taskContract.writing}
                />
                <Row
                  label={t("orchestrator.compilationReport.allowed")}
                  value={allowedResourceKeys(report.taskContract).join(", ")}
                />
                <Row
                  label={t("orchestrator.compilationReport.rejected")}
                  value={String(report.taskContract.rejectedResources.length)}
                />
                <Row
                  label={t("orchestrator.compilationReport.signature")}
                  value={report.taskContract.signature}
                />
              </div>
            </section>
          )}

          {report.assembly && (
            <section>
              <h3 className="mb-1 text-xs font-semibold">
                {t("orchestrator.compilationReport.assembly")}
              </h3>
              <div className="grid gap-1 rounded-lg border border-border/70 p-3 sm:grid-cols-2">
                <Row
                  label={t("orchestrator.compilationReport.strategy")}
                  value={report.assembly.strategy}
                />
                <Row
                  label={t("orchestrator.compilationReport.verified")}
                  value={report.assembly.verifiedFacts.join(", ")}
                />
                <Row
                  label={t("orchestrator.compilationReport.missing")}
                  value={report.assembly.missingFacts.join(", ")}
                />
              </div>
            </section>
          )}

          {report.evidence && (
            <section>
              <h3 className="mb-1 text-xs font-semibold">
                {t("orchestrator.compilationReport.evidence")}
              </h3>
              <div className="grid gap-1 rounded-lg border border-border/70 p-3 sm:grid-cols-2">
                <Row
                  label={t("orchestrator.compilationReport.rounds")}
                  value={String(report.evidence.observations.retrievalRounds)}
                />
                <Row
                  label={t("orchestrator.compilationReport.candidates")}
                  value={String(report.evidence.observations.candidatesShown)}
                />
                <Row
                  label={t("orchestrator.compilationReport.knowledge")}
                  value={String(report.evidence.observations.knowledgeModules)}
                />
                <Row
                  label={t("orchestrator.compilationReport.cards")}
                  value={String(report.evidence.observations.referenceCards)}
                />
              </div>
            </section>
          )}

          {report.load && (
            <section>
              <h3 className="mb-1 text-xs font-semibold">
                {t("orchestrator.compilationReport.load")}
              </h3>
              <p className="rounded-lg border border-border/70 p-3 text-[11px] text-muted-foreground">
                {t("orchestrator.compilationReport.loadSummary", {
                  total: report.load.totalTokens,
                  knowledge: report.load.breakdown.knowledge,
                  references: report.load.breakdown.reference,
                })}
              </p>
            </section>
          )}

          {report.warnings.length > 0 && (
            <section>
              <h3 className="mb-1 text-xs font-semibold">
                {t("orchestrator.compilationReport.warnings")}
              </h3>
              <ul className="list-inside list-disc rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-[11px] text-amber-700 dark:text-amber-400">
                {report.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}