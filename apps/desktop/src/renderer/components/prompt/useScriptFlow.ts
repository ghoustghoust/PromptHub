import { useCallback, useEffect, useRef, useState } from "react";
import {
  PromptScriptFlowError,
  createScriptFlow,
  createUnitMaterials,
  missingUnitMaterialSlots,
  nextScriptStage,
  normalizeScriptShotCount,
  recordScriptStep,
  scriptFlowDuration,
  scriptFlowMaterials,
  scriptFlowShotCount,
  setScriptFlowDuration,
  setScriptFlowMaterials,
  setScriptFlowShotCount,
  type PromptScriptFlow,
  type PromptScriptRunSnapshot,
  type PromptScriptStage,
  type PromptScriptVersion,
  type PromptUnitMaterialKind,
  type PromptUnitMaterialMode,
  type PromptUnitMaterials,
} from "@prompthub/core/prompt-script-flow";
import { SCRIPT_FLOW_DRAFT_ID } from "@prompthub/shared/constants/prompt-script-flow";
import { stageVersions } from "./script-flow-view";

/** Shot count edits are debounced so holding an arrow key does not write per step. */
const SHOT_COUNT_PERSIST_MS = 400;

/** Fallback when a write is blocked but no read error text is available. */
const READ_BLOCKED_MESSAGE = "The script flow could not be read; reload it before saving";

/** Stages edited on their own: one draft per stage, never one shared editor. */
function emptyDrafts(): Record<PromptScriptStage, string> {
  return { outline: "", script: "", storyboard: "", unit: "" };
}

export interface ScriptFlowState {
  /** Stored flow this state belongs to: the draft row or a session id. */
  flowId: string;
  /** Upstream material for this run: the selected version or typed text. */
  stepContext: string;
  setStepContext: (text: string) => void;
  /** Shots the storyboard stage must produce for this scene. */
  shotCount: number;
  setShotCount: (count: number) => void;
  /** Target clip length of one unit, in whole seconds. */
  durationSeconds: number;
  setDurationSeconds: (seconds: number) => void;
  /** Material branch the generation unit is planned for, plus its slot state. */
  materials: PromptUnitMaterials;
  missingMaterialCount: number;
  setMaterialMode: (mode: PromptUnitMaterialMode) => void;
  setReferenceCount: (count: number) => void;
  fillMaterialSlot: (kind: PromptUnitMaterialKind, index?: number) => Promise<void>;
  clearMaterialSlot: (kind: PromptUnitMaterialKind, index?: number) => void;
  flow: PromptScriptFlow | null;
  stage: PromptScriptStage;
  /** Editable text of the current stage; another stage's draft is never shown. */
  draft: string;
  versions: PromptScriptVersion[];
  saving: boolean;
  error: string;
  /**
   * True when the stored flow could not be read. Autosave stays off while it
   * is set: an empty in-memory flow must never overwrite an unreadable row.
   */
  loadFailed: boolean;
  setStage: (stage: PromptScriptStage) => void;
  setDraft: (text: string) => void;
  loadVersionToDraft: (text: string) => void;
  saveVersion: (text?: string, run?: PromptScriptRunSnapshot) => Promise<void>;
  loadVersion: (text: string) => void;
  /**
   * Re-reads the current flow, or the flow named by `id`. A targeted id the hook
   * is not showing is adopted first, so a lifecycle call can read the owner it
   * just wrote before the workbench re-renders with the new id.
   */
  reload: (id?: string) => Promise<void>;
  /** Writes a pending debounced edit now, e.g. before leaving the flow. */
  flush: () => Promise<void>;
  /** Deletes the stored flow and starts again from an empty one. */
  resetFlow: () => Promise<void>;
}

/**
 * Script stages are stored on their own: a saved version stays available while
 * the workbench prompt keeps being edited for the current step. The scene
 * settings (shot count, unit length, materials) are flow settings, so they come
 * back with the flow after a reload.
 *
 * One flow id per hook instance: the draft row by default, a session id in the
 * session workbench. Every read and write names the same id, so switching the
 * id never mixes two flows.
 */
export function useScriptFlow(flowId: string = SCRIPT_FLOW_DRAFT_ID): ScriptFlowState {
  const [flow, setFlow] = useState<PromptScriptFlow | null>(null);
  const [stage, setStage] = useState<PromptScriptStage>("outline");
  const [drafts, setDrafts] = useState<Record<PromptScriptStage, string>>(emptyDrafts);
  const draft = drafts[stage];
  const [stepContext, setStepContext] = useState("");
  const [shotCount, setShotCountState] = useState(scriptFlowShotCount(null));
  const [durationSeconds, setDurationState] = useState(scriptFlowDuration(null));
  const [materials, setMaterialsState] = useState<PromptUnitMaterials>(scriptFlowMaterials(null));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const loaded = useRef(false);
  /** Latest flow, so a debounced write never resurrects an older one. */
  const flowRef = useRef<PromptScriptFlow | null>(null);
  /** Id the in-memory flow belongs to; reads and writes follow it. */
  const flowIdRef = useRef(flowId);
  /** Read failures are checked from callbacks, so they also live in a ref. */
  const loadFailedRef = useRef(false);
  /** The message of the last failed read, re-surfaced when a write is blocked. */
  const loadErrorRef = useRef("");
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyFlow = useCallback((next: PromptScriptFlow) => {
    flowRef.current = next;
    setFlow(next);
  }, []);

  const describe = useCallback((cause: unknown): string => {
    // Keep the typed code: callers need to tell a rule failure apart from a crash.
    if (cause instanceof PromptScriptFlowError) return `${cause.code}: ${cause.message}`;
    return cause instanceof Error ? cause.message : String(cause);
  }, []);

  const applySettings = useCallback((next: PromptScriptFlow | null) => {
    setShotCountState(scriptFlowShotCount(next));
    setMaterialsState(scriptFlowMaterials(next));
    setDurationState(scriptFlowDuration(next));
  }, []);

  const cancelPendingPersist = useCallback(() => {
    if (!persistTimer.current) return;
    clearTimeout(persistTimer.current);
    persistTimer.current = null;
  }, []);

  /**
   * The single read path: mount, flow id change, reload and reset all load
   * through it, so they cannot disagree about what an empty or failed read does.
   */
  const loadFlow = useCallback(
    async (id: string) => {
      try {
        const reply = await window.api.promptOrchestrator.getScriptFlow(id);
        // A newer flow id took over while this read was in flight.
        if (flowIdRef.current !== id) return;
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
        flowRef.current = reply.data;
        setFlow(reply.data);
        applySettings(reply.data);
        setStage(reply.data ? (nextScriptStage(reply.data) ?? "outline") : "outline");
      } catch (cause) {
        if (flowIdRef.current !== id) return;
        loadFailedRef.current = true;
        loadErrorRef.current = describe(cause);
        setLoadFailed(true);
        setError(describe(cause));
      }
    },
    [applySettings, describe],
  );

  /**
   * Drops everything that belonged to the flow the hook showed, so a slow read
   * of the next id cannot leave the previous flow's versions and settings on
   * screen. Also used when a targeted reload adopts another owner.
   */
  const beginScope = useCallback(
    (id: string) => {
      flowIdRef.current = id;
      cancelPendingPersist();
      loadFailedRef.current = false;
      loadErrorRef.current = "";
      setLoadFailed(false);
      flowRef.current = null;
      setFlow(null);
      setDrafts(emptyDrafts());
      // Step context came from the previous flow's versions; it must not feed the next one.
      setStepContext("");
      setError("");
      setStage("outline");
      applySettings(null);
    },
    [applySettings, cancelPendingPersist],
  );

  // Mount and flow id changes share one path: clear the previous flow's state,
  // then read the new one.
  useEffect(() => {
    if (loaded.current && flowIdRef.current === flowId) return;
    loaded.current = true;
    beginScope(flowId);
    void loadFlow(flowId);
  }, [beginScope, flowId, loadFlow]);

  useEffect(
    () => () => {
      if (persistTimer.current) clearTimeout(persistTimer.current);
    },
    [],
  );

  const persistSoon = useCallback(
    (next: PromptScriptFlow) => {
      // The stored row is unreadable; writing this flow would replace it.
      if (loadFailedRef.current) return;
      const id = flowIdRef.current;
      cancelPendingPersist();
      persistTimer.current = setTimeout(() => {
        persistTimer.current = null;
        // A read may have failed after this write was queued; writing now would
        // replace the unreadable row the failure left behind.
        if (loadFailedRef.current) return;
        // The flow id changed before the debounce fired; this write is stale.
        if (flowIdRef.current !== id) return;
        void window.api.promptOrchestrator
          .saveScriptFlow(next, id)
          .then((reply) => {
            if (reply.ok !== true) setError(reply.error.message);
          })
          .catch((cause: unknown) => {
            setError(cause instanceof Error ? cause.message : String(cause));
          });
      }, SHOT_COUNT_PERSIST_MS);
    },
    [cancelPendingPersist],
  );

  const setShotCount = useCallback(
    (count: number) => {
      const next = normalizeScriptShotCount(count);
      setShotCountState(next);
      const updated = setScriptFlowShotCount(flowRef.current ?? createScriptFlow(), next);
      applyFlow(updated);
      persistSoon(updated);
    },
    [applyFlow, persistSoon],
  );

  /** Writes the unit length; an out-of-range value is reported, not stored. */
  const setDurationSeconds = useCallback(
    (seconds: number) => {
      let updated: PromptScriptFlow;
      try {
        updated = setScriptFlowDuration(flowRef.current ?? createScriptFlow(), seconds);
      } catch (cause) {
        setError(describe(cause));
        return;
      }
      setError("");
      setDurationState(scriptFlowDuration(updated));
      applyFlow(updated);
      persistSoon(updated);
    },
    [applyFlow, describe, persistSoon],
  );

  /** Writes the material branch and slot state, keeping versions intact. */
  const applyMaterials = useCallback(
    (next: PromptUnitMaterials) => {
      setMaterialsState(next);
      const updated = setScriptFlowMaterials(flowRef.current ?? createScriptFlow(), next);
      applyFlow(updated);
      persistSoon(updated);
    },
    [applyFlow, persistSoon],
  );

  const setMaterialMode = useCallback(
    (mode: PromptUnitMaterialMode) => {
      applyMaterials(createUnitMaterials(mode, materials.referenceCount));
    },
    [applyMaterials, materials.referenceCount],
  );

  const setReferenceCount = useCallback(
    (count: number) => {
      const next = createUnitMaterials("references", count);
      // Rebuilding the slots must not drop images the user already added.
      const previous = materials.slots;
      applyMaterials({
        ...next,
        slots: next.slots.map(
          (slot) =>
            previous.find(
              (item) =>
                item.kind === "reference" && item.index === slot.index && item.fileName,
            ) ?? slot,
        ),
      });
    },
    [applyMaterials, materials.slots],
  );

  const updateSlot = useCallback(
    (
      kind: PromptUnitMaterialKind,
      index: number | undefined,
      patch: { fileName?: string; label?: string },
    ) => {
      applyMaterials({
        ...materials,
        slots: materials.slots.map((slot) =>
          slot.kind === kind && slot.index === index ? { ...slot, ...patch } : slot,
        ),
      });
    },
    [applyMaterials, materials],
  );

  const fillMaterialSlot = useCallback(
    async (kind: PromptUnitMaterialKind, index?: number) => {
      setError("");
      const paths = await window.electron?.selectImage?.();
      const path = paths?.[0];
      if (!path) return;
      const saved = await window.electron?.saveImage?.([path]);
      const fileName = saved?.[0];
      if (!fileName) {
        setError("The image could not be stored");
        return;
      }
      const label = path.split(/[\\/]/).pop() ?? fileName;
      updateSlot(kind, index, { fileName, label });
    },
    [updateSlot],
  );

  const clearMaterialSlot = useCallback(
    (kind: PromptUnitMaterialKind, index?: number) => {
      updateSlot(kind, index, { fileName: undefined, label: undefined });
    },
    [updateSlot],
  );

  const saveVersion = useCallback(
    async (text?: string, run?: PromptScriptRunSnapshot) => {
      // An unreadable stored row must be reloaded or reset before it is replaced.
      // Keep the read error on screen so a blocked save is not a silent no-op.
      if (loadFailedRef.current) {
        setError(loadErrorRef.current || READ_BLOCKED_MESSAGE);
        return;
      }
      setError("");
      // A pending setting write would duplicate this one; the saved flow
      // already carries the current settings.
      cancelPendingPersist();
      // Capture the id and stage the save is for: a switch while it is in flight
      // must not let flow A's document, or another stage's text, become this one.
      const id = flowIdRef.current;
      const savedStage = stage;
      try {
        const current = flowRef.current ?? createScriptFlow();
        const result = recordScriptStep(current, {
          stage: savedStage,
          text: text ?? draft,
          ...(run ? { run } : {}),
        });
        setSaving(true);
        const reply = await window.api.promptOrchestrator.saveScriptFlow(result.flow, id);
        if (flowIdRef.current !== id) return;
        if (reply.ok !== true) {
          setError(reply.error.message);
          return;
        }
        applyFlow(reply.data);
        applySettings(reply.data);
        // The saved output stays in its own stage's editor so the user can read
        // it; the card disables Save while the draft still matches the version.
        setDrafts((currentDrafts) => ({
          ...currentDrafts,
          [savedStage]: result.version.text,
        }));
      } catch (cause) {
        // A trip for a flow id we already left is ignored like a stale reply.
        if (flowIdRef.current === id) setError(describe(cause));
      } finally {
        setSaving(false);
      }
    },
    [applyFlow, applySettings, cancelPendingPersist, describe, draft, stage],
  );

  const loadVersion = useCallback((text: string) => {
    // A stage version is context for the next run, not a new instruction.
    setStepContext(text);
  }, []);

  /** Edits the current stage's draft, leaving every other stage untouched. */
  const setDraft = useCallback(
    (text: string) => {
      setDrafts((current) => (current[stage] === text ? current : { ...current, [stage]: text }));
    },
    [stage],
  );

  /** Puts a stored version into the current stage's editor without writing one. */
  const loadVersionToDraft = useCallback((text: string) => setDraft(text), [setDraft]);

  /**
   * Re-reads the current flow, or the flow named by `id`. A targeted id the hook
   * is not showing is adopted: its scope is cleared and `flowIdRef` follows it,
   * so the reply is not dropped as stale and later writes land on that owner.
   * The stage is re-derived from the stored flow (`nextScriptStage`), so a reload
   * is not stage-preserving: a caller that must keep the user's current stage
   * should restore it after reloading.
   */
  const reload = useCallback(
    async (id?: string) => {
      const target = id ?? flowIdRef.current;
      if (target !== flowIdRef.current) beginScope(target);
      await loadFlow(target);
    },
    [beginScope, loadFlow],
  );

  const flush = useCallback(async () => {
    if (!persistTimer.current) return;
    cancelPendingPersist();
    const current = flowRef.current;
    if (!current || loadFailedRef.current) return;
    try {
      const reply = await window.api.promptOrchestrator.saveScriptFlow(current, flowIdRef.current);
      if (reply.ok !== true) setError(reply.error.message);
    } catch (cause) {
      setError(describe(cause));
    }
  }, [cancelPendingPersist, describe]);

  const resetFlow = useCallback(async () => {
    setError("");
    try {
      const reply = await window.api.promptOrchestrator.deleteScriptFlow(flowIdRef.current);
      if (reply.ok !== true) {
        setError(reply.error.message);
        return;
      }
    } catch (cause) {
      setError(describe(cause));
      return;
    }
    loadFailedRef.current = false;
    setLoadFailed(false);
    await loadFlow(flowIdRef.current);
  }, [describe, loadFlow]);

  return {
    flowId,
    stepContext,
    setStepContext,
    shotCount,
    setShotCount,
    durationSeconds,
    setDurationSeconds,
    materials,
    missingMaterialCount: missingUnitMaterialSlots(materials).length,
    setMaterialMode,
    setReferenceCount,
    fillMaterialSlot,
    clearMaterialSlot,
    flow,
    stage,
    draft,
    versions: flow ? stageVersions(flow, stage) : [],
    saving,
    error,
    loadFailed,
    setStage,
    setDraft,
    loadVersionToDraft,
    saveVersion,
    loadVersion,
    reload,
    flush,
    resetFlow,
  };
}