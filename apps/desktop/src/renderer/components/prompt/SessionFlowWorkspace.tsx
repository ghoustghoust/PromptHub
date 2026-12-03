import { useEffect, useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { PlayIcon, RotateCcwIcon } from "lucide-react";
import {
  currentPromptFlowVersion,
  flowNeedsOwnerBinding,
  nextPromptFlowStep,
  stalePromptFlowSteps,
} from "@prompthub/core/prompt-flow";
import type {
  PromptFlow,
  PromptFlowStep,
  PromptFlowStepSettings,
  PromptFlowTemplate,
  PromptFlowVersion,
  PromptScriptRunSnapshot,
  PromptUnitDialogue,
  PromptUnitMaterialKind,
  PromptUnitMaterialMode,
} from "@prompthub/shared/types";
import { SessionFlowStepCard } from "./SessionFlowStepCard";
import { SessionFlowStepRail } from "./SessionFlowStepRail";
import { Button } from "../ui/Button";
import {
  SESSION_UNIT_DESCRIBE_FAILED,
  SESSION_UNIT_DIALOGUE_REQUIRED,
  SESSION_UNIT_IMAGE_FAILED,
} from "./session-flow-error";
import {
  buildFlowStepUserMessage,
  buildFlowUpstream,
  missingFlowDependencies,
  planFlowStepCompletion,
  resolveFlowStepBlockers,
  resolveFlowUnitSettings,
  unitDialogueSatisfied,
  withUnitAspectRatio,
  withUnitDialogue,
  withUnitDuration,
  withUnitResolution,
  withUnitMaterialSlot,
  withUnitMode,
  withUnitShotCount,
  type FlowStepBlocker,
  type SessionFlowStepRunInput,
} from "./session-flow-step-run";
import { useSessionFlowStepRun } from "./useSessionFlowStepRun";

/**
 * Why a step waits while the flow on screen belongs to a Skill the user left:
 * a run would send the selected Skill's instructions to another Skill's steps.
 */
const OWNER_MISMATCH_BLOCKER: FlowStepBlocker = "skillOwnerMismatch";

export interface SessionFlowWorkspaceProps {
  flow: PromptFlow | null;
  /** Stored owner the flow belongs to: a saved session id, or null for the draft. */
  flowId: string | null;
  /** Which flow instance of that owner is on screen; a new one ends a run. */
  flowEpoch: number;
  template: PromptFlowTemplate | null;
  step: PromptFlowStep | null;
  stepId: string;
  draft: string;
  /** The current step's stored versions, newest first. */
  versions: PromptFlowVersion[];
  /** Stored settings of the current step. */
  settings: PromptFlowStepSettings;
  /** A read of this owner's flow is still open; no flow exists yet. */
  loading: boolean;
  loadFailed: boolean;
  saving: boolean;
  llmModelId: string;
  skillContent: string;
  skillSelected: boolean;
  /**
   * The flow on screen belongs to a Skill the user has left. Its steps may only
   * run on the Skill that wrote them, so generation waits for that Skill.
   */
  flowOwnerMismatch?: boolean;
  /** Binds the flow to the Skill currently selected in the session. */
  onBindOwner?: () => void;
  /** No Skill is selected, so there is nothing to bind the flow to yet. */
  bindOwnerDisabled?: boolean;
  /** The session's own error, e.g. a failed Skill prepare; named under the flow. */
  sessionError?: string;
  materialsText: string;
  contextTokens: number;
  /** Prepares the selected Skill's text on demand, before a run without it. */
  prepareSkill: (userMessage: string) => Promise<{ content: string } | null>;
  /** Describes one stored image through the vision route; throws on failure. */
  describeImage: (fileName: string) => Promise<string>;
  onSelectStep: (stepId: string) => void;
  onDraftChange: (text: string) => void;
  /** Replaces one step's draft, e.g. the streamed text of a canceled run. */
  onStepDraft: (stepId: string, text: string) => void;
  onLoadVersion: (text: string) => void;
  /** Commits a run to the step it started on, which may no longer be selected. */
  onSave: (
    stepId: string,
    text?: string,
    run?: PromptScriptRunSnapshot,
  ) => Promise<void> | void;
  onSkip: (stepId: string) => void;
  onUnskip: (stepId: string) => void;
  onSettingsChange: (patch: PromptFlowStepSettings) => void;
  /** Starts the flow from the template a flow-less session already offers. */
  onStart: () => void;
  onReset: () => void;
  onFinish: () => void;
}

/**
 * The flow half of Session: a rail of every template step and the editor of the
 * one step the user is on. Steps run through the session chat stream, and a run
 * that finishes records a version of its own step; the workspace computes the
 * upstream text from the completed dependencies rather than from chat history.
 */
export function SessionFlowWorkspace({
  flow,
  flowId,
  flowEpoch,
  template,
  step,
  stepId,
  draft,
  versions,
  settings,
  loading,
  loadFailed,
  saving,
  llmModelId,
  skillContent,
  skillSelected,
  flowOwnerMismatch = false,
  onBindOwner,
  bindOwnerDisabled = false,
  sessionError = "",
  materialsText,
  contextTokens,
  prepareSkill,
  describeImage,
  onSelectStep,
  onDraftChange,
  onStepDraft,
  onLoadVersion,
  onSave,
  onSkip,
  onUnskip,
  onSettingsChange,
  onStart,
  onReset,
  onFinish,
}: SessionFlowWorkspaceProps): ReactElement {
  const { t } = useTranslation();
  const stepRun = useSessionFlowStepRun({
    llmModelId,
    materialsText,
    contextTokens,
    flowId,
    flowEpoch,
  });
  const [fillError, setFillError] = useState("");
  const [describeError, setDescribeError] = useState("");
  const [dialogueError, setDialogueError] = useState("");
  const [describingSlot, setDescribingSlot] = useState<string | null>(null);
  const stepIdRef = useRef(stepId);
  useEffect(() => {
    stepIdRef.current = stepId;
  }, [stepId]);

  // A run belongs to the step it started on: opening another step, or leaving
  // the workspace, stops the stream instead of letting its text land elsewhere.
  const resetRun = stepRun.reset;
  const cancelRun = stepRun.cancel;
  useEffect(() => {
    setFillError("");
    setDescribeError("");
    setDialogueError("");
    setDescribingSlot(null);
    resetRun();
    return () => {
      void cancelRun();
    };
  }, [stepId, resetRun, cancelRun]);
  // The hook keeps reporting a run after the user moved on; only the step the
  // run belongs to may show its text, error or truncation mark.
  const runOnThisStep = stepRun.runStepId === stepId;

  const skipped = flow?.skipped ?? [];
  // The owner gate is a property of the flow itself, so no caller can pass a
  // flag that disagrees with the flow on screen. The legacy four-stage flow is
  // not one Skill's method and never needs a binding.
  const ownerMissing = flow !== null && flowNeedsOwnerBinding(flow);
  const completed = flow
    ? flow.template.steps
        .filter(
          (entry) => currentPromptFlowVersion(flow, entry.id) !== undefined,
        )
        .map((entry) => entry.id)
    : [];
  const stale = flow ? stalePromptFlowSteps(flow) : [];
  const complete = flow !== null && nextPromptFlowStep(flow) === null;
  const isSkipped = step !== null && skipped.includes(step.id);
  const unitSettings =
    step?.kind === "unit" ? resolveFlowUnitSettings(settings, step) : null;

  const runInput: SessionFlowStepRunInput | null = step
    ? {
        step,
        skillContent,
        skillSelected,
        upstream: buildFlowUpstream(flow, step),
        draft,
        settings: unitSettings ?? settings,
        llmModelId,
        ...(flow ? { flow } : {}),
        ...(ownerMissing ? { ownerMissing: true } : {}),
      }
    : null;
  // The mismatch comes first: no other fix makes another Skill's flow runnable.
  const blockers = runInput
    ? [
        ...(flowOwnerMismatch ? [OWNER_MISMATCH_BLOCKER] : []),
        ...resolveFlowStepBlockers(runInput),
      ]
    : [];
  const missingDependencies = step ? missingFlowDependencies(flow, step) : [];
  const railSteps = flow?.template.steps ?? template?.steps ?? [];

  async function fillSlot(
    kind: PromptUnitMaterialKind,
    index?: number,
  ): Promise<void> {
    setFillError("");
    try {
      const paths = await window.electron?.selectImage?.();
      const path = paths?.[0];
      if (!path) return;
      const saved = await window.electron?.saveImage?.([path]);
      const fileName = saved?.[0];
      if (!fileName) {
        setFillError(SESSION_UNIT_IMAGE_FAILED);
        return;
      }
      const label = path.split(/[\\/]/).pop() ?? fileName;
      onSettingsChange(
        withUnitMaterialSlot(settings, kind, index, {
          fileName,
          label,
          description: undefined,
        }),
      );
    } catch (cause) {
      setFillError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function describeSlot(
    kind: PromptUnitMaterialKind,
    index?: number,
  ): Promise<void> {
    const describedStepId = stepId;
    const slot = unitSettings?.materials.slots.find(
      (candidate) => candidate.kind === kind && candidate.index === index,
    );
    if (!slot?.fileName || describingSlot) return;
    const key = `${kind}-${index ?? 0}`;
    setDescribingSlot(key);
    setDescribeError("");
    try {
      const description = await describeImage(slot.fileName);
      if (stepIdRef.current !== describedStepId) return;
      onSettingsChange(
        withUnitMaterialSlot(settings, kind, index, { description }),
      );
    } catch {
      setDescribeError(SESSION_UNIT_DESCRIBE_FAILED);
    } finally {
      setDescribingSlot(null);
    }
  }

  function dialogsPass(stepId: string, text: string): boolean {
    const target =
      flow?.template.steps.find((entry) => entry.id === stepId) ??
      template?.steps.find((entry) => entry.id === stepId);
    if (!target || target.kind !== "unit") return true;
    const targetSettings = resolveFlowUnitSettings(
      stepId === step?.id ? settings : (flow?.settings?.[stepId] ?? {}),
      target,
    );
    if (targetSettings.dialogue !== "required") {
      setDialogueError("");
      return true;
    }
    if (unitDialogueSatisfied(text)) {
      setDialogueError("");
      return true;
    }
    setDialogueError(SESSION_UNIT_DIALOGUE_REQUIRED);
    return false;
  }

  async function saveWithDialogue(
    stepId: string,
    text: string,
    run?: PromptScriptRunSnapshot,
  ): Promise<void> {
    if (!dialogsPass(stepId, text)) return;
    await onSave(stepId, text, run);
  }

  async function generate(): Promise<void> {
    // The blocked button is the visible gate; this keeps a stale handler from
    // starting a run after the Skill changed underneath it.
    if (flowOwnerMismatch || ownerMissing || !runInput || stepRun.running) return;
    const runStepId = runInput.step.id;
    let content = runInput.skillContent;
    if (!content.trim()) {
      const prepared = await prepareSkill(buildFlowStepUserMessage(runInput));
      if (!prepared) return;
      content = prepared.content;
    }
    await stepRun.run(
      { ...runInput, skillContent: content },
      async (result) => {
        const completion = planFlowStepCompletion(result);
        // A canceled run keeps its streamed text as a draft; it never writes a
        // version the model did not finish. Both outcomes name the step the run
        // started on, so a switch while it was open cannot reach another step.
        if (completion.action === "keep-draft") {
          onStepDraft(runStepId, completion.draft);
          return;
        }
        if (!dialogsPass(runStepId, completion.text)) {
          onStepDraft(runStepId, completion.text);
          return;
        }
        await onSave(runStepId, completion.text, completion.run);
      },
    );
  }

  const unit =
    step?.kind === "unit" && unitSettings
      ? {
          durationSeconds: unitSettings.durationSeconds,
          shotCount: unitSettings.shotCount,
          materials: unitSettings.materials,
          dialogue: unitSettings.dialogue,
          aspectRatio: unitSettings.aspectRatio,
          resolution: unitSettings.resolution,
          disabled: stepRun.running || loadFailed || isSkipped,
          onDurationChange: (seconds: number) =>
            onSettingsChange(withUnitDuration(settings, seconds)),
          onShotCountChange: (count: number) =>
            onSettingsChange(withUnitShotCount(settings, count)),
          onMaterialMode: (mode: PromptUnitMaterialMode) =>
            onSettingsChange(withUnitMode(settings, mode)),
          onDialogueChange: (dialogue: PromptUnitDialogue) => {
            setDialogueError("");
            onSettingsChange(withUnitDialogue(settings, dialogue));
          },
          onAspectRatioChange: (value: string) =>
            onSettingsChange(withUnitAspectRatio(settings, value)),
          onResolutionChange: (value: string) =>
            onSettingsChange(withUnitResolution(settings, value)),
          onFillSlot: (kind: PromptUnitMaterialKind, index?: number) =>
            void fillSlot(kind, index),
          onDescribeSlot: (kind: PromptUnitMaterialKind, index?: number) =>
            void describeSlot(kind, index),
          describingSlot,
          onClearSlot: (kind: PromptUnitMaterialKind, index?: number) =>
            onSettingsChange(
              withUnitMaterialSlot(settings, kind, index, {
                fileName: undefined,
                label: undefined,
                description: undefined,
              }),
            ),
        }
      : undefined;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col lg:flex-row"
      data-testid="session-flow-workspace"
    >
      <SessionFlowStepRail
        steps={railSteps}
        currentStepId={stepId}
        completed={completed}
        skipped={skipped}
        stale={stale}
        nextStepId={flow ? nextPromptFlowStep(flow) : null}
        disabled={stepRun.running}
        onSelect={onSelectStep}
      />
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        {sessionError.trim() && (
          <p
            role="alert"
            className="border-b border-border bg-destructive/10 px-3 py-1.5 text-[11px] text-destructive"
            data-testid="session-flow-run-error"
          >
            {t("session.flow.runFailed", { reason: sessionError.trim() })}
          </p>
        )}
        {ownerMissing && flow && (
          <div
            className="mx-3 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-[11px] text-amber-700 dark:text-amber-400"
            data-testid="session-flow-bind-owner"
          >
            <span className="min-w-0 flex-1">
              {t("session.flow.bindOwnerHint")}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onBindOwner?.()}
              disabled={bindOwnerDisabled || !onBindOwner}
              data-testid="session-flow-bind-owner-action"
            >
              {t("session.flow.bindOwner")}
            </Button>
          </div>
        )}
        {step ? (
          <SessionFlowStepCard
            step={step}
            versions={versions}
            draft={
              runOnThisStep && stepRun.running ? stepRun.draftText : draft
            }
            upstream={runInput?.upstream ?? ""}
            blockers={blockers}
            missingDependencies={missingDependencies}
            running={runOnThisStep && stepRun.running}
            saving={saving}
            skipped={isSkipped}
            error={
              runOnThisStep
                ? stepRun.error
                : fillError || describeError || dialogueError
            }
            loadFailed={loadFailed}
            truncated={runOnThisStep && (stepRun.stats?.truncated ?? false)}
            complete={complete}
            unit={unit}
            onDraftChange={(text) => {
              setDialogueError("");
              onDraftChange(text);
            }}
            onGenerate={() => void generate()}
            onCancel={() => void stepRun.cancel()}
            onSave={() => void saveWithDialogue(stepId, draft)}
            onLoadVersion={onLoadVersion}
            onSkip={() => onSkip(step.id)}
            onUnskip={() => onUnskip(step.id)}
            onReset={onReset}
            onFinish={onFinish}
          />
        ) : loadFailed ? (
          // The row could not be read; only the explicit reset may remove it.
          <div
            className="mx-auto mt-6 flex max-w-md flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-[11px] text-destructive"
            data-testid="session-flow-read-failed"
          >
            <p>{t("session.flow.readFailed")}</p>
            <Button
              size="sm"
              variant="secondary"
              onClick={onReset}
              data-testid="session-flow-read-failed-reset"
            >
              <RotateCcwIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t("session.flow.reset")}
            </Button>
          </div>
        ) : loading ? (
          // Nothing may be started from a read that has not answered yet.
          <div
            className="mx-auto mt-6 max-w-md rounded-lg border border-dashed border-border/60 p-6 text-center text-[11px] text-muted-foreground"
            data-testid="session-flow-loading"
          >
            {t("common.loading")}
          </div>
        ) : flow === null && template ? (
          // The session stored no flow yet; its Skill template can start one.
          <div
            className="mx-auto mt-6 flex max-w-md flex-col items-start gap-2 rounded-lg border border-border/70 bg-card p-4 text-[11px]"
            data-testid="session-flow-start"
          >
            <p className="font-medium">{t("session.flow.start")}</p>
            <p className="text-muted-foreground">
              {t("session.flow.startHint")}
            </p>
            <Button
              size="sm"
              onClick={onStart}
              data-testid="session-flow-start-action"
            >
              <PlayIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t("session.flow.startAction")}
            </Button>
          </div>
        ) : (
          <div
            className="mx-auto mt-6 max-w-md rounded-lg border border-dashed border-border/60 p-6 text-center text-[11px] text-muted-foreground"
            data-testid="session-flow-empty"
          >
            {template
              ? t("session.flow.emptyStep")
              : t("session.flow.templateMissing")}
          </div>
        )}
      </div>
    </div>
  );
}
