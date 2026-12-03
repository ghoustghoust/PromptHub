import { useMemo, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  HistoryIcon,
  RotateCcwIcon,
  SaveIcon,
  SkipForwardIcon,
  SparklesIcon,
  SquareIcon,
  Undo2Icon,
} from "lucide-react";
import type {
  PromptFlowStep,
  PromptFlowVersion,
  PromptScriptRunSnapshot,
  PromptUnitDialogue,
  PromptUnitMaterialKind,
  PromptUnitMaterialMode,
  PromptUnitMaterials,
} from "@prompthub/shared/types";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { SessionUnitMaterials, unitKindKey } from "./SessionUnitMaterials";
import { sessionFlowErrorKey } from "./session-flow-error";
import { flowStepLabel } from "./session-flow-step-label";
import type { FlowStepBlocker } from "./session-flow-step-run";

/** The unit-only settings the card edits; absent for a text step. */
export interface SessionFlowUnitControls {
  durationSeconds: number;
  shotCount: number;
  materials: PromptUnitMaterials;
  dialogue: PromptUnitDialogue;
  aspectRatio: string;
  resolution: string;
  disabled: boolean;
  onDurationChange: (seconds: number) => void;
  onShotCountChange: (count: number) => void;
  onMaterialMode: (mode: PromptUnitMaterialMode) => void;
  onDialogueChange: (dialogue: PromptUnitDialogue) => void;
  onAspectRatioChange: (value: string) => void;
  onResolutionChange: (value: string) => void;
  onFillSlot: (kind: PromptUnitMaterialKind, index?: number) => void;
  onDescribeSlot: (kind: PromptUnitMaterialKind, index?: number) => void;
  describingSlot: string | null;
  onClearSlot: (kind: PromptUnitMaterialKind, index?: number) => void;
}

export interface SessionFlowStepCardProps {
  step: PromptFlowStep;
  versions: PromptFlowVersion[];
  draft: string;
  /** Text the completed dependencies produced, shown as this run's context. */
  upstream?: string;
  /** Resolution-ordered blockers; the first is the displayed next action. */
  blockers: FlowStepBlocker[];
  /** Dependency titles still without a version, named by the blocker copy. */
  missingDependencies?: string[];
  running: boolean;
  saving?: boolean;
  /** The user left this step out; it must be restored before it can run. */
  skipped?: boolean;
  error?: string;
  loadFailed?: boolean;
  truncated?: boolean;
  /** Every step is done; the workspace offers the way back to the chat. */
  complete?: boolean;
  unit?: SessionFlowUnitControls;
  onDraftChange: (text: string) => void;
  onGenerate: () => void;
  onCancel?: () => void;
  onSave: () => void;
  onLoadVersion: (text: string) => void;
  onSkip?: () => void;
  onUnskip?: () => void;
  onReset?: () => void;
  onFinish?: () => void;
}

/** Missing slot names as the user sees them: first frame, last frame, reference N. */
function missingSlotLabels(
  materials: PromptUnitMaterials,
  t: TFunction,
): string[] {
  return materials.slots
    .filter((slot) => !slot.fileName)
    .map((slot) =>
      t(`session.flow.unit.slot.${unitKindKey(slot.kind)}`, {
        index: slot.index ?? 1,
      }),
    );
}

function blockerText(
  blocker: FlowStepBlocker,
  missing: string[],
  dependencies: string[],
  t: TFunction,
): string {
  if (blocker === "materials" && missing.length > 0) {
    return t("session.flow.blocker.materialsMissing", {
      slots: missing.join(", "),
    });
  }
  if (blocker === "dependency" && dependencies.length > 0) {
    return t("session.flow.blocker.dependencyMissing", {
      steps: dependencies.join(", "),
    });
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
 * One flow step editor: the draft, its generate/rewrite action, saving, the
 * version drawer, the optional skip, the blockers that keep a run from starting,
 * and the unit settings a unit step is planned with. The next action is the first
 * blocker, and a dependency is named by its step title instead of a code.
 */
export function SessionFlowStepCard({
  step,
  versions,
  draft,
  upstream = "",
  blockers,
  missingDependencies = [],
  running,
  saving = false,
  skipped = false,
  error = "",
  loadFailed = false,
  truncated = false,
  complete = false,
  unit,
  onDraftChange,
  onGenerate,
  onCancel,
  onSave,
  onLoadVersion,
  onSkip,
  onUnskip,
  onReset,
  onFinish,
}: SessionFlowStepCardProps): ReactElement {
  const { t } = useTranslation();
  const [historyOpen, setHistoryOpen] = useState(false);
  const label = flowStepLabel(step, t);

  const missing = useMemo(
    () => (unit ? missingSlotLabels(unit.materials, t) : []),
    [unit, t],
  );
  const nextAction =
    blockers.length > 0
      ? blockerText(blockers[0], missing, missingDependencies, t)
      : "";
  const canAct = !running && !loadFailed && !skipped && blockers.length === 0;
  // A save records the trimmed draft, so identical trimmed text would append a
  // duplicate version. Keep the generated output visible but not re-savable.
  const latestText = versions[0]?.text ?? "";
  const draftAlreadySaved =
    draft.trim() !== "" && draft.trim() === latestText.trim();

  const primary = (() => {
    const stop = running;
    const disabled = stop ? !onCancel : !canAct;
    const handler = stop ? onCancel : onGenerate;
    const title = !stop && !canAct && nextAction ? nextAction : undefined;
    const label = stop
      ? t("session.flow.stop")
      : versions.length > 0
        ? t("session.flow.rewrite")
        : t("session.flow.generate");
    return (
      <Button
        size="sm"
        onClick={handler}
        disabled={disabled}
        title={title}
        data-testid="session-flow-step-run"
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
      className="min-w-0 px-3 py-2"
      data-testid="session-flow-step-card"
      aria-label={label}
    >
      {loadFailed && (
        <div
          className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive"
          data-testid="session-flow-step-read-failed"
        >
          <span>{t("session.flow.readFailed")}</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={onReset}
            disabled={!onReset}
            data-testid="session-flow-step-reset"
          >
            <RotateCcwIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {t("session.flow.reset")}
          </Button>
        </div>
      )}

      <div className="mb-1 flex flex-wrap items-center gap-2">
        <p className="text-xs font-semibold">{label}</p>
        {step.optional && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
            {t("session.flow.optional")}
          </span>
        )}
        {skipped && (
          <span
            className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-700 dark:text-amber-400"
            data-testid="session-flow-step-skipped"
          >
            {t("session.flow.step.skipped")}
          </span>
        )}
      </div>

      {upstream.trim() && (
        <p
          className="mb-1 line-clamp-2 text-[11px] text-muted-foreground"
          title={upstream}
        >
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
        data-testid="session-flow-step-draft"
        className="w-full resize-y rounded-md border border-border bg-background px-2.5 py-1.5 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
      />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {primary}
        <Button
          size="sm"
          variant="secondary"
          onClick={onSave}
          disabled={
            saving ||
            running ||
            loadFailed ||
            skipped ||
            !draft.trim() ||
            draftAlreadySaved
          }
          data-testid="session-flow-step-save"
        >
          <SaveIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {saving ? t("session.flow.saving") : t("session.flow.save")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setHistoryOpen(true)}
          data-testid="session-flow-step-history"
        >
          <HistoryIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {t("session.flow.history")}
          <span className="tabular-nums opacity-70">{versions.length}</span>
        </Button>
        {step.optional && !skipped && onSkip && (
          <Button
            size="sm"
            variant="ghost"
            onClick={onSkip}
            disabled={running || loadFailed}
            data-testid="session-flow-step-skip"
          >
            <SkipForwardIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {t("session.flow.skip")}
          </Button>
        )}
        {skipped && onUnskip && (
          <Button
            size="sm"
            variant="secondary"
            onClick={onUnskip}
            disabled={running || loadFailed}
            data-testid="session-flow-step-unskip"
          >
            <Undo2Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {t("session.flow.unskip")}
          </Button>
        )}
        {truncated && (
          <span
            className="text-[10px] text-amber-700 dark:text-amber-400"
            data-testid="session-flow-step-truncated"
          >
            {t("session.flow.truncated")}
          </span>
        )}
      </div>

      {unit && (
        <>
          <label className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
            <span>{t("session.flow.unit.shotCount")}</span>
            <input
              type="number"
              min={1}
              max={60}
              step={1}
              value={unit.shotCount}
              disabled={unit.disabled}
              aria-label={t("session.flow.unit.shotCount")}
              onChange={(event) => {
                const next = Number.parseInt(event.target.value, 10);
                if (Number.isFinite(next)) unit.onShotCountChange(next);
              }}
              data-testid="session-unit-shot-count"
              className="h-7 w-16 rounded-md border border-border bg-background px-2 text-xs"
            />
          </label>
          <SessionUnitMaterials
            durationSeconds={unit.durationSeconds}
            materials={unit.materials}
            dialogue={unit.dialogue}
            aspectRatio={unit.aspectRatio}
            resolution={unit.resolution}
            disabled={unit.disabled}
            onDurationChange={unit.onDurationChange}
            onMaterialMode={unit.onMaterialMode}
            onDialogueChange={unit.onDialogueChange}
            onAspectRatioChange={unit.onAspectRatioChange}
            onResolutionChange={unit.onResolutionChange}
            onFillSlot={unit.onFillSlot}
            onDescribeSlot={unit.onDescribeSlot}
            describingSlot={unit.describingSlot}
            onClearSlot={unit.onClearSlot}
          />
        </>
      )}

      {blockers.length > 0 && (
        <div
          className="mt-2 space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-400"
          data-testid="session-flow-step-blockers"
        >
          <p className="font-medium">
            <span>{t("session.flow.nextAction")}: </span>
            <span>{nextAction}</span>
          </p>
          {blockers.length > 1 && (
            <ul className="list-disc pl-4">
              {blockers.slice(1).map((blocker) => (
                <li key={blocker}>
                  {blockerText(blocker, missing, missingDependencies, t)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && (
        <p
          className="mt-2 text-[11px] text-destructive"
          data-testid="session-flow-step-error"
        >
          {t(sessionFlowErrorKey(error))}
        </p>
      )}

      {complete && onFinish && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
          <span>{t("session.flow.finishHint")}</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={onFinish}
            data-testid="session-flow-finish"
          >
            {t("session.flow.finish")}
          </Button>
        </div>
      )}

      <Modal
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title={t("session.flow.history")}
        size="md"
      >
        <div className="space-y-2" data-testid="session-flow-step-history-list">
          {versions.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              {t("session.flow.emptyHistory")}
            </p>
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
                    data-testid={`session-flow-step-version-${version.version}`}
                  >
                    <span className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {t("session.flow.versionTitle", {
                          version: version.version,
                        })}
                      </span>
                      <span>
                        {new Date(version.createdAt).toLocaleString()}
                      </span>
                      {version.run && <span>{runSummary(version.run, t)}</span>}
                    </span>
                    <span className="mt-1 line-clamp-2 block text-xs">
                      {version.text}
                    </span>
                    {version.materials?.slots.some((slot) => slot.fileName) && (
                      <span
                        className="mt-1 line-clamp-2 block text-[10px] text-muted-foreground"
                        data-testid="session-flow-step-version-attachments"
                      >
                        {version.materials.slots
                          .filter((slot) => slot.fileName)
                          .map((slot) =>
                            [
                              t(
                                `session.flow.unit.slot.${unitKindKey(slot.kind)}`,
                                { index: slot.index ?? 1 },
                              ),
                              slot.label ?? slot.fileName,
                              slot.description,
                            ]
                              .filter(Boolean)
                              .join(": "),
                          )
                          .join(" · ")}
                      </span>
                    )}
                    {version.dialogue && (
                      <span className="mt-0.5 block text-[10px] text-muted-foreground">
                        {t("session.flow.unit.dialogueLabel")}:{" "}
                        {t(
                          `session.flow.unit.dialogue.options.${version.dialogue}`,
                        )}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setHistoryOpen(false)}
            >
              {t("common.close")}
            </Button>
          </div>
        </div>
      </Modal>
    </section>
  );
}
