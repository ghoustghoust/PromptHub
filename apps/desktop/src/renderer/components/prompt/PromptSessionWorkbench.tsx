import { useEffect, useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { promptFlowHasContent } from "@prompthub/core/prompt-flow";
import { Button } from "../ui/Button";
import { requestConfirmation } from "../ui/confirmation";
import { useUIStore } from "../../stores/ui.store";
import { useLocalLlamaEngine } from "../settings/useLocalLlamaEngine";
import { SessionChatPane } from "./SessionChatPane";
import { SessionFlowPane } from "./SessionFlowPane";
import { SessionHeaderBar } from "./SessionHeaderBar";
import { SessionHistoryModal } from "./SessionHistoryModal";
import { SessionInsightsPane } from "./SessionInsightsPane";
import { SessionMaterialsModal } from "./SessionMaterialsModal";
import { SessionOriginalModal } from "./SessionOriginalModal";
import { SessionSidebar } from "./SessionSidebar";
import { sessionFlowErrorKey } from "./session-flow-error";
import {
  canAttachDraftFlow,
  canOfferFlow,
  flowFromOtherSkill,
  type SessionMode,
} from "./session-flow-availability";
import {
  deleteSessionWithFlow,
  startNewSessionWithGuard,
} from "./session-flow-lifecycle";
import { usePromptSession } from "./usePromptSession";
import { usePromptFlow } from "./usePromptFlow";
import { useSessionMaterials } from "./useSessionMaterials";

/** One skill, one free conversation with optional terms and reference cards. */
export function PromptSessionWorkbench(): ReactElement {
  const { t } = useTranslation();
  const engine = useLocalLlamaEngine();
  const materials = useSessionMaterials();
  const localWindow = Math.max(
    engine.config?.contextSize ?? 32768,
    engine.config?.inferKvWindow ?? 0,
  );
  // The flow hook needs the session id, and the session needs to hand its first
  // saved id back to the flow. The ref breaks that order without a second hook.
  const sessionFlowRef = useRef<ReturnType<typeof usePromptFlow> | null>(null);
  /**
   * What the save callback must know before it hands a draft flow to a new
   * session: whose flow it is, which Skill is selected and whether it is still
   * an unattached draft. Refs keep a save that lands after a Skill switch from
   * reading the values of the render it started on.
   */
  const attachGuardRef = useRef({
    ownerSkillId: null as string | null,
    selectedSkillId: "",
    hasDraftFlow: false,
  });
  const session = usePromptSession(
    localWindow,
    engine.status?.kvPoolTokens ?? engine.config?.inferPoolTokens ?? null,
    materials.materialsText,
    materials.materialTokens,
    {
      materialsSnapshot: materials.snapshot,
      restoreMaterials: materials.restore,
      onSessionCreated: (id) => {
        // Another Skill's draft flow must not move into this session.
        const guard = attachGuardRef.current;
        const ownerSkillId = guard.ownerSkillId;
        if (
          !canAttachDraftFlow(
            ownerSkillId,
            guard.selectedSkillId,
            guard.hasDraftFlow,
          )
        ) {
          // The refusal is not silent: the notice says which Skill keeps the
          // draft flow and how to return to it.
          if (ownerSkillId) setAttachBlocked({ ownerSkillId });
          return;
        }
        setAttachBlocked(null);
        // The hook prefers the stored owner; the selected Skill only fills an
        // unowned draft, so a selection change cannot silently re-own a flow.
        void sessionFlowRef.current?.attachToSession(id, guard.selectedSkillId);
      },
    },
  );
  const flow = usePromptFlow(session.activeSessionId);
  useEffect(() => {
    sessionFlowRef.current = flow;
  }, [flow]);
  const [mode, setMode] = useState<SessionMode>("chat");
  /**
   * The draft flow a saved session refused: its owner Skill is not the one the
   * session was saved with. The notice lasts until the user selects that Skill
   * again, which is the way back to the draft.
   */
  const [attachBlocked, setAttachBlocked] = useState<{
    ownerSkillId: string;
  } | null>(null);
  // Selecting the Skill that kept the draft is the action the notice asks for,
  // so the notice ends there; a later switch to another Skill must not revive it.
  useEffect(() => {
    if (attachBlocked && session.selectedSkillId === attachBlocked.ownerSkillId) {
      setAttachBlocked(null);
    }
  }, [attachBlocked, session.selectedSkillId]);
  const [composer, setComposer] = useState("");
  const [showOriginal, setShowOriginal] = useState(false);
  const [showMaterials, setShowMaterials] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const hasFlow = canOfferFlow(flow.template, flow.flow);
  // The stored owner is authoritative; the selection is only compared to it.
  const flowOwnerMismatch = flowFromOtherSkill(
    flow.ownerSkillId,
    session.selectedSkillId,
    flow.flow !== null,
  );
  const flowOwnerName = flow.ownerSkillId
    ? (session.skills.find((skill) => skill.id === flow.ownerSkillId)?.name ??
      flow.ownerSkillId)
    : "";
  // The notice names the Skill that kept the draft; the raw id is the fallback
  // for a Skill that is no longer installed.
  const attachBlockedName = attachBlocked
    ? (session.skills.find((skill) => skill.id === attachBlocked.ownerSkillId)
        ?.name ?? attachBlocked.ownerSkillId)
    : "";
  // The save callback reads these after the fact; keep them current per render.
  useEffect(() => {
    attachGuardRef.current = {
      ownerSkillId: flow.ownerSkillId,
      selectedSkillId: session.selectedSkillId,
      hasDraftFlow: flow.flow !== null && flow.flowId === null,
    };
  }, [flow.flow, flow.flowId, flow.ownerSkillId, session.selectedSkillId]);
  // A flow the user left (another Skill, a removed session) must not keep the
  // workspace on screen; the chat it replaced is still there.
  useEffect(() => {
    if (mode === "flow" && !hasFlow) setMode("chat");
  }, [hasFlow, mode]);
  // The Skill's `flow.json` decides whether the flow surface is offered at all,
  // so it is read for the selected Skill and re-read on every Skill change.
  const loadSkillTemplate = flow.loadTemplate;
  useEffect(() => {
    void loadSkillTemplate(session.selectedSkillId);
  }, [loadSkillTemplate, session.selectedSkillId]);
  const requestSettingsSection = useUIStore(
    (state) => state.requestSettingsSection,
  );
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const localSelected = session.llmModelId === session.localModelId;
  const localRunning = engine.status?.phase === "running";
  const localStarting = engine.status?.phase === "starting" || engine.busy;
  const localBlocked = localSelected && !localRunning;
  const canSend =
    session.canSend(composer) && !session.overBudget && !localBlocked;
  const blockerText = [
    ...(session.llmModelId ? [] : [t("session.blocker.model")]),
    ...(session.selectedSkillId ? [] : [t("session.blocker.skill")]),
    ...(localBlocked ? [t("session.blocker.localEngine")] : []),
    ...(session.overBudget ? [t("session.blocker.budget")] : []),
  ];
  const refreshReferences = materials.refreshReferences;

  // The built-in reference catalog seeds after the first renderer mount, so the
  // mount-time load can return an empty library. Opening the modal is the first
  // moment the user sees the picker, so refresh then.
  useEffect(() => {
    if (showMaterials) void refreshReferences();
  }, [showMaterials, refreshReferences]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ block: "end" });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [session.messages.length, session.running, session.routing]);

  async function send(): Promise<void> {
    if (!canSend) return;
    const text = composer;
    setComposer("");
    await session.sendMessage(text, session.draftAttachments);
  }

  async function transferFlowOwner(): Promise<void> {
    const skill = session.skills.find(
      (candidate) => candidate.id === session.selectedSkillId,
    );
    if (!skill) return;
    const confirmed = await requestConfirmation({
      message: t("session.flow.transferOwnerConfirm", { skill: skill.name }),
      variant: "destructive",
      confirmText: t("session.flow.transferOwner"),
    });
    if (!confirmed) return;
    await flow.transferOwner(skill.id);
  }

  async function removeSession(id: string, title: string): Promise<void> {
    const confirmed = await requestConfirmation({
      message: t("session.deleteSessionMessage", { title }),
      variant: "destructive",
      confirmText: t("common.delete"),
    });
    if (!confirmed) return;
    // The flow row shares the session id and the delete handler removes both in
    // one transaction. The flush keeps a queued edit from recreating the row.
    await deleteSessionWithFlow({
      sessionId: id,
      flushFlow: flow.flush,
      deleteSession: session.deleteSession,
    });
  }

  // Every scope switch leaves the current flow. Flush first: a debounced length,
  // mode or shot-count edit would otherwise be cancelled by the new scope.
  async function openSession(id: string): Promise<void> {
    await flow.flush();
    await session.loadSession(id);
  }

  async function switchSkill(id: string): Promise<void> {
    if (id === session.selectedSkillId) return;
    // Only the flow's stored owner decides whether its steps still runnable;
    // a switch never rewrites the flow or its owner.
    await flow.flush();
    session.selectSkill(id);
  }

  // Installing a skill starts a fresh conversation, so it is a scope switch too.
  async function installSkill(): Promise<void> {
    await flow.flush();
    await session.installSkill();
  }

  // Entering the flow creates it from the Skill template when nothing is stored;
  // leaving it only changes the surface, so drafts and the chat stay where they
  // are. A stored flow always wins over the template, so a read that is still
  // open (or failed) blocks creation: writing now could replace that row.
  function switchMode(next: SessionMode): void {
    if (
      next === "flow" &&
      !flow.flow &&
      flow.template &&
      !flow.loading &&
      !flow.loadFailed
    ) {
      flow.createFromTemplate(flow.template, session.selectedSkillId);
    }
    setMode(next);
  }

  // An unattached draft is the only flow a new session would drop; a saved
  // session keeps its own row, so it starts without asking.
  async function beginNewSession(): Promise<void> {
    await startNewSessionWithGuard({
      activeSessionId: session.activeSessionId,
      draftHasContent: promptFlowHasContent(flow.flow),
      flushFlow: flow.flush,
      confirmDiscard: () =>
        requestConfirmation({
          message: t("session.flow.discardDraft"),
          variant: "destructive",
        }),
      // The draft starts over from its own template, which clears the versions
      // the user confirmed to drop. A draft without a template holds no work.
      discardDraft: () => {
        const template = flow.template ?? flow.flow?.template;
        if (template) {
          flow.createFromTemplate(template, session.selectedSkillId);
        }
      },
      startNewSession: () => session.startNewSession(),
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <SessionHeaderBar
        sessionTitle={session.sessionTitle}
        mode={mode}
        hasFlow={hasFlow}
        skills={session.skills}
        selectedSkillId={session.selectedSkillId}
        llmModelId={session.llmModelId}
        chatModels={session.chatModels}
        contextTokens={session.contextTokens}
        contextTiers={session.contextTiers}
        running={session.running}
        installingSkill={session.installingSkill}
        localEngine={{
          selected: localSelected,
          running: localRunning,
          starting: localStarting,
          phase: engine.status?.phase ?? null,
          error: engine.error,
          poolTokens: engine.status?.kvPoolTokens ?? null,
          poolRequestedTokens: engine.status?.kvPoolRequestedTokens ?? null,
        }}
        onlyLocalModel={session.chatModels.length <= 1}
        blockers={blockerText}
        onModeChange={switchMode}
        onSkillChange={(id) => void switchSkill(id)}
        onModelChange={session.setLlmModelId}
        onContextChange={session.setContextTokens}
        onOpenHistory={() => setShowHistory(true)}
        onInstallSkill={() => void installSkill()}
        onOpenModelSettings={() => requestSettingsSection("ai")}
        onStartLocalEngine={() => void engine.start()}
      />

      {session.contextNotice && (
        <p
          role="status"
          className="border-b border-border bg-amber-500/10 px-4 py-1.5 text-[11px] text-amber-700 dark:text-amber-400"
          data-testid="session-context-notice"
        >
          {session.contextNotice}
        </p>
      )}

      {session.saveError && (
        <p
          role="alert"
          className="border-b border-border bg-destructive/10 px-4 py-1.5 text-[11px] text-destructive"
          data-testid="session-save-error"
        >
          {session.saveError}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <SessionSidebar
          card={session.card}
          materials={materials}
          onViewOriginal={() => setShowOriginal(true)}
          onOpenMaterials={() => setShowMaterials(true)}
        />

        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {flow.error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-destructive/10 px-4 py-1 text-[11px] text-destructive"
              data-testid="session-flow-error"
            >
              <span>
                {flow.loadFailed
                  ? t("session.flow.readFailed")
                  : flow.templateFailed
                    ? t("session.flow.templateInvalid")
                    : t(sessionFlowErrorKey(flow.error, flow.errorCode))}
              </span>
              {flow.loadFailed && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void flow.reset()}
                  data-testid="session-flow-error-reset"
                >
                  {t("session.flow.reset")}
                </Button>
              )}
            </div>
          )}
          {flowOwnerMismatch && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-amber-500/10 px-4 py-1 text-[11px] text-amber-700 dark:text-amber-400"
              data-testid="session-flow-previous-skill"
            >
              <span>
                {t("session.flow.boundTo", { skill: flowOwnerName })} ·{" "}
                {t("session.flow.ownerMismatch")}
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void transferFlowOwner()}
                disabled={!session.selectedSkillId || flow.saving}
                data-testid="session-flow-transfer-owner"
              >
                {t("session.flow.transferOwner")}
              </Button>
            </div>
          )}
          {attachBlockedName !== "" && (
            <p
              role="status"
              className="border-b border-border bg-amber-500/10 px-4 py-1 text-[11px] text-amber-700 dark:text-amber-400"
              data-testid="session-flow-attach-blocked"
            >
              {t("session.flow.attachBlocked", { skill: attachBlockedName })}
            </p>
          )}
          {mode === "flow" && hasFlow ? (
            <SessionFlowPane
              flow={flow}
              session={session}
              materialsText={materials.materialsText}
              flowOwnerMismatch={flowOwnerMismatch}
              onBindOwner={() => void flow.bindOwner(session.selectedSkillId)}
              bindOwnerDisabled={!session.selectedSkillId}
              onFinish={() => setMode("chat")}
              describeImage={session.describeImageFile}
            />
          ) : (
            <SessionChatPane
              session={session}
              composer={composer}
              canSend={canSend}
              blockers={blockerText}
              localBlocked={localBlocked}
              messagesEndRef={messagesEndRef}
              draftAttachments={session.draftAttachments}
              describingAttachmentId={session.describingAttachmentId}
              onComposerChange={setComposer}
              onDescribeAttachment={session.describeAttachment}
              onAddAttachments={session.addAttachmentFiles}
              onRemoveAttachment={session.removeDraftAttachment}
              onAttachmentRoleChange={session.setDraftAttachmentRole}
              onSend={() => void send()}
            />
          )}
        </main>

        <SessionInsightsPane session={session} engine={engine} />
      </div>

      <SessionMaterialsModal
        isOpen={showMaterials}
        onClose={() => setShowMaterials(false)}
        materials={materials}
      />

      <SessionHistoryModal
        isOpen={showHistory}
        onClose={() => setShowHistory(false)}
        session={session}
        onOpenSession={(id) => void openSession(id)}
        onNewSession={() => void beginNewSession()}
        onDeleteSession={(id, title) => void removeSession(id, title)}
      />

      <SessionOriginalModal
        isOpen={showOriginal}
        onClose={() => setShowOriginal(false)}
        prepared={session.prepared}
        card={session.card}
      />
    </div>
  );
}
