import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckIcon,
  ClapperboardIcon,
  DownloadIcon,
  FileTextIcon,
  FolderPlusIcon,
  GaugeIcon,
  HistoryIcon,
  LayersIcon,
  LibraryIcon,
  LoaderCircleIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RouteIcon,
  SaveIcon,
  Settings2Icon,
  SquareIcon,
  Trash2Icon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { AgentConversationMarkdown } from "../agent/AgentConversationMarkdown";
import { promptFlowHasContent } from "@prompthub/core/prompt-flow";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { Select } from "../ui/Select";
import { Textarea } from "../ui/Textarea";
import { requestConfirmation } from "../ui/confirmation";
import { useUIStore } from "../../stores/ui.store";
import { useLocalLlamaEngine } from "../settings/useLocalLlamaEngine";
import { PromptReferencePicker } from "./PromptReferencePicker";
import { PromptTermPicker } from "./PromptTermPicker";
import { SessionFlowWorkspace } from "./SessionFlowWorkspace";
import { SessionModeTabs } from "./SessionModeTabs";
import { sessionFlowErrorKey } from "./session-flow-error";
import {
  canAttachDraftFlow,
  canOfferFlow,
  draftFlowOwnerAfterInstall,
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
import {
  MAX_SESSION_REFERENCES,
  type SessionTermState,
} from "./session-materials";

const TERM_STATE_CLASS: Record<SessionTermState, string> = {
  locked: "border-primary/40 bg-primary/10 text-primary",
  recommended:
    "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  reference: "border-border bg-muted text-muted-foreground",
  excluded: "border-border bg-transparent text-muted-foreground line-through",
};

/** One skill, one free conversation with optional terms and reference cards. */
export function PromptSessionWorkbench() {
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
        if (
          !canAttachDraftFlow(
            guard.ownerSkillId,
            guard.selectedSkillId,
            guard.hasDraftFlow,
          )
        ) {
          return;
        }
        void sessionFlowRef.current?.attachToSession(id);
      },
    },
  );
  const flow = usePromptFlow(session.activeSessionId);
  useEffect(() => {
    sessionFlowRef.current = flow;
  }, [flow]);
  const [mode, setMode] = useState<SessionMode>("chat");
  const hasFlow = canOfferFlow(flow.template, flow.flow);
  // The Skill the flow on screen was opened for. A Skill switch never replaces
  // the flow, so it can be left showing another Skill's steps.
  const [flowOwnerSkillId, setFlowOwnerSkillId] = useState<string | null>(null);
  const flowOfOtherSkill = flowFromOtherSkill(
    flowOwnerSkillId,
    session.selectedSkillId,
    hasFlow,
  );
  // The save callback reads these after the fact; keep them current per render.
  useEffect(() => {
    attachGuardRef.current = {
      ownerSkillId: flowOwnerSkillId,
      selectedSkillId: session.selectedSkillId,
      hasDraftFlow: flow.flow !== null && flow.flowId === null,
    };
  }, [flow.flow, flow.flowId, flowOwnerSkillId, session.selectedSkillId]);
  // A flow the user left (another Skill, a removed session) must not keep the
  // workspace on screen; the chat it replaced is still there.
  useEffect(() => {
    if (mode === "flow" && !hasFlow) setMode("chat");
  }, [hasFlow, mode]);
  // An owner only names a flow that is still on screen; its disappearance
  // (a removed session, a read that found nothing) ends the notice with it.
  useEffect(() => {
    if (!flow.flow) setFlowOwnerSkillId(null);
  }, [flow.flow]);
  // Returning to the Skill the flow belongs to ends the notice: the flow is
  // that Skill's own again, so its steps may run on its instructions.
  useEffect(() => {
    if (flowOwnerSkillId === session.selectedSkillId) {
      setFlowOwnerSkillId(null);
    }
  }, [flowOwnerSkillId, session.selectedSkillId]);
  // The Skill's `flow.json` decides whether the flow surface is offered at all,
  // so it is read for the selected Skill and re-read on every Skill change.
  const loadSkillTemplate = flow.loadTemplate;
  useEffect(() => {
    void loadSkillTemplate(session.selectedSkillId);
  }, [loadSkillTemplate, session.selectedSkillId]);
  const requestSettingsSection = useUIStore(
    (state) => state.requestSettingsSection,
  );
  const [composer, setComposer] = useState("");
  const [showOriginal, setShowOriginal] = useState(false);
  const [showMaterials, setShowMaterials] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [materialTab, setMaterialTab] = useState<"terms" | "references">(
    "terms",
  );
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const localSelected = session.llmModelId === session.localModelId;
  const localRunning = engine.status?.phase === "running";
  const localStarting = engine.status?.phase === "starting" || engine.busy;
  const localBlocked = localSelected && !localRunning;
  const canSend =
    session.canSend(composer) && !session.overBudget && !localBlocked;
  const localStatusLabel = localRunning
    ? t("session.localEngine.running")
    : localStarting
      ? t("session.localEngine.starting")
      : engine.status?.phase === "error"
        ? t("session.localEngine.error")
        : t("session.localEngine.stopped");
  const blockerText = [
    ...(session.llmModelId ? [] : [t("session.blocker.model")]),
    ...(session.selectedSkillId ? [] : [t("session.blocker.skill")]),
    ...(localBlocked ? [t("session.blocker.localEngine")] : []),
    ...(session.overBudget ? [t("session.blocker.budget")] : []),
  ];
  const activeTerms = materials.terms.filter(
    (term) => term.state !== "excluded",
  );
  const budgetUsed = Math.max(
    0,
    session.budget.total - session.budget.outputReserve,
  );
  const budgetPct = Math.min(
    100,
    Math.round((session.budget.total / session.budget.contextTokens) * 100),
  );
  const budgetFree = Math.max(
    0,
    session.budget.contextTokens - session.budget.total,
  );
  const streamFirst =
    session.firstTokenMs !== null
      ? `${(session.firstTokenMs / 1000).toFixed(2)}s`
      : "—";
  const streamSpeed = session.streamStats?.tokensPerSecond
    ? session.streamStats.tokensPerSecond.toFixed(1)
    : "—";
  const streamOutput = session.streamStats?.completionTokens ?? "—";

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
    await session.sendMessage(text);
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
    // Only an unsaved conversation keeps its flow across a Skill switch: the flow
    // is owned by the draft, not by the session id the new Skill starts without.
    const keepsDraftFlow = flow.flow !== null && session.activeSessionId === null;
    await flow.flush();
    const previousSkillId = session.selectedSkillId;
    session.selectSkill(id);
    if (!keepsDraftFlow) {
      setFlowOwnerSkillId(null);
      return;
    }
    // The kept flow still belongs to the Skill it was written with; the notice
    // says so instead of quietly rebuilding the flow from the new template. The
    // owner is armed once, so a later switch names the flow's Skill and not the
    // one it just left.
    setFlowOwnerSkillId((current) => current ?? previousSkillId);
  }

  // Installing a skill starts a fresh conversation, so it is a scope switch too.
  // A kept draft flow still belongs to the Skill the user just left, and the
  // notice says so instead of quietly rebuilding it from the new template.
  async function installSkill(): Promise<void> {
    const previousSkillId = session.selectedSkillId;
    const draftFlowKept = flow.flow !== null && flow.flowId === null;
    await flow.flush();
    await session.installSkill();
    setFlowOwnerSkillId(draftFlowOwnerAfterInstall(draftFlowKept, previousSkillId));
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
      flow.createFromTemplate(flow.template);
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
        if (template) flow.createFromTemplate(template);
      },
      startNewSession: () => {
        // A fresh conversation has no previous Skill's flow to explain.
        setFlowOwnerSkillId(null);
        session.startNewSession();
      },
    });
  }

  async function commitRename(id: string): Promise<void> {
    if (!renameValue.trim()) return;
    if (await session.renameSession(id, renameValue)) {
      setRenamingId(null);
      setRenameValue("");
    }
  }

  const historyMatches = session.history.filter((entry) => {
    const query = historyQuery.trim().toLowerCase();
    if (!query) return true;
    const skillName =
      session.skills.find((skill) => skill.id === entry.skillPackId)?.name ??
      entry.skillPackId;
    return (
      entry.title.toLowerCase().includes(query) ||
      skillName.toLowerCase().includes(query)
    );
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <ClapperboardIcon
            className="h-5 w-5 shrink-0 text-primary"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold">
              {t("session.title")}
            </h1>
            <p className="truncate text-[11px] text-muted-foreground">
              {session.sessionTitle || t("session.skillFlowHint")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SessionModeTabs
            mode={mode}
            hasFlow={hasFlow}
            onModeChange={switchMode}
          />
          <Select
            value={session.selectedSkillId}
            onChange={(id) => void switchSkill(id)}
            options={session.skills.map((skill) => ({
              value: skill.id,
              label: skill.name,
            }))}
            placeholder={t("session.noSkill")}
            ariaLabel={t("session.skill")}
            presentation="compact"
            disabled={
              session.running || session.skills.length === 0 || mode === "flow"
            }
          />
          <Select
            value={session.llmModelId}
            onChange={session.setLlmModelId}
            options={session.chatModels.map((model) => ({
              value: model.id,
              label: model.name || model.model,
            }))}
            placeholder={t("session.noModel")}
            ariaLabel={t("session.model")}
            presentation="compact"
            disabled={session.running}
          />
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("session.historyTitle")}
            title={t("session.historyTitle")}
            onClick={() => {
              setHistoryQuery("");
              setRenamingId(null);
              setRenameValue("");
              setShowHistory(true);
            }}
            data-testid="session-history-open"
          >
            <HistoryIcon className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("session.installSkill")}
            title={t("session.installSkill")}
            onClick={() => void installSkill()}
            disabled={
              session.installingSkill || session.running || mode === "flow"
            }
            data-testid="session-install-skill"
          >
            {session.installingSkill ? (
              <LoaderCircleIcon
                className="h-3.5 w-3.5 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <FolderPlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("session.modelSettings")}
            title={t("session.modelSettings")}
            onClick={() => requestSettingsSection("ai")}
            data-testid="session-model-settings"
          >
            <Settings2Icon className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {session.running && (
            <Button
              size="sm"
              variant="secondary"
              disabled
              data-testid="session-stop"
            >
              <SquareIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t("session.thinking")}
            </Button>
          )}
        </div>
      </header>

      {localSelected && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/20 px-4 py-1.5 text-[11px]">
          <span className="font-medium">{t("session.localEngine.label")}</span>
          <span
            className={
              localRunning
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-amber-700 dark:text-amber-400"
            }
            data-testid="session-local-engine-status"
          >
            {localStatusLabel}
          </span>
          {!localRunning && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void engine.start()}
              disabled={localStarting}
              data-testid="session-local-engine-start"
            >
              {localStarting ? (
                <LoaderCircleIcon
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <PlayIcon className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {t("session.localEngine.start")}
            </Button>
          )}
          {engine.status?.kvPoolTokens && (
            <span
              className="text-muted-foreground"
              data-testid="session-kv-pool"
            >
              {t("session.kvPool", {
                pool: engine.status.kvPoolTokens,
                requested:
                  engine.status.kvPoolRequestedTokens ??
                  engine.status.kvPoolTokens,
              })}
            </span>
          )}
          {engine.error && (
            <span
              className="text-destructive"
              data-testid="session-local-engine-error"
            >
              {engine.error}
            </span>
          )}
          {session.chatModels.length <= 1 && (
            <span className="text-muted-foreground">
              {t("session.onlyLocalModel")}
            </span>
          )}
        </div>
      )}

      {blockerText.length > 0 && (
        <p className="border-b border-border bg-amber-500/10 px-4 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">
          {blockerText.join(" · ")}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="shrink-0 space-y-3 overflow-y-auto border-b border-border bg-muted/5 p-3 lg:w-[280px] lg:border-b-0 lg:border-r">
          <section className="rounded-xl border border-border/70 bg-card p-3 shadow-sm">
            <div className="flex items-start gap-2.5">
              <span className="rounded-lg bg-primary/10 p-2 text-primary">
                <LibraryIcon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  {t("session.skillCard")}
                </p>
                <p className="truncate text-sm font-semibold">
                  {session.card?.name ?? t("session.noSkill")}
                </p>
              </div>
            </div>
            {session.card ? (
              <>
                <p className="mt-2.5 max-h-24 overflow-y-auto pr-1 text-[11px] leading-relaxed text-muted-foreground">
                  {session.card.description}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    {t("session.skillFiles", {
                      count: session.card.files.length,
                      tokens: session.card.totalTokens,
                    })}
                  </span>
                </div>
                <Button
                  className="mt-3 w-full"
                  size="sm"
                  variant="secondary"
                  onClick={() => setShowOriginal(true)}
                  data-testid="session-view-original"
                >
                  <FileTextIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("session.viewOriginal")}
                </Button>
              </>
            ) : (
              <p className="mt-2 text-[11px] text-muted-foreground">
                {t("session.noSkill")}
              </p>
            )}
          </section>

          <section
            className="rounded-xl border border-border/70 bg-card p-3 shadow-sm"
            data-testid="session-materials"
          >
            <div className="flex items-start gap-2.5">
              <span className="rounded-lg bg-primary/10 p-2 text-primary">
                <LayersIcon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  {t("session.materials.title")}
                </p>
                <p className="truncate text-sm font-semibold">
                  {t("session.materials.summaryCount", {
                    terms: materials.usableTermCount,
                    cards: materials.referenceIds.length,
                    max: MAX_SESSION_REFERENCES,
                  })}
                </p>
              </div>
            </div>
            {activeTerms.length === 0 && materials.referenceIds.length === 0 ? (
              <p className="mt-2.5 text-[11px] leading-relaxed text-muted-foreground">
                {t("session.materials.empty")}
              </p>
            ) : (
              <div className="mt-2.5 max-h-28 space-y-1 overflow-y-auto pr-1">
                {activeTerms.map((term) => {
                  const state = term.state ?? "recommended";
                  return (
                    <span
                      key={term.id}
                      className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] ${TERM_STATE_CLASS[state]}`}
                      data-testid={`session-material-term-${term.id}`}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {term.template?.trim() || term.en}
                      </span>
                      <button
                        type="button"
                        aria-label={`${t("session.materials.removeTerm")} ${term.en}`}
                        onClick={() => materials.removeTerm(term.id)}
                        className="shrink-0 opacity-70 hover:opacity-100"
                      >
                        <XIcon className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  );
                })}
                {materials.selectedReferences.map((item) => (
                  <span
                    key={item.id}
                    className="flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-1 text-[11px] text-primary"
                    data-testid={`session-material-reference-${item.id}`}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {item.nameZh}
                    </span>
                    <button
                      type="button"
                      aria-label={`${t("session.materials.removeReference")} ${item.nameZh}`}
                      onClick={() => materials.toggleReference(item.id)}
                      className="shrink-0 opacity-70 hover:opacity-100"
                    >
                      <XIcon className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <Button
              className="mt-3 w-full"
              size="sm"
              variant="secondary"
              onClick={() => setShowMaterials(true)}
              data-testid="session-open-materials"
            >
              <LayersIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t("session.materials.open")}
            </Button>
            {materials.error && (
              <p
                className="mt-2 text-[11px] text-destructive"
                data-testid="session-materials-error"
              >
                {materials.error}
              </p>
            )}
          </section>
        </aside>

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
                    : t(sessionFlowErrorKey(flow.error))}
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
          {flowOfOtherSkill && (
            <p
              role="status"
              className="border-b border-border bg-amber-500/10 px-4 py-1 text-[11px] text-amber-700 dark:text-amber-400"
              data-testid="session-flow-previous-skill"
            >
              {t("session.flow.previousSkill")}
            </p>
          )}
          {mode === "flow" && hasFlow ? (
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
              flowOwnerMismatch={flowOfOtherSkill}
              sessionError={session.prepareError}
              materialsText={materials.materialsText}
              contextTokens={session.budget.contextTokens}
              prepareSkill={(userMessage) =>
                session.prepareForStage(userMessage)
              }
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
                if (flow.template) flow.createFromTemplate(flow.template);
              }}
              onReset={() => void flow.reset()}
              onFinish={() => setMode("chat")}
            />
          ) : (
            <>
              <div
                className="min-h-0 flex-1 overflow-y-auto p-4"
                data-testid="session-messages"
              >
                {session.plan && (
                  <div
                    className="mx-auto mb-3 max-w-3xl rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-[11px] text-primary"
                    data-testid="session-skill-plan"
                  >
                    {session.plan}
                  </div>
                )}
                {session.messages.length === 0 ? (
                  <div className="mx-auto max-w-2xl rounded-lg border border-dashed border-border/60 p-6 text-center">
                    <p className="text-sm font-medium">
                      {t("session.emptyChat")}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {t("session.emptyChatHint")}
                    </p>
                  </div>
                ) : (
                  <div className="mx-auto max-w-3xl space-y-3">
                    {session.messages.map((message) => (
                      <div
                        key={message.id}
                        className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
                        data-testid={`session-message-${message.role}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                            message.role === "user"
                              ? "whitespace-pre-wrap bg-primary text-primary-foreground"
                              : "border border-border/60 bg-muted/20"
                          }`}
                        >
                          {message.role === "user" ? (
                            <span data-testid="session-message-text">
                              {message.text}
                            </span>
                          ) : (
                            <div
                              data-testid="session-message-text"
                              className="min-w-0"
                            >
                              <AgentConversationMarkdown
                                content={message.text}
                              />
                            </div>
                          )}
                          {message.role === "assistant" &&
                            session.truncatedMessageIds[message.id] && (
                              <div
                                className="mt-2 flex flex-wrap items-center gap-2"
                                data-testid="session-truncated"
                              >
                                <span className="text-[10px] text-amber-700 dark:text-amber-400">
                                  {t("session.truncated")}
                                </span>
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 px-2 py-1 text-[10px] text-amber-700 transition-colors hover:bg-amber-500/10 disabled:opacity-60 dark:text-amber-400"
                                  onClick={() =>
                                    void session.sendMessage(
                                      t("session.continuePrompt"),
                                    )
                                  }
                                  disabled={
                                    session.running ||
                                    session.overBudget ||
                                    localBlocked
                                  }
                                  data-testid="session-continue"
                                >
                                  <PlayIcon
                                    className="h-3 w-3"
                                    aria-hidden="true"
                                  />
                                  {t("session.continue")}
                                </button>
                              </div>
                            )}
                          {message.role === "assistant" &&
                            message.text.trim() && (
                              <div className="mt-2 flex justify-end">
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 text-[10px] text-muted-foreground transition-colors hover:bg-muted disabled:opacity-60"
                                  onClick={() =>
                                    void session.saveMessageAsPrompt(message)
                                  }
                                  disabled={
                                    session.savingMessageId === message.id ||
                                    Boolean(session.savedPromptIds[message.id])
                                  }
                                  data-testid="session-save-message"
                                >
                                  {session.savedPromptIds[message.id] ? (
                                    <CheckIcon
                                      className="h-3 w-3 text-emerald-600 dark:text-emerald-400"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <SaveIcon
                                      className="h-3 w-3"
                                      aria-hidden="true"
                                    />
                                  )}
                                  {session.savedPromptIds[message.id]
                                    ? t("session.saved")
                                    : session.savingMessageId === message.id
                                      ? t("session.saving")
                                      : t("session.saveToPrompt")}
                                </button>
                              </div>
                            )}
                        </div>
                      </div>
                    ))}
                    {(session.running || session.routing) && (
                      <p
                        className="text-[11px] text-muted-foreground"
                        data-testid="session-thinking"
                      >
                        {session.routing
                          ? t("session.routing")
                          : t("session.thinking")}
                      </p>
                    )}
                    <div ref={messagesEndRef} />
                  </div>
                )}
              </div>

              <div className="border-t border-border p-3">
                {session.error && (
                  <p
                    className="mb-2 text-xs text-destructive"
                    data-testid="session-error"
                  >
                    {session.error}
                  </p>
                )}
                <div className="mx-auto flex w-full max-w-3xl items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Textarea
                      value={composer}
                      onChange={(event) => setComposer(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          void send();
                        }
                      }}
                      placeholder={t("session.composerPlaceholder")}
                      rows={2}
                      disabled={session.running}
                      data-testid="session-composer"
                    />
                  </div>
                  <Button
                    size="sm"
                    onClick={() => void send()}
                    disabled={!canSend}
                    title={blockerText.join(" · ") || undefined}
                    data-testid="session-send"
                  >
                    <PlayIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("session.send")}
                  </Button>
                </div>
              </div>
            </>
          )}
        </main>

        <aside className="shrink-0 space-y-3 overflow-y-auto border-t border-border bg-muted/5 p-3 lg:w-[340px] lg:border-l lg:border-t-0">
          <section
            className="rounded-xl border border-border/70 bg-card p-3 shadow-sm"
            data-testid="session-budget"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <GaugeIcon
                  className="h-3.5 w-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
                {t("session.budgetTitle")}
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  session.overBudget
                    ? "bg-destructive/10 text-destructive"
                    : "bg-primary/10 text-primary"
                }`}
              >
                {session.overBudget
                  ? t("session.budgetOverBadge")
                  : `${budgetPct}%`}
              </span>
            </div>
            <div className="mt-3 flex items-baseline gap-1">
              <span className="text-xl font-semibold tabular-nums">
                {budgetUsed}
              </span>
              <span className="text-[11px] text-muted-foreground">
                / {session.budget.contextTokens} tokens
              </span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full ${
                  session.overBudget
                    ? "bg-destructive"
                    : budgetPct > 85
                      ? "bg-amber-500"
                      : "bg-primary"
                }`}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-1.5 text-[11px]">
              <div className="rounded-lg bg-muted/30 px-2 py-1.5">
                <dt className="text-[10px] text-muted-foreground">
                  {t("session.budgetPrompt")}
                </dt>
                <dd className="font-medium tabular-nums">{budgetUsed}</dd>
              </div>
              <div className="rounded-lg bg-muted/30 px-2 py-1.5">
                <dt className="text-[10px] text-muted-foreground">
                  {t("session.budgetReserve")}
                </dt>
                <dd className="font-medium tabular-nums">
                  {session.budget.outputReserve}
                </dd>
              </div>
              <div className="rounded-lg bg-muted/30 px-2 py-1.5">
                <dt className="text-[10px] text-muted-foreground">
                  {t("session.budgetFree")}
                </dt>
                <dd
                  className={`font-medium tabular-nums ${session.overBudget ? "text-destructive" : ""}`}
                >
                  {budgetFree}
                </dd>
              </div>
            </dl>
            <p className="mt-1.5 text-[10px] text-muted-foreground">
              {t("session.budgetComposition", {
                skill: session.budget.skillTokens,
                materials: session.budget.materialTokens,
                chat: session.budget.messageTokens,
              })}
            </p>
            {session.budget.hostKvActive && (
              <p
                className="mt-2 text-[11px] text-amber-700 dark:text-amber-400"
                data-testid="session-host-kv"
              >
                {t("session.hostKv", {
                  prompt: budgetUsed,
                  pool: session.budget.fastPoolTokens ?? 0,
                })}
              </p>
            )}
            {engine.status?.kvPoolDegraded && (
              <p
                className="mt-2 text-[11px] text-amber-700 dark:text-amber-400"
                data-testid="session-kv-degraded"
              >
                {t("session.kvPoolDegraded", {
                  pool: engine.status.kvPoolTokens ?? 0,
                  requested: engine.status.kvPoolRequestedTokens ?? 0,
                })}
              </p>
            )}
            {session.overBudget && (
              <p className="mt-2 text-[11px] text-destructive">
                {t("session.budgetOver")}
              </p>
            )}
          </section>

          <section
            className="rounded-xl border border-border/70 bg-card p-3 shadow-sm"
            data-testid="session-skill-route"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <RouteIcon
                  className="h-3.5 w-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
                {t("session.routeTitle")}
              </div>
              {session.prepared && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    session.routeSource === "model"
                      ? "bg-primary/10 text-primary"
                      : "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                  }`}
                >
                  {session.routeSource === "model"
                    ? t("session.routeSourceModel")
                    : t("session.routeSourceFallback")}
                </span>
              )}
            </div>
            {session.prepared ? (
              <>
                <div className="mt-2 flex items-center gap-2 rounded-lg bg-muted/30 px-2 py-1.5">
                  <FileTextIcon
                    className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate text-[11px]">
                    {session.skillFile?.path ?? ""}
                  </span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">
                    {session.budget.skillTokens}
                  </span>
                </div>
                {session.routeSource === "fallback" && (
                  <p className="mt-1.5 text-[11px] text-amber-700 dark:text-amber-400">
                    {session.skillWarnings.join(" · ")}
                  </p>
                )}
              </>
            ) : (
              <p className="mt-2 text-[11px] text-muted-foreground">
                {t("session.routeEmpty")}
              </p>
            )}
          </section>

          <section
            className="rounded-xl border border-border/70 bg-card p-3 shadow-sm"
            data-testid="session-stream-stats"
          >
            <div className="flex items-center gap-1.5 text-xs font-medium">
              <ZapIcon
                className="h-3.5 w-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              {t("session.streamTitle")}
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-1.5 text-[11px]">
              <div>
                <dt className="text-[10px] text-muted-foreground">
                  {t("session.streamFirstToken")}
                </dt>
                <dd className="font-medium tabular-nums">{streamFirst}</dd>
              </div>
              <div>
                <dt className="text-[10px] text-muted-foreground">
                  {t("session.tokensPerSecond")}
                </dt>
                <dd className="font-medium tabular-nums">{streamSpeed}</dd>
              </div>
              <div>
                <dt className="text-[10px] text-muted-foreground">
                  {t("session.outputTokens")}
                </dt>
                <dd className="font-medium tabular-nums">{streamOutput}</dd>
              </div>
            </dl>
            {session.running && (
              <p className="mt-2 text-[11px] text-muted-foreground">
                {t("session.generating")}
              </p>
            )}
          </section>
        </aside>
      </div>

      <Modal
        isOpen={showMaterials}
        onClose={() => setShowMaterials(false)}
        title={t("session.materials.title")}
        subtitle={t("session.materials.subtitle")}
        size="fullscreen"
        contentClassName="min-h-0 overflow-hidden p-3"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="text-[11px] text-muted-foreground"
              data-testid="session-material-token-count"
            >
              {t("session.materials.summary", {
                tokens: materials.materialTokens,
              })}
            </span>
            <Button size="sm" onClick={() => setShowMaterials(false)}>
              {t("session.materials.done")}
            </Button>
          </div>
        }
      >
        <div className="flex h-full min-h-0 flex-col gap-3">
          <div
            className="flex shrink-0 items-center gap-1"
            role="tablist"
            aria-label={t("session.materials.title")}
          >
            {(
              [
                ["terms", "session.materials.termsTab"],
                ["references", "session.materials.referencesTab"],
              ] as const
            ).map(([value, labelKey]) => {
              const active = materialTab === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMaterialTab(value)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                  data-testid={`session-material-tab-${value}`}
                >
                  {t(labelKey)}
                  <span className="ml-1.5 tabular-nums opacity-70">
                    {value === "terms"
                      ? materials.usableTermCount
                      : materials.referenceIds.length}
                  </span>
                </button>
              );
            })}
          </div>
          {materials.error && (
            <p className="shrink-0 text-[11px] text-destructive">
              {materials.error}
            </p>
          )}
          <div className="min-h-0 flex-1">
            {materialTab === "terms" ? (
              <PromptTermPicker
                series={materials.series}
                seriesOptions={materials.seriesOptions}
                selectedTerms={materials.terms}
                onSeriesChange={materials.setSeries}
                onAdd={materials.addTerm}
                onRemove={materials.removeTerm}
                onStateChange={materials.setTermState}
                onClear={materials.clearTerms}
              />
            ) : (
              <div className="h-full space-y-2 overflow-y-auto">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void materials.importReferences()}
                    disabled={materials.importingReferences}
                    data-testid="session-import-references"
                  >
                    {materials.importingReferences ? (
                      <LoaderCircleIcon
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <FolderPlusIcon
                        className="h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                    )}
                    {materials.importingReferences
                      ? t("session.importingReferences")
                      : t("session.importReferences")}
                  </Button>
                  {materials.referenceImportNote && (
                    <span className="text-[11px] text-muted-foreground">
                      {materials.referenceImportNote}
                    </span>
                  )}
                </div>
                <PromptReferencePicker
                  items={materials.referenceItems}
                  selectedIds={materials.referenceIds}
                  referenceTokens={materials.referenceTokens}
                  onToggle={materials.toggleReference}
                />
              </div>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={showHistory}
        onClose={() => setShowHistory(false)}
        title={t("session.historyTitle")}
        size="lg"
        headerActions={
          <Button
            size="sm"
            onClick={() => {
              // Close the history list first so the discard question is not
              // stacked on top of another dialog.
              setShowHistory(false);
              void beginNewSession();
            }}
            data-testid="session-new"
          >
            <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {t("session.newSession")}
          </Button>
        }
      >
        <div className="space-y-2" data-testid="session-history">
          <Input
            value={historyQuery}
            onChange={(event) => setHistoryQuery(event.target.value)}
            placeholder={t("session.searchSessions")}
            aria-label={t("session.searchSessions")}
            variant="outlined"
          />
          {session.historyLoading && (
            <p className="text-[11px] text-muted-foreground">
              {t("common.loading")}
            </p>
          )}
          {session.historyError && (
            <p className="text-[11px] text-destructive">
              {session.historyError}
            </p>
          )}
          {session.historyNotice && (
            <p className="text-[11px] text-muted-foreground">
              {session.historyNotice}
            </p>
          )}
          {session.history.length === 0 && !session.historyLoading ? (
            <p className="text-[11px] text-muted-foreground">
              {t("session.historyEmpty")}
            </p>
          ) : historyMatches.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              {t("session.noHistoryMatch")}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {historyMatches.map((entry) => {
                const skillName =
                  session.skills.find((skill) => skill.id === entry.skillPackId)
                    ?.name ?? entry.skillPackId;
                const active = entry.id === session.activeSessionId;
                const renaming = renamingId === entry.id;
                return (
                  <li
                    key={entry.id}
                    className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 ${
                      active
                        ? "border-primary/50 bg-primary/5"
                        : "border-border/70"
                    }`}
                  >
                    {renaming ? (
                      <div className="flex min-w-0 flex-1 items-center gap-1">
                        <Input
                          value={renameValue}
                          onChange={(event) =>
                            setRenameValue(event.target.value)
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Enter")
                              void commitRename(entry.id);
                            if (event.key === "Escape") setRenamingId(null);
                          }}
                          aria-label={t("session.renameSession")}
                          className="min-w-0 flex-1 text-xs"
                          autoFocus
                          data-testid="session-rename-input"
                        />
                        <button
                          type="button"
                          className="rounded p-1 text-primary hover:bg-primary/10"
                          aria-label={t("common.save")}
                          onClick={() => void commitRename(entry.id)}
                        >
                          <CheckIcon
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        </button>
                        <button
                          type="button"
                          className="rounded p-1 text-muted-foreground hover:bg-muted"
                          aria-label={t("common.cancel")}
                          onClick={() => setRenamingId(null)}
                        >
                          <XIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left"
                        onClick={() => {
                          void openSession(entry.id);
                          setShowHistory(false);
                        }}
                      >
                        <p className="truncate text-xs font-medium">
                          {entry.title}
                        </p>
                        <p className="truncate text-[10px] text-muted-foreground">
                          {skillName} ·{" "}
                          {t("session.messageCount", {
                            count: entry.messageCount,
                          })}{" "}
                          · {new Date(entry.updatedAt).toLocaleString()}
                        </p>
                      </button>
                    )}
                    {!renaming && (
                      <>
                        <button
                          type="button"
                          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                          aria-label={t("session.renameSession")}
                          onClick={() => {
                            setRenamingId(entry.id);
                            setRenameValue(entry.title);
                          }}
                          data-testid={`session-rename-${entry.id}`}
                        >
                          <PencilIcon
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        </button>
                        <button
                          type="button"
                          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                          aria-label={t("session.exportSession")}
                          onClick={() => void session.exportSession(entry.id)}
                          data-testid={`session-export-${entry.id}`}
                        >
                          <DownloadIcon
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        </button>
                        <button
                          type="button"
                          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          aria-label={t("session.deleteSessionTitle")}
                          onClick={() =>
                            void removeSession(entry.id, entry.title)
                          }
                          data-testid={`session-delete-${entry.id}`}
                        >
                          <Trash2Icon
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={showOriginal}
        onClose={() => setShowOriginal(false)}
        title={t("session.viewOriginal")}
        size="lg"
      >
        <div
          className="max-h-[70vh] overflow-y-auto"
          data-testid="session-original"
        >
          {session.prepared ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">
              {session.prepared.content}
            </pre>
          ) : (
            <ul className="space-y-1 text-[11px]">
              {(session.card?.files ?? []).map((file) => (
                <li key={file.path} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{file.path}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {file.tokens}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>
    </div>
  );
}
