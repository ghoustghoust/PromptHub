import { useCallback, useEffect, useRef, useState } from "react";
import {
  canStartPromptFlowStep,
  createPromptFlow,
  nextPromptFlowStep,
  recordPromptFlowStep,
  skipPromptFlowStep,
  unskipPromptFlowStep,
  type RecordPromptFlowStepResult,
} from "@prompthub/core/prompt-flow";
import type {
  PromptFlow,
  PromptFlowStep,
  PromptFlowStepSettings,
  PromptFlowTemplate,
  PromptFlowVersion,
  PromptScriptRunSnapshot,
} from "@prompthub/shared/types";
import { PromptFlowWriteQueue } from "./prompt-flow-write-queue";

/** Fallback when a write is blocked but no read error text is available. */
const READ_BLOCKED_MESSAGE =
  "The flow could not be read; reload it before saving";

/** A whitespace-only id is an unsaved session, not a stored owner. */
function normalizeFlowId(sessionId: string | null): string | null {
  const id = sessionId?.trim() ?? "";
  return id || null;
}

/** Keeps the selected step when the new flow still has it. */
function initialStepId(flow: PromptFlow | null, current: string): string {
  if (flow && flow.template.steps.some((step) => step.id === current)) {
    return current;
  }
  return flow?.template.steps[0]?.id ?? "";
}

export interface PromptFlowState {
  /** Stored owner this state belongs to: a saved session id, or null for the draft. */
  flowId: string | null;
  /** The stored N-step flow, or null before one exists. */
  flow: PromptFlow | null;
  /**
   * Steps the workspace offers: the flow's own template once it exists, then
   * the Skill-declared template read for the selected Skill.
   */
  template: PromptFlowTemplate | null;
  stepId: string;
  step: PromptFlowStep | null;
  /** Text of the current step only; another step's draft is never shown. */
  draft: string;
  /** One step's versions, newest first, so `[0]` is the latest saved text. */
  versions: (stepId: string) => PromptFlowVersion[];
  settings: (stepId: string) => PromptFlowStepSettings;
  loadFailed: boolean;
  /** The selected Skill's `flow.json` could not be read; the reason is in `error`. */
  templateFailed: boolean;
  error: string;
  saving: boolean;
  /** Selects a step of the current flow; a step the flow lacks is ignored. */
  setStep: (stepId: string) => void;
  setDraft: (text: string) => void;
  /** Replaces one step's draft without selecting it, e.g. a canceled step run. */
  setStepDraft: (stepId: string, text: string) => void;
  loadVersionToDraft: (text: string) => void;
  /**
   * Commits the selected step's text, or `text` when a run produced it. A run
   * names the step it started on so a step switch while it was open cannot
   * write its text into the step the user moved to.
   */
  saveVersion: (
    text?: string,
    run?: PromptScriptRunSnapshot,
    stepId?: string,
  ) => Promise<void>;
  setStepSettings: (stepId: string, patch: PromptFlowStepSettings) => void;
  skipStep: (stepId: string) => void;
  unskipStep: (stepId: string) => void;
  /** The core start gate: a dependency without a version must be skipped first. */
  canRun: (stepId: string) => boolean;
  /** First step still missing or written against an older upstream. */
  nextStep: string | null;
  /**
   * Starts a new flow from a template and stores it under the current owner.
   * Refused while the stored flow cannot be read, like every other write.
   */
  createFromTemplate: (template: PromptFlowTemplate) => void;
  /** Reads the flow a Skill declares in its `flow.json`, or null when it has none. */
  loadTemplate: (packId: string) => Promise<PromptFlowTemplate | null>;
  /**
   * Moves the draft flow onto the saved session id the session was given.
   * Resolves false when the move found no stored draft: the target is read
   * instead, so an empty session is never reported as a completed move.
   */
  attachToSession: (sessionId: string) => Promise<boolean>;
  /** Re-reads the stored flow, keeping drafts the user has not committed yet. */
  reload: () => Promise<void>;
  /** Waits for every queued write, e.g. before the flow's owner is removed. */
  flush: () => Promise<void>;
  /** Drops local state and re-reads, so edits made against an older read are gone. */
  reset: () => Promise<void>;
}

/**
 * The v2 N-step flow of one session. The unsaved session reads and writes the
 * draft owner (`null` here; the service maps it), a saved session its own id.
 *
 * Every read and write names the id the hook showed when it started, so a slow
 * reply for a session the user already left is dropped instead of becoming the
 * current flow. A stored row that cannot be read (`loadFailed`) freezes writes:
 * an empty in-memory flow must never replace a row the user can still recover.
 * Write ordering, the scope token and the `saving` flag live in
 * `PromptFlowWriteQueue`; this hook orchestrates state and reads.
 */
export function usePromptFlow(sessionId: string | null): PromptFlowState {
  const requestedFlowId = normalizeFlowId(sessionId);
  const [flowId, setFlowIdState] = useState<string | null>(requestedFlowId);
  const [flow, setFlow] = useState<PromptFlow | null>(null);
  const [skillTemplate, setSkillTemplate] = useState<PromptFlowTemplate | null>(
    null,
  );
  const [stepId, setStepIdState] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [templateFailed, setTemplateFailed] = useState(false);

  const loaded = useRef(false);
  /** Latest flow, so a write never resurrects an older one. */
  const flowRef = useRef<PromptFlow | null>(null);
  /** Owner the in-memory flow belongs to; reads and writes follow it. */
  const ownerRef = useRef<string | null>(requestedFlowId);
  /** Drafts as typed, so a save in the same tick sees what was just typed. */
  const draftsRef = useRef<Record<string, string>>({});
  /** Read failures are checked from callbacks, so they also live in a ref. */
  const loadFailedRef = useRef(false);
  /** Message of the last failed read, re-surfaced when a write is blocked. */
  const loadErrorRef = useRef("");
  /** Latest `flowTemplate` read, so an older reply cannot offer another Skill's steps. */
  const templateRequest = useRef(0);
  /** Latest read, so a slower reply for the same owner cannot overwrite it. */
  const readRequest = useRef(0);

  const [queue] = useState(
    () =>
      new PromptFlowWriteQueue(
        {
          // Resolved per call: the preload bridge is installed per window.
          saveFlow: (next, owner) =>
            window.api.promptSession.saveFlow(next, owner),
        },
        { onError: setError, onSavingChange: setSaving },
      ),
  );

  const describe = useCallback((cause: unknown): string => {
    return cause instanceof Error ? cause.message : String(cause);
  }, []);

  const applyFlow = useCallback((next: PromptFlow | null) => {
    flowRef.current = next;
    setFlow(next);
  }, []);

  /** Replaces one step's draft, keeping every other step's text. */
  const writeDraft = useCallback((id: string, text: string) => {
    draftsRef.current = { ...draftsRef.current, [id]: text };
    setDrafts(draftsRef.current);
  }, []);

  /**
   * Clears everything that belonged to the flow the hook showed, so the next
   * owner cannot inherit the previous flow's versions, drafts or step. The Skill
   * template is kept: it belongs to the selected Skill, not to one session.
   */
  const beginScope = useCallback(
    (id: string | null) => {
      ownerRef.current = id;
      // An older scope's reads and writes, and any save it left open, end here.
      queue.bump();
      loadFailedRef.current = false;
      loadErrorRef.current = "";
      setLoadFailed(false);
      setError("");
      applyFlow(null);
      draftsRef.current = {};
      setDrafts({});
      setStepIdState("");
      setFlowIdState(id);
    },
    [applyFlow, queue],
  );

  /**
   * The single read path: mount, flow id change, reload and reset all read
   * through it, so they cannot disagree about what an empty or failed read does.
   * Only the latest read of the current owner is applied; a failed read keeps
   * the flow it had (a reload) and freezes writes.
   */
  const loadFlow = useCallback(
    async (id: string | null) => {
      const scope = queue.generation();
      readRequest.current += 1;
      const read = readRequest.current;
      /** A newer owner, or a newer read, has taken over while this one ran. */
      const stillWanted = (): boolean =>
        queue.isCurrent(scope) && readRequest.current === read;
      try {
        const reply = await window.api.promptSession.getFlow(id);
        if (!stillWanted()) return;
        if (reply.ok !== true) {
          loadFailedRef.current = true;
          loadErrorRef.current = reply.error.message;
          setLoadFailed(true);
          setError(reply.error.message);
          return;
        }
        loadFailedRef.current = false;
        loadErrorRef.current = "";
        setLoadFailed(false);
        // A successful read replaces whatever error the failed one left behind.
        setError("");
        applyFlow(reply.data);
        setStepIdState((current) => initialStepId(reply.data, current));
      } catch (cause) {
        if (!stillWanted()) return;
        const message = describe(cause);
        loadFailedRef.current = true;
        loadErrorRef.current = message;
        setLoadFailed(true);
        setError(message);
      }
    },
    [applyFlow, describe, queue],
  );

  // Mount and flow id changes share one path: clear the previous flow's state,
  // then read the new one.
  useEffect(() => {
    if (loaded.current && ownerRef.current === requestedFlowId) return;
    loaded.current = true;
    beginScope(requestedFlowId);
    void loadFlow(requestedFlowId);
  }, [beginScope, loadFlow, requestedFlowId]);

  /** Writes are refused while the stored row could not be read. */
  const blockedByRead = useCallback((): boolean => {
    if (!loadFailedRef.current) return false;
    setError(loadErrorRef.current || READ_BLOCKED_MESSAGE);
    return true;
  }, []);

  const createFromTemplate = useCallback(
    (template: PromptFlowTemplate) => {
      if (blockedByRead()) return;
      const created = createPromptFlow(template);
      // A read or a save that started before this flow must not clear it.
      queue.bump();
      setError("");
      applyFlow(created);
      draftsRef.current = {};
      setDrafts({});
      setStepIdState(template.steps[0]?.id ?? "");
      queue.persist(created, ownerRef.current, queue.generation());
    },
    [applyFlow, blockedByRead, queue],
  );

  /** Edits the selected step's draft, leaving every other step untouched. */
  const setDraft = useCallback(
    (text: string) => {
      if (draftsRef.current[stepId] === text) return;
      writeDraft(stepId, text);
    },
    [stepId, writeDraft],
  );

  /** Replaces one step's draft, whether or not the user is editing that step. */
  const setStepDraft = useCallback(
    (id: string, text: string) => {
      if (draftsRef.current[id] === text) return;
      writeDraft(id, text);
    },
    [writeDraft],
  );

  /** Puts a stored version into the current step's editor without writing one. */
  const loadVersionToDraft = useCallback(
    (text: string) => setDraft(text),
    [setDraft],
  );

  const saveVersion = useCallback(
    async (
      text?: string,
      run?: PromptScriptRunSnapshot,
      targetStepId?: string,
    ) => {
      const current = flowRef.current;
      if (!current || blockedByRead()) return;
      setError("");
      // Capture the owner and the step the save is for: a switch while it is in
      // flight must not let another session's row, or another step's text,
      // become this version.
      const owner = ownerRef.current;
      const scope = queue.generation();
      const savedStep = targetStepId ?? stepId;
      let result: RecordPromptFlowStepResult;
      try {
        result = recordPromptFlowStep(current, {
          stepId: savedStep,
          text: text ?? draftsRef.current[savedStep] ?? "",
          ...(run ? { run } : {}),
        });
      } catch (cause) {
        setError(describe(cause));
        return;
      }
      // The new version is adopted before the write so a settings edit made
      // while the write is open is based on a flow that still has it.
      applyFlow(result.flow);
      const stored = await queue.save(result.flow, owner, scope);
      // A failed or superseded write already reported itself; nothing is adopted.
      if (!stored) return;
      // A local edit during the write keeps its own flow; the reply is older.
      if (flowRef.current === result.flow) applyFlow(stored);
      // The saved text stays in the step it belongs to, even when the user has
      // already moved to another step.
      writeDraft(savedStep, result.version.text);
    },
    [applyFlow, blockedByRead, describe, queue, stepId, writeDraft],
  );

  /**
   * The one path for an edit that a core rule accepts: the rule either returns
   * the next flow or throws the reason to show, and an accepted flow is adopted
   * and written. Nothing is written while the stored row cannot be read.
   */
  const applyStepEdit = useCallback(
    (edit: (current: PromptFlow) => PromptFlow) => {
      const current = flowRef.current;
      if (!current || blockedByRead()) return;
      let next: PromptFlow;
      try {
        next = edit(current);
      } catch (cause) {
        setError(describe(cause));
        return;
      }
      setError("");
      applyFlow(next);
      queue.persist(next, ownerRef.current, queue.generation());
    },
    [applyFlow, blockedByRead, describe, queue],
  );

  const skipStep = useCallback(
    (id: string) => applyStepEdit((current) => skipPromptFlowStep(current, id)),
    [applyStepEdit],
  );

  const unskipStep = useCallback(
    (id: string) =>
      applyStepEdit((current) => unskipPromptFlowStep(current, id)),
    [applyStepEdit],
  );

  /** Writes one step's scene settings, keeping the other steps' settings. */
  const setStepSettings = useCallback(
    (id: string, patch: PromptFlowStepSettings) => {
      applyStepEdit((current) => {
        if (!current.template.steps.some((step) => step.id === id)) {
          throw new Error(`Unknown flow step: ${id}`);
        }
        return {
          ...current,
          settings: {
            ...current.settings,
            [id]: { ...current.settings?.[id], ...patch },
          },
        };
      });
    },
    [applyStepEdit],
  );

  /** Selects a step of the current flow; an unknown step leaves the choice. */
  const setStep = useCallback((id: string) => {
    const current = flowRef.current;
    if (!current) return;
    if (!current.template.steps.some((step) => step.id === id)) return;
    setStepIdState(id);
  }, []);

  const settings = useCallback(
    (id: string): PromptFlowStepSettings =>
      flowRef.current?.settings?.[id] ?? {},
    [],
  );

  const versions = useCallback(
    (id: string): PromptFlowVersion[] => {
      // Stored chains are append-ordered; the card reads the newest at [0].
      const stored = flow?.versions[id] ?? [];
      return [...stored].reverse();
    },
    [flow],
  );

  /** The rule that records a version owns the gate, so both always agree. */
  const canRun = useCallback((id: string): boolean => {
    const current = flowRef.current;
    if (!current) return false;
    return canStartPromptFlowStep(current, id);
  }, []);

  /**
   * Reads the flow a Skill declares. The offer belongs to the Skill that was
   * just selected, so it is dropped at the request: a broken Skill, a Skill
   * without `flow.json` or a reply that never arrives leaves no offer, never the
   * previous Skill's steps. A failed read also reports its reason.
   */
  const loadTemplate = useCallback(
    async (packId: string): Promise<PromptFlowTemplate | null> => {
      const id = packId.trim();
      templateRequest.current += 1;
      const token = templateRequest.current;
      setSkillTemplate(null);
      setTemplateFailed(false);
      if (!id) return null;
      try {
        const reply = await window.api.promptSession.flowTemplate(id);
        // A later Skill selection owns the offer.
        if (templateRequest.current !== token) return null;
        if (reply.ok !== true) {
          setTemplateFailed(true);
          setError(reply.error.message);
          return null;
        }
        setError("");
        setSkillTemplate(reply.data);
        return reply.data;
      } catch (cause) {
        if (templateRequest.current === token) {
          setTemplateFailed(true);
          setError(describe(cause));
        }
        return null;
      }
    },
    [describe],
  );

  /**
   * Hands the draft flow to the session that was just saved. The move reply is
   * authoritative (a session that already stored a flow keeps it), so a moved
   * target is not read a second time. A reply with no flow means nothing moved:
   * the target is read instead and the caller is told, because the local flow is
   * only stored under the draft owner when its write landed.
   */
  const attachToSession = useCallback(
    async (sessionId: string): Promise<boolean> => {
      const id = sessionId.trim();
      if (!id) {
        setError("A saved session id is required to attach the flow");
        return false;
      }
      const localFlow = flowRef.current;
      await queue.flush();
      try {
        const reply = await window.api.promptSession.attachFlow(id);
        if (reply.ok !== true) {
          setError(reply.error.message);
          return false;
        }
        beginScope(id);
        if (reply.data === null) {
          await loadFlow(id);
          if (localFlow) {
            setError(`No stored flow was moved to session ${id}`);
          }
          return false;
        }
        applyFlow(reply.data);
        setStepIdState((current) => initialStepId(reply.data, current));
        return true;
      } catch (cause) {
        setError(describe(cause));
        return false;
      }
    },
    [applyFlow, beginScope, describe, loadFlow, queue],
  );

  const reload = useCallback(async () => {
    await loadFlow(ownerRef.current);
  }, [loadFlow]);

  const flush = useCallback(async () => {
    await queue.flush();
  }, [queue]);

  const reset = useCallback(async () => {
    beginScope(ownerRef.current);
    await loadFlow(ownerRef.current);
  }, [beginScope, loadFlow]);

  return {
    flowId,
    flow,
    template: flow?.template ?? skillTemplate,
    stepId,
    step: flow?.template.steps.find((entry) => entry.id === stepId) ?? null,
    draft: drafts[stepId] ?? "",
    versions,
    settings,
    loadFailed,
    templateFailed,
    error,
    saving,
    setStep,
    setDraft,
    setStepDraft,
    loadVersionToDraft,
    saveVersion,
    setStepSettings,
    skipStep,
    unskipStep,
    canRun,
    nextStep: flow ? nextPromptFlowStep(flow) : null,
    createFromTemplate,
    loadTemplate,
    attachToSession,
    reload,
    flush,
    reset,
  };
}
