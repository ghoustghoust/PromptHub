import type { ReactElement } from "react";
import { SessionFlowWorkspace } from "./SessionFlowWorkspace";
import type { usePromptSession } from "./usePromptSession";
import type { PromptFlowState } from "./usePromptFlow";

type SessionState = ReturnType<typeof usePromptSession>;

export interface SessionFlowPaneProps {
  flow: PromptFlowState;
  session: SessionState;
  materialsText: string;
  /** The stored owner is not the selected Skill, so steps wait for it. */
  flowOwnerMismatch: boolean;
  onBindOwner: () => void;
  bindOwnerDisabled: boolean;
  onFinish: () => void;
  describeImage: (fileName: string) => Promise<string>;
}

/**
 * The flow half of Session. It maps the flow hook onto the workspace and gives
 * the bind action the Skill currently selected; the workbench owns the flow
 * lifecycle and the banners around it.
 */
export function SessionFlowPane({
  flow,
  session,
  materialsText,
  flowOwnerMismatch,
  onBindOwner,
  bindOwnerDisabled,
  onFinish,
  describeImage,
}: SessionFlowPaneProps): ReactElement {
  return (
    <SessionFlowWorkspace
      flow={flow.flow}
      flowId={flow.flowId}
      flowEpoch={flow.flowEpoch}
      template={flow.template}
      step={flow.step}
      stepId={flow.stepId}
      draft={flow.draft}
      versions={flow.versions(flow.stepId)}
      settings={flow.settings(flow.stepId)}
      loading={flow.loading}
      loadFailed={flow.loadFailed}
      saving={flow.saving}
      llmModelId={session.llmModelId}
      skillContent={session.prepared?.content ?? ""}
      skillSelected={Boolean(session.selectedSkillId)}
      flowOwnerMismatch={flowOwnerMismatch}
      onBindOwner={onBindOwner}
      bindOwnerDisabled={bindOwnerDisabled}
      sessionError={session.prepareError}
      materialsText={materialsText}
      contextTokens={session.budget.contextTokens}
      prepareSkill={(userMessage) => session.prepareForStage(userMessage)}
      describeImage={describeImage}
      onSelectStep={flow.setStep}
      onDraftChange={flow.setDraft}
      onStepDraft={flow.setStepDraft}
      onLoadVersion={flow.loadVersionToDraft}
      onSave={(stepId, text, run) => flow.saveVersion(text, run, stepId)}
      onSkip={flow.skipStep}
      onUnskip={flow.unskipStep}
      onSettingsChange={(patch) => {
        if (!flow.stepId) return;
        flow.setStepSettings(flow.stepId, patch);
      }}
      onStart={() => {
        if (flow.template) {
          flow.createFromTemplate(flow.template, session.selectedSkillId);
        }
      }}
      onReset={() => void flow.reset()}
      onFinish={onFinish}
    />
  );
}
