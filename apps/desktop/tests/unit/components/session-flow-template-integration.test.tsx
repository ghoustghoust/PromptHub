import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEGACY_FLOW_TEMPLATE,
  createPromptFlow,
  flowNeedsOwnerBinding,
} from "@prompthub/core/prompt-flow";
import { parsePromptFlowTemplate } from "@prompthub/core/prompt-flow-template";
import { FLOW_OWNER_CONFLICT_CODE } from "@prompthub/shared/constants/prompt-script-flow";
import { renderWithI18n } from "../../helpers/i18n";
import { PromptSessionWorkbench } from "../../../src/renderer/components/prompt/PromptSessionWorkbench";
import {
  canAttachDraftFlow,
  canOfferFlow,
  flowFromOtherSkill,
} from "../../../src/renderer/components/prompt/session-flow-availability";
import type { PromptFlowState } from "../../../src/renderer/components/prompt/usePromptFlow";
import type {
  PromptSessionPersistenceOptions,
  usePromptSession,
} from "../../../src/renderer/components/prompt/usePromptSession";
import type { useSessionMaterials } from "../../../src/renderer/components/prompt/useSessionMaterials";
import type { useLocalLlamaEngine } from "../../../src/renderer/components/settings/useLocalLlamaEngine";

/** The Skill-declared template the workbench offers once it is loaded. */
const template = parsePromptFlowTemplate({
  id: "demo",
  title: "Demo",
  version: 1,
  steps: [
    { id: "brief", title: "Brief", kind: "text", dependsOn: [] },
    { id: "mood", title: "Mood", kind: "text", optional: true, dependsOn: ["brief"] },
  ],
});

/** A second Skill's flow, so a kept flow can be told apart from the selection. */
const otherTemplate = parsePromptFlowTemplate({
  id: "other",
  title: "Other",
  version: 1,
  steps: [{ id: "only", title: "Only", kind: "text", dependsOn: [] }],
});

type SessionState = ReturnType<typeof usePromptSession>;
type MaterialsState = ReturnType<typeof useSessionMaterials>;
type EngineState = ReturnType<typeof useLocalLlamaEngine>;

const hooks = vi.hoisted(() => ({
  session: vi.fn(),
  flow: vi.fn(),
  materials: vi.fn(),
  engine: vi.fn(),
}));

vi.mock("../../../src/renderer/components/prompt/usePromptSession", () => ({
  usePromptSession: hooks.session,
}));
vi.mock("../../../src/renderer/components/prompt/usePromptFlow", () => ({
  usePromptFlow: hooks.flow,
}));
vi.mock("../../../src/renderer/components/prompt/useSessionMaterials", () => ({
  useSessionMaterials: hooks.materials,
}));
vi.mock("../../../src/renderer/components/settings/useLocalLlamaEngine", () => ({
  useLocalLlamaEngine: hooks.engine,
}));
vi.mock("../../../src/renderer/stores/ui.store", () => ({
  useUIStore: (selector: (state: { requestSettingsSection: () => void }) => unknown) =>
    selector({ requestSettingsSection: () => undefined }),
}));

function sessionState(overrides: Partial<SessionState> = {}): SessionState {
  return {
    skills: [
      { id: "skill-a", name: "Skill A", sourcePath: "/skills/a" },
      { id: "skill-b", name: "Skill B", sourcePath: "/skills/b" },
    ],
    installingSkill: false,
    installSkill: vi.fn(async () => undefined),
    selectedSkillId: "skill-a",
    selectSkill: vi.fn(),
    card: null,
    prepared: null,
    plan: "",
    skillFile: null,
    skillWarnings: [],
    routeSource: null,
    messages: [],
    draftAttachments: [],
    addAttachmentFiles: vi.fn(async () => undefined),
    removeDraftAttachment: vi.fn(),
    setDraftAttachmentRole: vi.fn(),
    describeAttachment: vi.fn(),
    describeImageFile: vi.fn(),
    describingAttachmentId: null,
    contextTokens: 32768,
    contextTiers: [8192, 16384, 32768],
    setContextTokens: vi.fn(),
    contextNotice: "",
    llmModelId: "chat-model",
    setLlmModelId: vi.fn(),
    chatModels: [
      {
        id: "chat-model",
        name: "Chat",
        model: "gpt-4o-mini",
        type: "chat",
        provider: "openai",
        apiProtocol: "openai",
        apiKey: "test-key",
        apiUrl: "https://example.com/v1",
      },
    ],
    running: false,
    routing: false,
    error: "",
    prepareError: "",
    budget: {
      contextTokens: 32768,
      kvPoolTokens: null,
      fastPoolTokens: null,
      hostKvActive: false,
      skillTokens: 0,
      messageTokens: 0,
      materialTokens: 0,
      outputReserve: 4096,
      total: 4096,
    },
    overBudget: false,
    streamStats: null,
    firstTokenMs: null,
    canSend: () => true,
    sendMessage: vi.fn(async () => undefined),
    prepareForStage: vi.fn(async () => null),
    savingMessageId: null,
    savedPromptIds: {},
    truncatedMessageIds: {},
    history: [],
    historyLoading: false,
    historyError: "",
    saveError: "",
    historyNotice: "",
    activeSessionId: null,
    sessionTitle: "",
    loadSession: vi.fn(async () => undefined),
    startNewSession: vi.fn(),
    deleteSession: vi.fn(async () => true),
    renameSession: vi.fn(async () => true),
    exportSession: vi.fn(async () => true),
    saveMessageAsPrompt: vi.fn(async () => undefined),
    localModelId: "model_local_llama_cpp",
    ...overrides,
  };
}

function flowState(overrides: Partial<PromptFlowState> = {}): PromptFlowState {
  const templateValue = overrides.template ?? null;
  const flowValue = overrides.flow ?? null;
  const ownerSkillId = flowValue?.ownerSkillId ?? null;
  return {
    flowId: null,
    flowEpoch: 0,
    flow: null,
    ownerSkillId,
    // The core rule, so a fake cannot disagree with the workspace's own gate.
    ownerUnknown: flowValue !== null && flowNeedsOwnerBinding(flowValue),
    template: templateValue,
    stepId: templateValue?.steps[0]?.id ?? "",
    step: templateValue?.steps[0] ?? null,
    draft: "",
    versions: () => [],
    settings: () => ({}),
    loading: false,
    loadFailed: false,
    templateFailed: false,
    error: "",
    errorCode: "",
    saving: false,
    setStep: vi.fn(),
    setDraft: vi.fn(),
    setStepDraft: vi.fn(),
    loadVersionToDraft: vi.fn(),
    saveVersion: vi.fn(async () => undefined),
    setStepSettings: vi.fn(),
    skipStep: vi.fn(),
    unskipStep: vi.fn(),
    canRun: () => false,
    nextStep: null,
    createFromTemplate: vi.fn(),
    bindOwner: vi.fn(async () => true),
    transferOwner: vi.fn(async () => true),
    loadTemplate: vi.fn(async () => templateValue),
    attachToSession: vi.fn(async () => true),
    reload: vi.fn(async () => undefined),
    flush: vi.fn(async () => undefined),
    reset: vi.fn(async () => undefined),
    ...overrides,
  };
}

function materialsState(): MaterialsState {
  return {
    referenceItems: [],
    referenceIds: [],
    selectedReferences: [],
    referenceTokens: 0,
    toggleReference: vi.fn(),
    refreshReferences: vi.fn(async () => undefined),
    knowledgePacks: [],
    knowledgeModules: [],
    knowledgeModuleIds: [],
    selectedKnowledgeModules: [],
    toggleKnowledgeModule: vi.fn(),
    clearKnowledge: vi.fn(),
    refreshKnowledge: vi.fn(async () => undefined),
    loadingKnowledge: false,
    snapshot: { terms: [], referenceIds: [] },
    restore: vi.fn(),
    importingReferences: false,
    referenceImportNote: "",
    importReferences: vi.fn(async () => undefined),
    series: "",
    setSeries: vi.fn(),
    seriesOptions: [],
    terms: [],
    usableTermCount: 0,
    addTerm: vi.fn(),
    removeTerm: vi.fn(),
    setTermState: vi.fn(),
    clearTerms: vi.fn(),
    materialsText: "",
    materialTokens: 0,
    error: "",
  };
}

function engineState(): EngineState {
  return {
    status: null,
    config: null,
    vramPreview: null,
    busy: false,
    error: "",
    progressStartedAt: null,
    setError: vi.fn(),
    refresh: vi.fn(async () => undefined),
    loadConfig: vi.fn(async () => null),
    connect: vi.fn(async () => undefined),
    start: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    restart: vi.fn(async () => undefined),
    unload: vi.fn(async () => undefined),
  };
}

let currentSession: SessionState;
let currentFlow: PromptFlowState;
/** The persistence options of the last session-hook call, read back by tests. */
let sessionOptions: PromptSessionPersistenceOptions | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  currentSession = sessionState();
  currentFlow = flowState();
  sessionOptions = undefined;
  hooks.session.mockImplementation(
    (...args: Parameters<typeof usePromptSession>) => {
      sessionOptions = args[4];
      return currentSession;
    },
  );
  hooks.flow.mockImplementation(() => currentFlow);
  hooks.materials.mockImplementation(() => materialsState());
  hooks.engine.mockImplementation(() => engineState());
});

type WorkbenchView = Awaited<ReturnType<typeof renderWithI18n>>;

/**
 * Chooses a Skill through the workbench's own selector. The mocked session hook
 * mirrors `usePromptSession`, whose selection change is what the workbench reads.
 */
async function chooseSkill(
  view: WorkbenchView,
  id: string,
  name: string,
): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "Skill" }));
  fireEvent.click(screen.getByRole("option", { name }));
  await waitFor(() => expect(currentSession.selectedSkillId).toBe(id));
  view.rerender(<PromptSessionWorkbench />);
}

/**
 * Makes every Skill selection update the mocked session state, the way
 * `usePromptSession.selectSkill` does, and renders that state.
 */
function trackSkillSelection(view: WorkbenchView): void {
  const state = currentSession;
  currentSession = {
    ...state,
    selectSkill: vi.fn((id: string) => {
      currentSession = { ...currentSession, selectedSkillId: id };
    }),
  };
  view.rerender(<PromptSessionWorkbench />);
}

describe("canOfferFlow", () => {
  it("requires a skill template or an existing flow", () => {
    expect(canOfferFlow(null, null)).toBe(false);
    expect(canOfferFlow(template, null)).toBe(true);
    expect(
      canOfferFlow(null, {
        schemaVersion: 2,
        template,
        versions: { brief: [] },
      }),
    ).toBe(true);
  });

  it("keeps flow mode for a stored flow the selected Skill knows nothing about", () => {
    // A migrated legacy flow has no Skill template at all; its versions still
    // make the workspace reachable.
    const legacy = createPromptFlow(otherTemplate);
    expect(canOfferFlow(null, legacy)).toBe(true);
    expect(canOfferFlow(template, legacy)).toBe(true);
  });
});

describe("flowFromOtherSkill", () => {
  it("warns only while a flow is owned by another Skill", () => {
    expect(flowFromOtherSkill("skill-a", "skill-a", true)).toBe(false);
    expect(flowFromOtherSkill("skill-a", "skill-b", true)).toBe(true);
    expect(flowFromOtherSkill(null, "skill-b", true)).toBe(false);
    expect(flowFromOtherSkill("skill-a", "skill-b", false)).toBe(false);
  });
});

describe("draft flow ownership", () => {
  it("refuses to hand another Skill's draft flow to a new session", () => {
    expect(canAttachDraftFlow(null, "skill-b", true)).toBe(true);
    expect(canAttachDraftFlow("skill-a", "skill-a", true)).toBe(true);
    expect(canAttachDraftFlow("skill-a", "skill-b", true)).toBe(false);
    // No flow on screen means nothing to attach either way.
    expect(canAttachDraftFlow("skill-a", "skill-b", false)).toBe(true);
  });
});

describe("PromptSessionWorkbench flow mode", () => {
  it("keeps the header, chat and flow surfaces after the split", async () => {
    currentFlow = flowState({
      flow: createPromptFlow(template, "skill-a"),
      template,
    });
    await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });

    expect(screen.getByTestId("session-header")).toBeInTheDocument();
    expect(screen.getByTestId("session-messages")).toBeInTheDocument();
    expect(screen.getByTestId("session-composer")).toBeInTheDocument();
    expect(screen.getByTestId("session-mode-chat")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("session-mode-flow"));
    expect(screen.getByTestId("session-flow-workspace")).toBeInTheDocument();
  });

  it("offers the bind action and unlocks generation once the owner is bound", async () => {
    currentFlow = flowState({ template, flow: createPromptFlow(template) });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    fireEvent.click(screen.getByTestId("session-mode-flow"));

    expect(screen.getByTestId("session-flow-bind-owner")).toBeInTheDocument();
    expect(screen.getByTestId("session-flow-step-run")).toBeDisabled();
    expect(screen.getByTestId("session-flow-step-run")).toHaveAttribute(
      "title",
      view.i18n.t("session.flow.blocker.skillOwnerMissing"),
    );

    fireEvent.click(screen.getByTestId("session-flow-bind-owner-action"));
    expect(currentFlow.bindOwner).toHaveBeenCalledWith("skill-a");

    // The bind reply replaces the flow with the owned one and generation unlocks.
    currentFlow = flowState({
      template,
      flow: createPromptFlow(template, "skill-a"),
    });
    view.rerender(<PromptSessionWorkbench />);
    expect(screen.queryByTestId("session-flow-bind-owner")).toBeNull();
    expect(screen.getByTestId("session-flow-step-run")).toBeEnabled();
  });

  it("never asks to bind a legacy four-stage flow", async () => {
    currentFlow = flowState({
      template: LEGACY_FLOW_TEMPLATE,
      flow: createPromptFlow(LEGACY_FLOW_TEMPLATE),
    });
    await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    fireEvent.click(screen.getByTestId("session-mode-flow"));

    expect(screen.queryByTestId("session-flow-bind-owner")).toBeNull();
    expect(screen.getByTestId("session-flow-step-run")).toBeEnabled();
  });

  it("reads the selected Skill's flow template", async () => {
    await renderWithI18n(<PromptSessionWorkbench />, { settleAsyncEffects: true });
    await waitFor(() =>
      expect(currentFlow.loadTemplate).toHaveBeenCalledWith("skill-a"),
    );
  });

  it("offers flow mode once the Skill template is loaded", async () => {
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    expect(screen.queryByTestId("session-mode-flow")).toBeNull();

    currentFlow = flowState({ template });
    view.rerender(<PromptSessionWorkbench />);
    expect(screen.getByTestId("session-mode-flow")).toBeInTheDocument();
  });

  it("offers chat only when the Skill declares no flow", async () => {
    currentFlow = flowState({ template: null });
    await renderWithI18n(<PromptSessionWorkbench />, { settleAsyncEffects: true });
    expect(screen.getByTestId("session-mode-chat")).toBeInTheDocument();
    expect(screen.queryByTestId("session-mode-flow")).toBeNull();
  });

  it("names an unreadable Skill flow instead of the generic run error", async () => {
    // A `flow.json` that fails validation reads as no template; the banner shows
    // the template reason, not the run failure copy meant for a step.
    currentFlow = flowState({
      template: null,
      templateFailed: true,
      error: "Skill flow.json for pack skill-a is invalid: step 0 id is required",
    });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    const banner = screen.getByTestId("session-flow-error");
    expect(banner).toHaveTextContent(view.i18n.t("session.flow.templateInvalid"));
    expect(banner).not.toHaveTextContent(
      view.i18n.t("session.flow.error.generic"),
    );
  });

  it("names a later flow failure instead of an unreadable Skill flow", async () => {
    // The state the hook produces after a template read failed and a later save
    // failed: the flag is cleared, so the banner names the save.
    currentFlow = flowState({
      template: null,
      templateFailed: false,
      error: "the flow row could not be written",
    });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    const banner = screen.getByTestId("session-flow-error");
    expect(banner).toHaveTextContent(view.i18n.t("session.flow.error.generic"));
    expect(banner).not.toHaveTextContent(
      view.i18n.t("session.flow.templateInvalid"),
    );
  });

  it("names an owner conflict instead of the generic flow error", async () => {
    // The service typed the failure as a conflict: the banner must say so even
    // though the message is only a sentence.
    currentFlow = flowState({
      template,
      error: "Session flow already belongs to Skill skill-b; refusing to rebind it to skill-a",
      errorCode: FLOW_OWNER_CONFLICT_CODE,
    });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });

    const banner = screen.getByTestId("session-flow-error");
    expect(banner).toHaveTextContent(
      view.i18n.t("session.flow.error.ownerConflict"),
    );
    expect(banner).not.toHaveTextContent(
      view.i18n.t("session.flow.error.generic"),
    );
  });

  it("shows no banner while no error is reported", async () => {
    currentFlow = flowState({ template: null, templateFailed: false });
    await renderWithI18n(<PromptSessionWorkbench />, { settleAsyncEffects: true });
    expect(screen.queryByTestId("session-flow-error")).toBeNull();
  });

  it("shows the unreadable flow banner with its reset action", async () => {
    currentFlow = flowState({
      template,
      flow: null,
      step: null,
      stepId: "",
      loadFailed: true,
      error: "Stored session flow is not valid JSON",
    });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });

    // A failed read must not be hidden just because the step is missing.
    const banner = screen.getByTestId("session-flow-error");
    expect(banner).toHaveTextContent(view.i18n.t("session.flow.readFailed"));
    fireEvent.click(screen.getByTestId("session-flow-error-reset"));
    expect(currentFlow.reset).toHaveBeenCalledTimes(1);
  });

  it("shows why Generate stopped inside the flow workspace", async () => {
    currentFlow = flowState({ flow: createPromptFlow(template), template });
    currentSession = {
      ...currentSession,
      prepareError: "No chat model is configured",
    };
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    fireEvent.click(screen.getByTestId("session-mode-flow"));

    const banner = screen.getByTestId("session-flow-run-error");
    expect(banner).toHaveTextContent(
      view.i18n.t("session.flow.runFailed", {
        reason: "No chat model is configured",
      }),
    );
  });

  it("creates the flow from the template only when flow mode is entered", async () => {
    currentFlow = flowState({ template });
    await renderWithI18n(<PromptSessionWorkbench />, { settleAsyncEffects: true });
    expect(currentFlow.createFromTemplate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("session-mode-flow"));
    expect(currentFlow.createFromTemplate).toHaveBeenCalledWith(
      template,
      "skill-a",
    );
    expect(screen.getByTestId("session-flow-workspace")).toBeInTheDocument();
  });

  it("creates nothing from the template while the stored flow is still being read", async () => {
    // A read that has not answered may still bring a stored flow; creating now
    // would replace that row with an empty document.
    currentFlow = flowState({
      template,
      flow: null,
      step: null,
      stepId: "",
      loading: true,
    });
    await renderWithI18n(<PromptSessionWorkbench />, { settleAsyncEffects: true });

    fireEvent.click(screen.getByTestId("session-mode-flow"));
    expect(currentFlow.createFromTemplate).not.toHaveBeenCalled();
    expect(screen.getByTestId("session-flow-loading")).toBeInTheDocument();
  });

  it("offers no fresh start from the template after a failed read", async () => {
    currentFlow = flowState({
      template,
      flow: null,
      step: null,
      stepId: "",
      loadFailed: true,
      error: "Stored session flow is not valid JSON",
    });
    await renderWithI18n(<PromptSessionWorkbench />, { settleAsyncEffects: true });

    fireEvent.click(screen.getByTestId("session-mode-flow"));
    // The unreadable row is only removable through the explicit reset.
    expect(currentFlow.createFromTemplate).not.toHaveBeenCalled();
    expect(screen.getByTestId("session-flow-read-failed")).toBeInTheDocument();
  });

  it("keeps a stored flow and its template when the Workbench loads it", async () => {
    const stored = createPromptFlow(otherTemplate);
    currentFlow = flowState({ flow: stored, template: otherTemplate });
    await renderWithI18n(<PromptSessionWorkbench />, { settleAsyncEffects: true });

    fireEvent.click(screen.getByTestId("session-mode-flow"));
    // A stored flow is never rebuilt from the Skill's template.
    expect(currentFlow.createFromTemplate).not.toHaveBeenCalled();
    expect(screen.getByTestId("session-flow-workspace")).toBeInTheDocument();
  });

  it("locks the Skill selector and the install control in flow mode", async () => {
    currentFlow = flowState({ template });
    await renderWithI18n(<PromptSessionWorkbench />, { settleAsyncEffects: true });

    const selector = screen.getByRole("button", { name: "Skill" });
    const install = screen.getByTestId("session-install-skill");
    expect(selector).toBeEnabled();
    expect(install).toBeEnabled();

    fireEvent.click(screen.getByTestId("session-mode-flow"));
    expect(screen.getByRole("button", { name: "Skill" })).toBeDisabled();
    expect(screen.getByTestId("session-install-skill")).toBeDisabled();

    fireEvent.click(screen.getByTestId("session-mode-chat"));
    expect(screen.getByRole("button", { name: "Skill" })).toBeEnabled();
    expect(screen.getByTestId("session-install-skill")).toBeEnabled();
  });

  it("hands a freshly saved session the flow that was drafted before it", async () => {
    await renderWithI18n(<PromptSessionWorkbench />, { settleAsyncEffects: true });
    expect(sessionOptions?.onSessionCreated).toBeTypeOf("function");

    // The session hook reports only a save that created a session, never a load.
    sessionOptions?.onSessionCreated?.("s1");
    expect(currentFlow.attachToSession).toHaveBeenCalledWith("s1", "skill-a");
  });

  it("attaches the draft with the owner of the matching Skill", async () => {
    currentFlow = flowState({
      flow: createPromptFlow(template, "skill-a"),
      template,
    });
    await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });

    sessionOptions?.onSessionCreated?.("s1");
    // The selected Skill is still skill-a, and the stored owner is passed along.
    expect(currentFlow.attachToSession).toHaveBeenCalledWith("s1", "skill-a");
  });

  it("refuses to move another Skill's draft flow into the new session", async () => {
    // Skill A's draft flow stays on screen while the user selects Skill B.
    currentFlow = flowState({
      flow: createPromptFlow(template, "skill-a"),
      template,
    });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    trackSkillSelection(view);
    await chooseSkill(view, "skill-b", "Skill B");
    await waitFor(() =>
      expect(screen.getByTestId("session-flow-previous-skill")).toBeInTheDocument(),
    );

    // The next save creates a session for Skill B; it must not adopt A's flow.
    act(() => sessionOptions?.onSessionCreated?.("s1"));
    expect(currentFlow.attachToSession).not.toHaveBeenCalled();

    // A refused attach is not silent: the notice names the Skill that keeps the
    // draft and says how to return to it.
    expect(screen.getByTestId("session-flow-previous-skill")).toBeInTheDocument();
    const notice = screen.getByTestId("session-flow-attach-blocked");
    expect(notice).toHaveTextContent(
      view.i18n.t("session.flow.attachBlocked", { skill: "Skill A" }),
    );
    expect(notice).not.toHaveTextContent("session.flow.attachBlocked");

    // Returning to the owner Skill carries out the notice's advice, so it ends.
    await chooseSkill(view, "skill-a", "Skill A");
    await waitFor(() =>
      expect(
        screen.queryByTestId("session-flow-attach-blocked"),
      ).toBeNull(),
    );
    // The refusal is not replayed by a later Skill switch.
    await chooseSkill(view, "skill-b", "Skill B");
    expect(screen.queryByTestId("session-flow-attach-blocked")).toBeNull();
    expect(currentFlow.attachToSession).not.toHaveBeenCalled();
  });

  it("keeps the previous Skill's flow notice after installing a Skill", async () => {
    currentFlow = flowState({
      flow: createPromptFlow(template, "skill-a"),
      template,
    });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    // Installing a Skill starts a fresh conversation with that Skill.
    currentSession = {
      ...currentSession,
      installSkill: vi.fn(async () => {
        currentSession = { ...currentSession, selectedSkillId: "skill-b" };
      }),
    };
    view.rerender(<PromptSessionWorkbench />);

    fireEvent.click(screen.getByTestId("session-install-skill"));
    await waitFor(() => expect(currentSession.selectedSkillId).toBe("skill-b"));
    view.rerender(<PromptSessionWorkbench />);

    // The draft flow still belongs to the Skill it was written with.
    await waitFor(() =>
      expect(screen.getByTestId("session-flow-previous-skill")).toBeInTheDocument(),
    );
  });

  it("offers to start the flow when flow mode moves to a flow-less session", async () => {
    currentFlow = flowState({
      flow: createPromptFlow(template, "skill-a"),
      template,
    });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    fireEvent.click(screen.getByTestId("session-mode-flow"));
    expect(screen.getByTestId("session-flow-step-card")).toBeInTheDocument();

    // Opening a session that stored no flow keeps flow mode on: the template
    // still offers the surface, and it must not dead-end on an empty step.
    currentFlow = flowState({ template, step: null, stepId: "" });
    view.rerender(<PromptSessionWorkbench />);

    expect(screen.getByTestId("session-flow-start-action")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("session-flow-start-action"));
    expect(currentFlow.createFromTemplate).toHaveBeenCalledWith(
      template,
      "skill-a",
    );
  });

  it("reads the new Skill's template when the Skill changes", async () => {
    currentFlow = flowState({ template });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    await waitFor(() =>
      expect(currentFlow.loadTemplate).toHaveBeenCalledWith("skill-a"),
    );

    trackSkillSelection(view);
    await chooseSkill(view, "skill-b", "Skill B");
    await waitFor(() =>
      expect(currentFlow.loadTemplate).toHaveBeenCalledWith("skill-b"),
    );
  });

  it("warns instead of replacing the flow when the Skill changes in chat", async () => {
    // A draft flow owned by Skill A is on screen; selecting Skill B is a normal
    // `usePromptSession` state change, mirrored here.
    currentFlow = flowState({
      flow: createPromptFlow(template, "skill-a"),
      template,
    });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    trackSkillSelection(view);

    await chooseSkill(view, "skill-b", "Skill B");

    expect(
      screen.getByTestId("session-flow-previous-skill"),
    ).toBeInTheDocument();
    // The kept flow is still the only flow; the new Skill's template does not
    // build a second one.
    expect(currentFlow.createFromTemplate).not.toHaveBeenCalled();
  });

  it("clears the previous-Skill notice once the flow's own Skill returns", async () => {
    const stored = createPromptFlow(template, "skill-a");
    currentFlow = flowState({ flow: stored, template });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    trackSkillSelection(view);
    expect(screen.queryByTestId("session-flow-previous-skill")).toBeNull();

    await chooseSkill(view, "skill-b", "Skill B");
    expect(screen.getByTestId("session-flow-previous-skill")).toHaveAttribute(
      "role",
      "status",
    );

    // The flow keeps the Skill it was written with, so returning to that Skill
    // ends the notice instead of handing the flow to the Skill being left.
    await chooseSkill(view, "skill-a", "Skill A");
    expect(screen.queryByTestId("session-flow-previous-skill")).toBeNull();

    await chooseSkill(view, "skill-b", "Skill B");
    expect(
      screen.getByTestId("session-flow-previous-skill"),
    ).toBeInTheDocument();
  });

  it("blocks step generation while the flow belongs to another Skill", async () => {
    const stored = createPromptFlow(template, "skill-a");
    currentFlow = flowState({ flow: stored, template });
    const view = await renderWithI18n(<PromptSessionWorkbench />, {
      settleAsyncEffects: true,
    });
    trackSkillSelection(view);

    fireEvent.click(screen.getByTestId("session-mode-flow"));
    expect(screen.getByTestId("session-flow-step-run")).toBeEnabled();

    // A Skill switch is only possible in chat; the flow stays on screen.
    fireEvent.click(screen.getByTestId("session-mode-chat"));
    await chooseSkill(view, "skill-b", "Skill B");
    fireEvent.click(screen.getByTestId("session-mode-flow"));

    // The kept flow keeps its steps; the new Skill's instructions must not run
    // them, so the run waits for the Skill the flow belongs to.
    expect(screen.getByTestId("session-flow-step-run")).toBeDisabled();
    expect(screen.getByTestId("session-flow-step-run")).toHaveAttribute(
      "title",
      view.i18n.t("session.flow.blocker.skillOwnerMismatch"),
    );

    fireEvent.click(screen.getByTestId("session-mode-chat"));
    await chooseSkill(view, "skill-a", "Skill A");
    fireEvent.click(screen.getByTestId("session-mode-flow"));
    expect(screen.getByTestId("session-flow-step-run")).toBeEnabled();
  });
});
