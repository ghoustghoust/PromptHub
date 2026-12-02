import { useCallback, useEffect, useRef, useState } from "react";
import {
  createPromptFlow,
  currentPromptFlowVersion,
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
  versions: (stepId: string) => PromptFlowVersion[];
  settings: (stepId: string) => PromptFlowStepSettings;
  loadFailed: boolean;
  error: string;
  saving: boolean;
  setStep: (stepId: string) => void;
  setDraft: (text: string) => void;
  loadVersionToDraft: (text: string) => void;
  /** Commits the current step's text, or `text` when a run produced it. */
  saveVersion: (text?: string, run?: PromptScriptRunSnapshot) => Promise<void>;
  setStepSettings: (stepId: string, patch: PromptFlowStepSettings) => void;
  skipStep: (stepId: string) => void;
  unskipStep: (stepId: string) => void;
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
  /** Moves the draft flow onto the saved session id the session was given. */
  attachToSession: (sessionId: string) => Promise<boolean>;
  /** Re-reads the stored flow, keeping drafts the user has not committed yet. */
  reload: () => Promise<void>;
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
 */
export function usePromptFlow(sessionId: string | null): PromptFlowState {
  const flowId = normalizeFlowId(sessionId);
  const [flow, setFlow] = useState<PromptFlow | null>(null);
  const [skillTemplate, setSkillTemplate] = useState<PromptFlowTemplate | null>(
    null,
  );
  const [stepId, setStepIdState] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);

  const loaded = useRef(false);
  /** Latest flow, so a write never resurrects an older one. */
  const flowRef = useRef<PromptFlow | null>(null);
  /** Owner the in-memory flow belongs to; reads and writes follow it. */
  const flowIdRef = useRef<string | null>(flowId);
  /** Bumped whenever the hook leaves a flow; replies for older scopes are dropped. */
  const generation = useRef(0);
  /** Read failures are checked from callbacks, so they also live in a ref. */
  const loadFailedRef = useRef(false);
  /** Message of the last failed read, re-surfaced when a write is blocked. */
  const loadErrorRef = useRef("");
  /** Latest `flowTemplate` read, so an older reply cannot offer another Skill's steps. */
  const templateRequest = useRef(0);
  /** Writes still in flight; a flow is only moved to a session after they land. */
  const pendingWrites = useRef<Set<Promise<unknown>>>(new Set());

  const describe = useCallback((cause: unknown): string => {
    return cause instanceof Error ? cause.message : String(cause);
  }, []);

  const applyFlow = useCallback((next: PromptFlow | null) => {
    flowRef.current = next;
    setFlow(next);
  }, []);

  const trackWrite = useCallback((write: Promise<unknown>): void => {
    pendingWrites.current.add(write);
    const forget = (): void => {
      pendingWrites.current.delete(write);
    };
    void write.then(forget, forget);
  }, []);

  /**
   * Writes are only moved to another owner once they landed: a write queued
   * against the draft id would otherwise recreate the draft row after the move.
   */
  const flushWrites = useCallback(async (): Promise<void> => {
    await Promise.allSettled([...pendingWrites.current]);
  }, []);

  /**
   * Clears everything that belonged to the flow the hook showed, so the next
   * owner cannot inherit the previous flow's versions, drafts or step. The Skill
   * template is kept: it belongs to the selected Skill, not to one session.
   */
  const beginScope = useCallback(
    (id: string | null) => {
      flowIdRef.current = id;
      generation.current += 1;
      loadFailedRef.current = false;
      loadErrorRef.current = "";
      setLoadFailed(false);
      setError("");
      applyFlow(null);
      setDrafts({});
      setStepIdState("");
      setSaving(false);
    },
    [applyFlow],
  );

  /**
   * The single read path: mount, flow id change, reload and reset all read
   * through it, so they cannot disagree about what an empty or failed read does.
   * A failed read keeps the flow it had (a reload) and freezes writes.
   */
  const loadFlow = useCallback(
    async (id: string | null) => {
      const token = generation.current;
      try {
        const reply = await window.api.promptSession.getFlow(id);
        // A newer scope took over while this read was in flight.
        if (generation.current !== token) return;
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
        if (generation.current !== token) return;
        const message = describe(cause);
        loadFailedRef.current = true;
        loadErrorRef.current = message;
        setLoadFailed(true);
        setError(message);
      }
    },
    [applyFlow, describe],
  );

  // Mount and flow id changes share one path: clear the previous flow's state,
  // then read the new one.
  useEffect(() => {
    if (loaded.current && flowIdRef.current === flowId) return;
    loaded.current = true;
    beginScope(flowId);
    void loadFlow(flowId);
  }, [beginScope, flowId, loadFlow]);

  /** Writes are refused while the stored row could not be read. */
  const blockedByRead = useCallback((): boolean => {
    if (!loadFailedRef.current) return false;
    setError(loadErrorRef.current || READ_BLOCKED_MESSAGE);
    return true;
  }, []);

  /**
   * Writes one flow and keeps the failure on screen. A reply for a scope the
   * hook already left is dropped; `onSaved` receives the stored document.
   */
  const storeFlow = useCallback(
    (
      next: PromptFlow,
      id: string | null,
      token: number,
      onSaved?: (stored: PromptFlow) => void,
    ): Promise<void> => {
      const write = window.api.promptSession
        .saveFlow(next, id)
        .then((reply) => {
          if (generation.current !== token) return;
          if (reply.ok !== true) {
            setError(reply.error.message);
            return;
          }
          if (onSaved) onSaved(reply.data);
        })
        .catch((cause: unknown) => {
          if (generation.current === token) setError(describe(cause));
        });
      trackWrite(write);
      return write;
    },
    [describe, trackWrite],
  );

  /** Stores a flow without waiting and without adopting the reply. */
  const persist = useCallback(
    (next: PromptFlow, id: string | null, token: number): void => {
      void storeFlow(next, id, token);
    },
    [storeFlow],
  );

  const createFromTemplate = useCallback(
    (template: PromptFlowTemplate) => {
      if (blockedByRead()) return;
      const created = createPromptFlow(template);
      // A read that started before this flow must not clear it when it answers.
      generation.current += 1;
      setError("");
      applyFlow(created);
      setDrafts({});
      setStepIdState(template.steps[0]?.id ?? "");
      persist(created, flowIdRef.current, generation.current);
    },
    [applyFlow, blockedByRead, persist],
  );

  /** Edits the current step's draft, leaving every other step untouched. */
  const setDraft = useCallback(
    (text: string) => {
      setDrafts((current) =>
        current[stepId] === text ? current : { ...current, [stepId]: text },
      );
    },
    [stepId],
  );

  /** Puts a stored version into the current step's editor without writing one. */
  const loadVersionToDraft = useCallback((text: string) => setDraft(text), [setDraft]);

  const saveVersion = useCallback(
    async (text?: string, run?: PromptScriptRunSnapshot) => {
      const current = flowRef.current;
      if (!current || blockedByRead()) return;
      setError("");
      // Capture the owner and the step the save is for: a switch while it is in
      // flight must not let another session's row, or another step's text,
      // become this version.
      const id = flowIdRef.current;
      const token = generation.current;
      const savedStep = stepId;
      let result: RecordPromptFlowStepResult;
      try {
        result = recordPromptFlowStep(current, {
          stepId: savedStep,
          text: text ?? drafts[savedStep] ?? "",
          ...(run ? { run } : {}),
        });
      } catch (cause) {
        setError(describe(cause));
        return;
      }
      // The new version is adopted before the write so a settings edit made
      // while the write is open is based on a flow that still has it.
      applyFlow(result.flow);
      setSaving(true);
      await storeFlow(result.flow, id, token, (stored) => {
        // A local edit during the write keeps its own flow; the reply is older.
        if (flowRef.current === result.flow) applyFlow(stored);
        // The saved text stays in the step it belongs to, even when the user
        // has already moved to another step.
        setDrafts((currentDrafts) => ({
          ...currentDrafts,
          [savedStep]: result.version.text,
        }));
      });
      if (generation.current === token) setSaving(false);
    },
    [applyFlow, blockedByRead, describe, drafts, stepId, storeFlow],
  );

  const skipStep = useCallback(
    (id: string) => {
      const current = flowRef.current;
      if (!current || blockedByRead()) return;
      let next: PromptFlow;
      try {
        next = skipPromptFlowStep(current, id);
      } catch (cause) {
        setError(describe(cause));
        return;
      }
      setError("");
      applyFlow(next);
      persist(next, flowIdRef.current, generation.current);
    },
    [applyFlow, blockedByRead, describe, persist],
  );

  const unskipStep = useCallback(
    (id: string) => {
      const current = flowRef.current;
      if (!current || blockedByRead()) return;
      let next: PromptFlow;
      try {
        next = unskipPromptFlowStep(current, id);
      } catch (cause) {
        setError(describe(cause));
        return;
      }
      setError("");
      applyFlow(next);
      persist(next, flowIdRef.current, generation.current);
    },
    [applyFlow, blockedByRead, describe, persist],
  );

  /** Writes one step's scene settings, keeping the other steps' settings. */
  const setStepSettings = useCallback(
    (id: string, patch: PromptFlowStepSettings) => {
      const current = flowRef.current;
      if (!current || blockedByRead()) return;
      if (!current.template.steps.some((step) => step.id === id)) {
        setError(`Unknown flow step: ${id}`);
        return;
      }
      setError("");
      const next: PromptFlow = {
        ...current,
        settings: {
          ...current.settings,
          [id]: { ...current.settings?.[id], ...patch },
        },
      };
      applyFlow(next);
      persist(next, flowIdRef.current, generation.current);
    },
    [applyFlow, blockedByRead, persist],
  );

  const settings = useCallback(
    (id: string): PromptFlowStepSettings => flowRef.current?.settings?.[id] ?? {},
    [],
  );

  const versions = useCallback(
    (id: string): PromptFlowVersion[] => flow?.versions[id] ?? [],
    [flow],
  );

  /**
   * A step can start once every dependency has a version or was skipped. The
   * flow rules own the same gate when a version is recorded.
   */
  const canRun = useCallback((id: string): boolean => {
    const current = flowRef.current;
    if (!current) return false;
    const step = current.template.steps.find((entry) => entry.id === id);
    if (!step) return false;
    const skipped = current.skipped ?? [];
    return step.dependsOn.every(
      (dependency) =>
        currentPromptFlowVersion(current, dependency) !== undefined ||
        skipped.includes(dependency),
    );
  }, []);

  /**
   * Reads the flow a Skill declares. A Skill without `flow.json` clears the
   * offer; a broken one reports the reason and keeps the previous offer.
   */
  const loadTemplate = useCallback(
    async (packId: string): Promise<PromptFlowTemplate | null> => {
      const id = packId.trim();
      templateRequest.current += 1;
      const token = templateRequest.current;
      if (!id) {
        setSkillTemplate(null);
        return null;
      }
      try {
        const reply = await window.api.promptSession.flowTemplate(id);
        // A later Skill selection owns the offer.
        if (templateRequest.current !== token) return null;
        if (reply.ok !== true) {
          setError(reply.error.message);
          return null;
        }
        setError("");
        setSkillTemplate(reply.data);
        return reply.data;
      } catch (cause) {
        if (templateRequest.current === token) setError(describe(cause));
        return null;
      }
    },
    [describe],
  );

  /**
   * Hands the draft flow to the session that was just saved. The move reply is
   * authoritative (a session that already stored a flow keeps it), so the target
   * is not read a second time. Local drafts are cleared like any other flow id
   * change: the workbench commits the step before the session is saved.
   */
  const attachToSession = useCallback(
    async (sessionId: string): Promise<boolean> => {
      const id = sessionId.trim();
      if (!id) {
        setError("A saved session id is required to attach the flow");
        return false;
      }
      await flushWrites();
      try {
        const reply = await window.api.promptSession.attachFlow(id);
        if (reply.ok !== true) {
          setError(reply.error.message);
          return false;
        }
        beginScope(id);
        applyFlow(reply.data);
        setStepIdState((current) => initialStepId(reply.data, current));
        return true;
      } catch (cause) {
        setError(describe(cause));
        return false;
      }
    },
    [applyFlow, beginScope, describe, flushWrites],
  );

  const reload = useCallback(async () => {
    await loadFlow(flowIdRef.current);
  }, [loadFlow]);

  const reset = useCallback(async () => {
    beginScope(flowIdRef.current);
    await loadFlow(flowIdRef.current);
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
    error,
    saving,
    setStep: setStepIdState,
    setDraft,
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
    reset,
  };
}
