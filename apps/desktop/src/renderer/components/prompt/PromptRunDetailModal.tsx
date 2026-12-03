import { useEffect, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { PromptOrchestrationRunDetail } from "@prompthub/shared/types";
import { Modal } from "../ui/Modal";

interface Props {
  isOpen: boolean;
  runId: string | null;
  onClose: () => void;
}

export function PromptRunDetailModal({
  isOpen,
  runId,
  onClose,
}: Props): ReactElement {
  const { t } = useTranslation();
  const [detail, setDetail] = useState<PromptOrchestrationRunDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen || !runId) return;
    let active = true;
    setLoading(true);
    setError("");
    setDetail(null);
    void window.api.promptOrchestrator.getRunDetail(runId)
      .then((reply) => {
        if (!active) return;
        if (reply.ok === true) setDetail(reply.data);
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
  }, [isOpen, runId]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t("orchestrator.runDetail.title")}
      subtitle={t("orchestrator.runDetail.subtitle")}
      size="lg"
    >
      <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1" data-testid="orchestrator-run-detail">
        {loading && (
          <p className="text-xs text-muted-foreground">{t("common.loading")}</p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {t("orchestrator.runDetail.readFailed", { message: error })}
          </p>
        )}
        {detail && (
          <>
            <section className="grid gap-1 rounded-lg border border-border/70 bg-muted/10 p-3 text-[11px] sm:grid-cols-2">
              <p>
                <span className="text-muted-foreground">{t("orchestrator.runDetail.run")}:</span>{" "}
                {detail.run.id}
              </p>
              <p>
                <span className="text-muted-foreground">{t("orchestrator.runDetail.created")}:</span>{" "}
                {new Date(detail.run.createdAt).toLocaleString()}
              </p>
              <p>
                <span className="text-muted-foreground">{t("orchestrator.runDetail.mode")}:</span>{" "}
                {detail.run.mode}
              </p>
              <p>
                <span className="text-muted-foreground">{t("orchestrator.runDetail.skill")}:</span>{" "}
                {detail.run.skill}
              </p>
              <p>
                <span className="text-muted-foreground">{t("orchestrator.runDetail.model")}:</span>{" "}
                {detail.run.modelId ?? "—"}
              </p>
              <p>
                <span className="text-muted-foreground">{t("orchestrator.runDetail.status")}:</span>{" "}
                {detail.run.status}
              </p>
              <p className="sm:col-span-2">
                <span className="text-muted-foreground">{t("orchestrator.runDetail.prompt")}:</span>{" "}
                {detail.run.promptExcerpt || "—"}
              </p>
            </section>

            <section>
              <h3 className="mb-1 text-xs font-semibold">
                {t("orchestrator.runDetail.feedback", { count: detail.feedback.length })}
              </h3>
              {detail.feedback.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border/60 p-3 text-[11px] text-muted-foreground">
                  {t("orchestrator.runDetail.noFeedback")}
                </p>
              ) : (
                <ul className="space-y-1">
                  {detail.feedback.map((feedback) => (
                    <li
                      key={feedback.id}
                      className="rounded-lg border border-border/70 p-2 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={
                            feedback.rating === "usable"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-destructive"
                          }
                        >
                          {feedback.rating}
                        </span>
                        <span className="text-muted-foreground">
                          {new Date(feedback.createdAt).toLocaleString()}
                        </span>
                        {feedback.reasons.length > 0 && (
                          <span>{feedback.reasons.join(", ")}</span>
                        )}
                      </div>
                      {feedback.note && (
                        <p className="mt-1 text-muted-foreground">{feedback.note}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className="mb-1 text-xs font-semibold">
                {t("orchestrator.runDetail.testRuns", { count: detail.testRuns.length })}
              </h3>
              {detail.testRuns.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border/60 p-3 text-[11px] text-muted-foreground">
                  {t("orchestrator.runDetail.noTestRuns")}
                </p>
              ) : (
                <ul className="space-y-1">
                  {detail.testRuns.map((test) => (
                    <li
                      key={test.id}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 p-2 text-[11px]"
                    >
                      <span>{new Date(test.createdAt).toLocaleString()}</span>
                      <span className="text-muted-foreground">{test.mode}</span>
                      <span>{test.models.join(", ")}</span>
                      <span className="ml-auto">
                        {t("orchestrator.runDetail.testCounts", {
                          success: test.successCount,
                          total: test.resultCount,
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <p className="text-[10px] text-muted-foreground">
              {t("orchestrator.runDetail.boundary")}
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}