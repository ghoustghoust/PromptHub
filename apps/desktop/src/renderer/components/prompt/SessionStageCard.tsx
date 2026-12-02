import { useMemo, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  HistoryIcon,
  RotateCcwIcon,
  SaveIcon,
  SparklesIcon,
  SquareIcon,
} from "lucide-react";
import type {
  PromptScriptRunSnapshot,
  PromptScriptStage,
  PromptScriptVersion,
  PromptUnitMaterialKind,
  PromptUnitMaterialMode,
  PromptUnitMaterials,
} from "@prompthub/core/prompt-script-flow";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { SessionUnitMaterials, unitKindKey } from "./SessionUnitMaterials";
import { sessionFlowErrorKey } from "./session-flow-error";
import type { SessionStageBlocker } from "./session-stage-run";

interface SessionStageCardProps {
  stage: PromptScriptStage;
  draft: string;
  upstream: string;
  versions: PromptScriptVersion[];
  /** Resolution-ordered blockers; the first is the displayed next action. */
  blockers: SessionStageBlocker[];
  durationSeconds: number;
  materials: PromptUnitMaterials;
  running: boolean;
  saving?: boolean;
  error?: string;
  loadFailed?: boolean;
  stats?: { truncated: boolean } | null;
  onDraftChange: (text: string) => void;
  onGenerate: () => void;
  onCancel?: () => void;
  onSave: () => void;
  onLoadVersion: (text: string) => void;
  onDurationChange: (seconds: number) => void;
  onMaterialMode: (mode: PromptUnitMaterialMode) => void;
  onFillSlot: (kind: PromptUnitMaterialKind, index?: number) => void;
  onClearSlot: (kind: PromptUnitMaterialKind, index?: number) => void;
  onReset?: () => void;
}

/** Missing slot names as the user sees them: first frame, last frame, reference N. */
function missingSlotLabels(materials: PromptUnitMaterials, t: TFunction): string[] {
  return materials.slots
    .filter((slot) => !slot.fileName)
    .map((slot) => t(`session.flow.unit.slot.${unitKindKey(slot.kind)}`, { index: slot.index ?? 1 }));
}

function blockerText(
  blocker: SessionStageBlocker,
  missing: string[],
  t: TFunction,
): string {
  if (blocker === "materials" && missing.length > 0) {
    return t("session.flow.blocker.materialsMissing", { slots: missing.join(", ") });
  }
  return t(`session.flow.blocker.${blocker}`);
}

function runSummary(run: PromptScriptRunSnapshot, t: TFunction): string {
  const duration = run.durationSeconds;
  if (run.truncated) {
    return duration === undefined
      ? t("session.flow.runMetaTruncatedModel", { model: run.modelId })
      : t("session.flow.runMetaTruncated", { model: run.modelId, duration });
  }
  return duration === undefined
    ? run.modelId
    : t("session.flow.runMeta", { model: run.modelId, duration });
}

/**
 * One stage editor: the draft, its generate/stop action, saving, the version
 * drawer and the blockers that keep a run from starting. The next action is the
 * first blocker, and a unit names each missing material slot instead of a code.
 */
export function SessionStageCard({
  stage,
  draft,
  upstream,
  versions,
  blockers,
  durationSeconds,
  materials,
  running,
  saving = false,
  error = "",
  loadFailed = false,
  stats = null,
  onDraftChange,
  onGenerate,
  onCancel,
  onSave,
  onLoadVersion,
  onDurationChange,
  onMaterialMode,
  onFillSlot,
  onClearSlot,
  onReset,
}: SessionStageCardProps): ReactElement {
  const { t } = useTranslation();
  const [historyOpen, setHistoryOpen] = useState(false);

  const missing = useMemo(() => missingSlotLabels(materials, t), [materials, t]);
  const nextAction = blockers.length > 0 ? blockerText(blockers[0], missing, t) : "";
  const canAct = !running && !loadFailed && blockers.length === 0;
  const isUnit = stage === "unit";
  // A save records the trimmed draft, so identical trimmed text would append a
  // duplicate version. Keep the generated output visible but not re-savable.
  const latestText = versions[0]?.text ?? "";
  const draftAlreadySaved = draft.trim() !== "" && draft.trim() === latestText.trim();

  const primary = (() => {
    const stop = running;
    const disabled = stop ? !onCancel : !canAct;
    const handler = stop ? onCancel : onGenerate;
    const title =
      !stop && !canAct && nextAction
        ? isUnit
          ? t("session.flow.unit.runBlocked", { reason: nextAction })
          : nextAction
        : undefined;
    const label = stop
      ? t("session.flow.stop")
      : isUnit
        ? t("session.flow.unit.run")
        : versions.length > 0
          ? t("session.flow.rewrite")
          : t("session.flow.generate");
    return (
      <Button
        size="sm"
        onClick={handler}
        disabled={disabled}
        title={title}
        data-testid={isUnit ? "session-unit-run" : "session-stage-generate"}
      >
        {stop ? (
          <SquareIcon className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <SparklesIcon className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        {label}
      </Button>
    );
  })();

  return (
    <section
      className="max-h-[45vh] min-w-0 shrink-0 overflow-y-auto border-b border-border/60 bg-muted/10 px-3 py-2"
      data-testid="session-stage-card"
      aria-label={t(`session.flow.stage.${stage}`)}
    >
      {loadFailed && (
        <div
          className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive"
          data-testid="session-stage-read-failed"
        >
          <span>{t("session.flow.readFailed")}</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={onReset}
            disabled={!onReset}
            data-testid="session-stage-reset"
          >
            <RotateCcwIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {t("session.flow.reset")}
          </Button>
        </div>
      )}

      {upstream.trim() && (
        <p className="mb-1 line-clamp-2 text-[11px] text-muted-foreground" title={upstream}>
          <span className="font-medium">{t("session.upstream")}: </span>
          {upstream}
        </p>
      )}

      <textarea
        value={draft}
        onChange={(event) => onDraftChange(event.target.value)}
        placeholder={t("session.flow.draftPlaceholder")}
        aria-label={t("session.flow.draftLabel")}
        disabled={loadFailed}
        readOnly={running}
        rows={4}
        data-testid="session-stage-draft"
        className="w-full resize-y rounded-md border border-border bg-background px-2.5 py-1.5 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
      />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {primary}
        <Button
          size="sm"
          variant="secondary"
          onClick={onSave}
          disabled={saving || running || loadFailed || !draft.trim() || draftAlreadySaved}
          data-testid="session-stage-save"
        >
          <SaveIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {saving ? t("session.flow.saving") : t("session.flow.save")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setHistoryOpen(true)}
          data-testid="session-stage-history"
        >
          <HistoryIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {t("session.flow.history")}
          <span className="tabular-nums opacity-70">{versions.length}</span>
        </Button>
        {stats?.truncated && (
          <span className="text-[10px] text-amber-700 dark:text-amber-400" data-testid="session-stage-truncated">
            {t("session.flow.truncated")}
          </span>
        )}
      </div>

      {isUnit && (
        <SessionUnitMaterials
          durationSeconds={durationSeconds}
          materials={materials}
          disabled={running || loadFailed}
          onDurationChange={onDurationChange}
          onMaterialMode={onMaterialMode}
          onFillSlot={onFillSlot}
          onClearSlot={onClearSlot}
        />
      )}

      {blockers.length > 0 && (
        <div
          className="mt-2 space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-400"
          data-testid="session-stage-blockers"
        >
          <p className="font-medium">
            <span>{t("session.flow.nextAction")}: </span>
            <span>{nextAction}</span>
          </p>
          {blockers.length > 1 && (
            <ul className="list-disc pl-4">
              {blockers.slice(1).map((blocker) => (
                <li key={blocker}>{blockerText(blocker, missing, t)}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && (
        <p className="mt-2 text-[11px] text-destructive" data-testid="session-stage-error">
          {t(sessionFlowErrorKey(error))}
        </p>
      )}

      <Modal
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title={t("session.flow.history")}
        size="md"
      >
        <div className="space-y-2" data-testid="session-stage-history-list">
          {versions.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">{t("session.flow.emptyHistory")}</p>
          ) : (
            <ul className="space-y-1.5">
              {versions.map((version) => (
                <li key={version.version}>
                  <button
                    type="button"
                    onClick={() => {
                      onLoadVersion(version.text);
                      setHistoryOpen(false);
                    }}
                    className="w-full rounded-lg border border-border/70 px-2.5 py-1.5 text-left transition-colors hover:bg-muted"
                    data-testid={`session-stage-version-${version.version}`}
                  >
                    <span className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {t("session.flow.versionTitle", { version: version.version })}
                      </span>
                      <span>{new Date(version.createdAt).toLocaleString()}</span>
                      {version.run && <span>{runSummary(version.run, t)}</span>}
                    </span>
                    <span className="mt-1 line-clamp-2 block text-xs">{version.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex justify-end">
            <Button size="sm" variant="ghost" onClick={() => setHistoryOpen(false)}>
              {t("common.close")}
            </Button>
          </div>
        </div>
      </Modal>
    </section>
  );
}
