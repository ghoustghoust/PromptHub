import { useEffect, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import {
  currentPromptFlowVersion,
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
  PromptUnitMaterialKind,
  PromptUnitMaterialMode,
} from "@prompthub/shared/types";
import { SessionFlowStepCard } from "./SessionFlowStepCard";
import { SessionFlowStepRail } from "./SessionFlowStepRail";
import { SESSION_UNIT_IMAGE_FAILED } from "./session-flow-error";
import {
  buildFlowStepUserMessage,
  buildFlowUpstream,
  missingFlowDependencies,
  planFlowStepCompletion,
  resolveFlowStepBlockers,
  resolveFlowUnitSettings,
  withUnitDuration,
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
  template: PromptFlowTemplate | null;
  step: PromptFlowStep | null;
  stepId: string;
  draft: string;
  /** The current step's stored versions, newest first. */
  versions: PromptFlowVersion[];
  /** Stored settings of the current step. */
  settings: PromptFlowStepSettings;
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
  materialsText: string;
  contextTokens: number;
  /** Prepares the selected Skill's text on demand, before a run without it. */
  prepareSkill: (userMessage: string) => Promise<{ content: string } | null>;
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
  template,
  step,
  stepId,
  draft,
  versions,
  settings,
  loadFailed,
  saving,
  llmModelId,
  skillContent,
  skillSelected,
  flowOwnerMismatch = false,
  materialsText,
  contextTokens,
  prepareSkill,
  onSelectStep,
  onDraftChange,
  onStepDraft,
  onLoadVersion,
  onSave,
  onSkip,
  onUnskip,
  onSettingsChange,
  onReset,
  onFinish,
}: SessionFlowWorkspaceProps): ReactElement {
  const { t } = useTranslation();
  const stepRun = useSessionFlowStepRun({
    llmModelId,
    materialsText,
    contextTokens,
  });
  const [fillError, setFillError] = useState("");

  // A run belongs to the step it started on: opening another step, or leaving
  // the workspace, stops the stream instead of letting its text land elsewhere.
  const resetRun = stepRun.reset;
  const cancelRun = stepRun.cancel;
  useEffect(() => {
    setFillError("");
    resetRun();
    return () => {
      void cancelRun();
    };
  }, [stepId, resetRun, cancelRun]);
  // The hook keeps reporting a run after the user moved on; only the step the
  // run belongs to may show its text, error or truncation mark.
  const runOnThisStep = stepRun.runStepId === stepId;

  const skipped = flow?.skipped ?? [];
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
    step?.kind === "unit" ? resolveFlowUnitSettings(settings) : null;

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
        withUnitMaterialSlot(settings, kind, index, { fileName, label }),
      );
    } catch (cause) {
      setFillError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function generate(): Promise<void> {
    // The blocked button is the visible gate; this keeps a stale handler from
    // starting a run after the Skill changed underneath it.
    if (flowOwnerMismatch || !runInput || stepRun.running) return;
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
          disabled: stepRun.running || loadFailed || isSkipped,
          onDurationChange: (seconds: number) =>
            onSettingsChange(withUnitDuration(settings, seconds)),
          onShotCountChange: (count: number) =>
            onSettingsChange(withUnitShotCount(settings, count)),
          onMaterialMode: (mode: PromptUnitMaterialMode) =>
            onSettingsChange(withUnitMode(settings, mode)),
          onFillSlot: (kind: PromptUnitMaterialKind, index?: number) =>
            void fillSlot(kind, index),
          onClearSlot: (kind: PromptUnitMaterialKind, index?: number) =>
            onSettingsChange(
              withUnitMaterialSlot(settings, kind, index, {
                fileName: undefined,
                label: undefined,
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
            error={runOnThisStep ? stepRun.error : fillError}
            loadFailed={loadFailed}
            truncated={runOnThisStep && (stepRun.stats?.truncated ?? false)}
            complete={complete}
            unit={unit}
            onDraftChange={onDraftChange}
            onGenerate={() => void generate()}
            onCancel={() => void stepRun.cancel()}
            onSave={() => void onSave(stepId)}
            onLoadVersion={onLoadVersion}
            onSkip={() => onSkip(step.id)}
            onUnskip={() => onUnskip(step.id)}
            onReset={onReset}
            onFinish={onFinish}
          />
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
