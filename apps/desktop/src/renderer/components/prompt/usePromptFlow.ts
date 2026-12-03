import { useCallback, useEffect, useRef, useState } from "react";
import {
  canStartPromptFlowStep,
  createPromptFlow,
  flowNeedsOwnerBinding,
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
  /** Skill the stored flow belongs to, or null when it has no owner yet. */
  ownerSkillId: string | null;
  /**
   * A non-legacy flow without an owner. It must be bound to a Skill before a
   * step may run, so the wrong Skill's method cannot write its steps.
   */
  ownerUnknown: boolean;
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
  /**
   * Which flow instance is on screen for this owner, bumped when the flow is
   * cleared, read or created anew. A step run names it so replacing the flow
   * without changing the owner still ends the run.
   */
  flowEpoch: number;
  /** A read of the current owner is in flight; nothing may be created yet. */
  loading: boolean;
  loadFailed: boolean;
  /** The selected Skill's `flow.json` could not be read; the reason is in `error`. */
  templateFailed: boolean;
  /** The failure's message, as reported by the operation that failed. */
  error: string;
  /**
   * Stable code of the last failure when the IPC reply named one; empty for a
   * failure reported as a bare message. It picks dedicated copy, e.g. the flow
   * ownership conflict, instead of the generic flow error.
   */
  errorCode: string;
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
   * The selected Skill is written as the flow's owner; a blank id records no
   * owner, and the owner-required gate then asks for a binding. Refused while
   * the stored flow cannot be read, like every other write.
   */
  createFromTemplate: (
    template: PromptFlowTemplate,
    ownerSkillId?: string,
  ) => void;
  /**
   * Records the Skill the current flow runs under. The stored flow is replaced
   * by the bound one, which clears the owner-missing state. Edits typed while
   * the binding is open are held and replayed on the bound flow, and saves wait
   * for it, so no write from the pre-bind flow can drop the new owner; a refused
   * bind drops those edits and keeps the conflict. Resolves false when the flow
   * is missing, unreadable, or the binding is refused.
   */
  bindOwner: (skillId: string) => Promise<boolean>;
  /** Explicitly transfers an owned flow to another Skill, preserving history. */
  transferOwner: (skillId: string) => Promise<boolean>;
  /** Reads the flow a Skill declares in its `flow.json`, or null when it has none. */
  loadTemplate: (packId: string) => Promise<PromptFlowTemplate | null>;
  /**
   * Moves the draft flow onto the saved session id the session was given. The
   * expected owner is the flow's stored owner, falling back to the given Skill
   * for an ownerless draft, so the service can refuse a cross-Skill handover.
   * Resolves false when the move found no stored draft or was refused: the
   * target is read instead, so an empty session is never reported as a
   * completed move.
   */
  attachToSession: (
    sessionId: string,
    ownerSkillId?: string,
  ) => Promise<boolean>;
  /** Re-reads the stored flow, keeping drafts the user has not committed yet. */
  reload: () => Promise<void>;
  /** Waits for every queued write, e.g. before the flow's owner is removed. */
  flush: () => Promise<void>;
  /** Drops local state, deletes the stored row and re-reads, so edits made
   * against an older or unreadable read are gone. Deleting the row is the only
   * recovery for a flow this build cannot parse. */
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
  /** Bumped whenever the flow on screen is replaced, so runs of the old one end. */
  const [flowEpoch, setFlowEpoch] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  /** The last error came from the Skill template read, not from a flow operation. */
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
  /**
   * The bind whose reply is still open. Edits and saves wait for it, because a
   * flow written before the binding lands would carry the owner it replaced.
   */
  const bindInFlight = useRef<Promise<void> | null>(null);
  /** Edits typed while a bind was open, replayed on the bound flow. */
  const heldEdits = useRef<Array<(current: PromptFlow) => PromptFlow>>([]);

  const [queue] = useState(
    () =>
      new PromptFlowWriteQueue(
        {
          // Resolved per call: the preload bridge is installed per window.
          saveFlow: (next, owner) =>
            window.api.promptSession.saveFlow(next, owner),
        },
        {
          onError: (message) => {
            setTemplateFailed(false);
            setError(message);
            setErrorCode("");
          },
          onSavingChange: setSaving,
        },
      ),
  );

  const describe = useCallback((cause: unknown): string => {
    return cause instanceof Error ? cause.message : String(cause);
  }, []);

  /**
   * A failed template read is the banner's reason only until another operation
   * reports or clears its own error; a later save or run failure must be named
   * as itself, not as an unreadable Skill flow.
   */
  const reportFlowError = useCallback((message: string, code = "") => {
    setTemplateFailed(false);
    setError(message);
    setErrorCode(code);
  }, []);

  const clearFlowError = useCallback(() => {
    setTemplateFailed(false);
    setError("");
    setErrorCode("");
  }, []);

  /** The template read's own failure keeps `templateFailed` for the banner. */
  const reportTemplateError = useCallback((message: string, code = "") => {
    setTemplateFailed(true);
    setError(message);
    setErrorCode(code);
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
      // Edits typed into the previous owner's flow end with it.
      heldEdits.current = [];
      loadFailedRef.current = false;
      loadErrorRef.current = "";
      setLoadFailed(false);
      setLoading(true);
      setFlowEpoch((current) => current + 1);
      clearFlowError();
      applyFlow(null);
      draftsRef.current = {};
      setDrafts({});
      setStepIdState("");
      setFlowIdState(id);
    },
    [applyFlow, clearFlowError, queue],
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
      setLoading(true);
      /** A newer owner, or a newer read, has taken over while this one ran. */
      const stillWanted = (): boolean =>
        queue.isCurrent(scope) && readRequest.current === read;
      try {
        const reply = await window.api.promptSession.getFlow(id);
        if (!stillWanted()) return;
        setLoading(false);
        if (reply.ok !== true) {
          loadFailedRef.current = true;
          loadErrorRef.current = reply.error.message;
          setLoadFailed(true);
          reportFlowError(reply.error.message, reply.error.code);
          return;
        }
        loadFailedRef.current = false;
        loadErrorRef.current = "";
        setLoadFailed(false);
        // A successful read replaces whatever error the failed one left behind.
        clearFlowError();
        applyFlow(reply.data);
        setStepIdState((current) => initialStepId(reply.data, current));
      } catch (cause) {
        if (!stillWanted()) return;
        setLoading(false);
        const message = describe(cause);
        loadFailedRef.current = true;
        loadErrorRef.current = message;
        setLoadFailed(true);
        reportFlowError(message);
      }
    },
    [applyFlow, clearFlowError, describe, queue, reportFlowError],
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
    reportFlowError(loadErrorRef.current || READ_BLOCKED_MESSAGE);
    return true;
  }, [reportFlowError]);

  const createFromTemplate = useCallback(
    (template: PromptFlowTemplate, ownerSkillId?: string) => {
      if (blockedByRead()) return;
      const created = createPromptFlow(template, ownerSkillId);
      // A read or a save that started before this flow must not clear it.
      queue.bump();
      setLoading(false);
      // The flow on screen is a new instance: a run of the old one has no owner.
      setFlowEpoch((current) => current + 1);
      clearFlowError();
      applyFlow(created);
      draftsRef.current = {};
      setDrafts({});
      setStepIdState(template.steps[0]?.id ?? "");
      queue.persist(created, ownerRef.current, queue.generation());
    },
    [applyFlow, blockedByRead, clearFlowError, queue],
  );

  /**
   * The one path for an edit that a core rule accepts: the rule either returns
   * the next flow or throws the reason to show, and an accepted flow is adopted
   * and written. Nothing is written while the stored row cannot be read.
   */
  const runStepEdit = useCallback(
    (edit: (current: PromptFlow) => PromptFlow) => {
      const current = flowRef.current;
      if (!current || blockedByRead()) return;
      let next: PromptFlow;
      try {
        next = edit(current);
      } catch (cause) {
        reportFlowError(describe(cause));
        return;
      }
      clearFlowError();
      applyFlow(next);
      queue.persist(next, ownerRef.current, queue.generation());
    },
    [applyFlow, blockedByRead, clearFlowError, describe, queue, reportFlowError],
  );

  /**
   * An edit typed while a bind is open is held instead of written: it was
   * computed from the flow before the owner was written, so writing it now would
   * drop the binding. It replays in order on the bound flow once the bind
   * settles, which keeps the edit and the owner.
   */
  const applyStepEdit = useCallback(
    (edit: (current: PromptFlow) => PromptFlow) => {
      if (bindInFlight.current) {
        heldEdits.current.push(edit);
        return;
      }
      runStepEdit(edit);
    },
    [runStepEdit],
  );

  /** Applies the edits held during a bind that recorded its owner. */
  const replayHeldEdits = useCallback(
    (id: string | null, scope: number) => {
      const edits = heldEdits.current;
      heldEdits.current = [];
      if (!queue.isCurrent(scope) || ownerRef.current !== id) return;
      for (const edit of edits) runStepEdit(edit);
    },
    [queue, runStepEdit],
  );

  /**
   * Binding replaces the stored flow with the bound one. It is refused while
   * the stored row cannot be read, because writing a binding would replace a
   * row the user can still recover. While it is open, edits are held and saves
   * wait, so nothing written from the older flow can overwrite the owner.
   */
  const changeOwner = useCallback(
    async (skillId: string, transfer: boolean): Promise<boolean> => {
      const owner = skillId.trim();
      if (!owner) {
        reportFlowError("A non-empty Skill id is required to bind the flow");
        return false;
      }
      // A bind already open owns the row this request would replace.
      const open = bindInFlight.current;
      if (open) await open;
      // A failed read is reported as itself; binding would replace the row.
      if (blockedByRead()) return false;
      if (!flowRef.current) {
        reportFlowError("There is no flow to bind");
        return false;
      }
      const id = ownerRef.current;
      const scope = queue.generation();
      /** Whether the row now carries the new owner, i.e. held edits may replay. */
      let bound = false;
      let release: () => void = () => undefined;
      bindInFlight.current = new Promise<void>((resolve) => {
        release = resolve;
      });
      try {
        // A queued edit belongs to the row this binding replaces, so it lands first.
        await queue.flush();
        const reply = transfer
          ? await window.api.promptSession.transferFlowOwner(
              id,
              owner,
              flowRef.current?.ownerSkillId ?? undefined,
            )
          : await window.api.promptSession.bindFlowOwner(id, owner);
        // A newer owner, or a newer operation, has taken over while this ran.
        if (!queue.isCurrent(scope) || ownerRef.current !== id) return false;
        if (reply.ok !== true) {
          reportFlowError(reply.error.message, reply.error.code);
          return false;
        }
        clearFlowError();
        applyFlow(reply.data);
        setStepIdState((current) => initialStepId(reply.data, current));
        bound = true;
        return true;
      } catch (cause) {
        if (!queue.isCurrent(scope) || ownerRef.current !== id) return false;
        reportFlowError(describe(cause));
        return false;
      } finally {
        bindInFlight.current = null;
        release();
        if (bound) {
          replayHeldEdits(id, scope);
        } else {
          // A refused bind keeps the flow and its conflict: the held edits were
          // computed from the unbound flow, so replaying them would store that
          // flow and replace the conflict notice with an accepted edit.
          heldEdits.current = [];
        }
      }
    },
    [
      applyFlow,
      blockedByRead,
      clearFlowError,
      describe,
      queue,
      replayHeldEdits,
      reportFlowError,
    ],
  );

  const bindOwner = useCallback(
    (skillId: string) => changeOwner(skillId, false),
    [changeOwner],
  );

  const transferOwner = useCallback(
    (skillId: string) => changeOwner(skillId, true),
    [changeOwner],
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
      // A version recorded before the owner lands would be written from the
      // pre-bind flow and could drop the binding.
      const open = bindInFlight.current;
      if (open) await open;
      const current = flowRef.current;
      if (!current || blockedByRead()) return;
      clearFlowError();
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
        reportFlowError(describe(cause));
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
    [applyFlow, blockedByRead, clearFlowError, describe, queue, reportFlowError, stepId, writeDraft],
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
      // The offer and its reason belong to the Skill that was just selected, so
      // an older banner does not outlive the selection.
      clearFlowError();
      if (!id) return null;
      try {
        const reply = await window.api.promptSession.flowTemplate(id);
        // A later Skill selection owns the offer.
        if (templateRequest.current !== token) return null;
        if (reply.ok !== true) {
          reportTemplateError(reply.error.message, reply.error.code);
          return null;
        }
        clearFlowError();
        setSkillTemplate(reply.data);
        return reply.data;
      } catch (cause) {
        if (templateRequest.current === token) {
          reportTemplateError(describe(cause));
        }
        return null;
      }
    },
    [clearFlowError, describe, reportTemplateError],
  );

  /**
   * Hands the draft flow to the session that was just saved. The move reply is
   * authoritative (a session that already stored a flow keeps it), so a moved
   * target is not read a second time. A reply with no flow means nothing moved:
   * the target is read instead and the caller is told, because the local flow is
   * only stored under the draft owner when its write landed.
   */
  const attachToSession = useCallback(
    async (sessionId: string, ownerSkillId?: string): Promise<boolean> => {
      const id = sessionId.trim();
      if (!id) {
        reportFlowError("A saved session id is required to attach the flow");
        return false;
      }
      // A move started before a bind lands would carry the owner it replaced.
      const scope = queue.generation();
      const open = bindInFlight.current;
      if (open) await open;
      // Leaving the draft while the bind or the queued writes landed
      // invalidates the move: the flow on screen now belongs to another owner.
      if (!queue.isCurrent(scope)) return false;
      await queue.flush();
      if (!queue.isCurrent(scope)) return false;
      // Read the owner after the queued writes landed: a save that adopted its
      // stored reply is the flow this move hands over.
      const owner =
        (flowRef.current?.ownerSkillId?.trim() || ownerSkillId?.trim()) ?? "";
      const localFlow = flowRef.current;
      try {
        const reply = owner
          ? await window.api.promptSession.attachFlow(id, owner)
          : await window.api.promptSession.attachFlow(id);
        // A newer owner or flow instance took over while the move was in flight.
        if (!queue.isCurrent(scope) || flowRef.current !== localFlow) return false;
        if (reply.ok !== true) {
          reportFlowError(reply.error.message, reply.error.code);
          return false;
        }
        beginScope(id);
        if (reply.data === null) {
          await loadFlow(id);
          if (localFlow) {
            reportFlowError(`No stored flow was moved to session ${id}`);
          }
          return false;
        }
        clearFlowError();
        applyFlow(reply.data);
        setStepIdState((current) => initialStepId(reply.data, current));
        return true;
      } catch (cause) {
        if (!queue.isCurrent(scope)) return false;
        reportFlowError(describe(cause));
        return false;
      }
    },
    [applyFlow, beginScope, clearFlowError, describe, loadFlow, queue, reportFlowError],
  );

  const reload = useCallback(async () => {
    await loadFlow(ownerRef.current);
  }, [loadFlow]);

  const flush = useCallback(async () => {
    await queue.flush();
  }, [queue]);

  /**
   * The explicit recovery for a flow this build cannot read: the stored row is
   * deleted first (no read or save is allowed to do that), then the owner is
   * read again. A scope switch during the delete leaves the new owner alone.
   */
  const reset = useCallback(async () => {
    const owner = ownerRef.current;
    beginScope(owner);
    const scope = queue.generation();
    try {
      const reply = await window.api.promptSession.deleteFlow(owner);
      if (!queue.isCurrent(scope) || ownerRef.current !== owner) return;
      if (reply.ok !== true) {
        setLoading(false);
        reportFlowError(reply.error.message, reply.error.code);
        return;
      }
    } catch (cause) {
      if (!queue.isCurrent(scope) || ownerRef.current !== owner) return;
      setLoading(false);
      reportFlowError(describe(cause));
      return;
    }
    await loadFlow(owner);
  }, [beginScope, describe, loadFlow, queue, reportFlowError]);

  const ownerSkillId = flow?.ownerSkillId?.trim() || null;
  // The legacy four-stage flow is not one Skill's method, so it needs no owner.
  const ownerUnknown = flow !== null && flowNeedsOwnerBinding(flow);

  return {
    flowId,
    flow,
    ownerSkillId,
    ownerUnknown,
    template: flow?.template ?? skillTemplate,
    stepId,
    step: flow?.template.steps.find((entry) => entry.id === stepId) ?? null,
    draft: drafts[stepId] ?? "",
    versions,
    settings,
    flowEpoch,
    loading,
    loadFailed,
    templateFailed,
    error,
    errorCode,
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
    bindOwner,
    transferOwner,
    loadTemplate,
    attachToSession,
    reload,
    flush,
    reset,
  };
}
