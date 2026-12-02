/**
 * Flow rules for a Skill-declared N-step flow.
 *
 * A Skill ships `flow.json` as a linear template; every step owns a version
 * chain, so revising an earlier step never overwrites the text a later step was
 * written from. A step whose `basedOn` is older than the current upstream
 * version is reported as stale instead of being reused silently. Legacy
 * four-stage sessions (outline → script → storyboard → unit) are read through
 * the same type by migrating them onto the legacy template.
 */

import {
  PROMPT_FLOW_SCHEMA_VERSION,
  type PromptFlow,
  type PromptFlowStep,
  type PromptFlowStepSettings,
  type PromptFlowTemplate,
  type PromptFlowVersion,
  type PromptScriptRunSnapshot,
  type PromptUnitMaterials,
} from "@prompthub/shared/types";

/** Flow template a legacy four-stage session is migrated onto. */
export const LEGACY_FLOW_TEMPLATE: PromptFlowTemplate = {
  id: "legacy-four-stage",
  title: "旧版四步",
  version: 1,
  steps: [
    { id: "outline", title: "大纲", kind: "text", dependsOn: [] },
    { id: "script", title: "剧本", kind: "text", dependsOn: ["outline"] },
    { id: "storyboard", title: "分镜", kind: "text", dependsOn: ["script"] },
    { id: "unit", title: "单元", kind: "unit", dependsOn: ["storyboard"] },
  ],
};

/** Steps the legacy scene settings belong to. */
const LEGACY_SHOT_COUNT_STEP_ID = "storyboard";
const LEGACY_UNIT_STEP_ID = "unit";

const UNIT_MATERIAL_MODES = new Set<string>([
  "text",
  "first-frame",
  "first-last",
  "references",
]);

export interface RecordPromptFlowStepInput {
  stepId: string;
  text: string;
  /** Injected for deterministic tests; defaults to now. */
  now?: Date;
  /** Unit step only: the run that produced this text; other steps ignore it. */
  run?: PromptScriptRunSnapshot;
}

export interface RecordPromptFlowStepResult {
  flow: PromptFlow;
  version: PromptFlowVersion;
}

/** An empty flow with one version chain per template step. */
export function createPromptFlow(template: PromptFlowTemplate): PromptFlow {
  const versions: Record<string, PromptFlowVersion[]> = {};
  for (const step of template.steps) versions[step.id] = [];
  return { schemaVersion: PROMPT_FLOW_SCHEMA_VERSION, template, versions };
}

/** Latest committed version of a step, or undefined before its first commit. */
export function currentPromptFlowVersion(
  flow: PromptFlow,
  stepId: string,
): PromptFlowVersion | undefined {
  const list = flow.versions[stepId];
  if (!list || list.length === 0) return undefined;
  return list[list.length - 1];
}

function stepById(flow: PromptFlow, stepId: string): PromptFlowStep | undefined {
  return flow.template.steps.find((step) => step.id === stepId);
}

/**
 * A step can start once every dependency has a version or was skipped. Only an
 * optional step may be skipped, so a required step left in `skipped` still
 * blocks itself instead of appearing done.
 */
function canStartStep(flow: PromptFlow, step: PromptFlowStep): boolean {
  const skipped = flow.skipped ?? [];
  if (skipped.includes(step.id) && !step.optional) return false;
  return step.dependsOn.every(
    (id) =>
      currentPromptFlowVersion(flow, id) !== undefined || skipped.includes(id),
  );
}

/**
 * Records a new version of one step and clears its skipped flag, because a
 * written step is no longer left out. `basedOn` maps every dependency that has
 * a version to the version the text was written against; a skipped dependency
 * is left out instead of being named as an empty reference, so a step written
 * with every dependency skipped carries an empty map rather than no map.
 */
export function recordPromptFlowStep(
  flow: PromptFlow,
  input: RecordPromptFlowStepInput,
): RecordPromptFlowStepResult {
  const step = stepById(flow, input.stepId);
  if (!step) throw new Error(`Unknown flow step: ${input.stepId}`);
  const text = input.text.trim();
  if (!text) throw new Error(`Flow step ${step.id} needs text`);
  if (!canStartStep(flow, step)) {
    throw new Error(`Flow step ${step.id} has unfinished dependencies`);
  }
  const list = flow.versions[step.id] ?? [];
  const upstream: Record<string, number> = {};
  for (const dependency of step.dependsOn) {
    const version = currentPromptFlowVersion(flow, dependency);
    if (version) upstream[dependency] = version.version;
  }
  const settings = flow.settings?.[step.id];
  const version: PromptFlowVersion = {
    version: (list[list.length - 1]?.version ?? 0) + 1,
    text,
    createdAt: (input.now ?? new Date()).toISOString(),
    ...(step.dependsOn.length > 0 ? { basedOn: upstream } : {}),
    ...(step.kind === "unit" && settings?.materials
      ? { materials: settings.materials }
      : {}),
    ...(step.kind === "unit" && input.run ? { run: input.run } : {}),
  };
  const skipped = (flow.skipped ?? []).filter((id) => id !== step.id);
  return {
    flow: {
      ...flow,
      versions: { ...flow.versions, [step.id]: [...list, version] },
      ...(skipped.length > 0 ? { skipped } : {}),
    },
    version,
  };
}

/**
 * Steps whose stored text was written against an older upstream version. They
 * are still valid history but must be regenerated before being used as the
 * current step.
 */
export function stalePromptFlowSteps(flow: PromptFlow): string[] {
  const stale: string[] = [];
  for (const step of flow.template.steps) {
    const own = currentPromptFlowVersion(flow, step.id);
    if (!own) continue;
    for (const dependency of step.dependsOn) {
      const upstream = currentPromptFlowVersion(flow, dependency);
      if (upstream && own.basedOn?.[dependency] !== upstream.version) {
        stale.push(step.id);
        break;
      }
    }
  }
  return stale;
}

/** The next step a linear run should write, or null when the flow is complete. */
export function nextPromptFlowStep(flow: PromptFlow): string | null {
  const stale = new Set(stalePromptFlowSteps(flow));
  for (const step of flow.template.steps) {
    if (flow.skipped?.includes(step.id)) continue;
    if (!currentPromptFlowVersion(flow, step.id) || stale.has(step.id)) {
      return step.id;
    }
  }
  return null;
}

/** Leaves an optional step out; its dependents then run without it. */
export function skipPromptFlowStep(flow: PromptFlow, stepId: string): PromptFlow {
  const step = stepById(flow, stepId);
  if (!step?.optional) throw new Error(`Flow step ${stepId} cannot be skipped`);
  return { ...flow, skipped: [...new Set([...(flow.skipped ?? []), stepId])] };
}

/** Puts a skipped step back into the run. */
export function unskipPromptFlowStep(flow: PromptFlow, stepId: string): PromptFlow {
  return { ...flow, skipped: (flow.skipped ?? []).filter((id) => id !== stepId) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Only the fields every flow version requires; extra fields stay as stored. */
function isStoredFlowVersion(value: unknown): value is PromptFlowVersion {
  if (!isRecord(value)) return false;
  return (
    typeof value.version === "number" &&
    typeof value.text === "string" &&
    typeof value.createdAt === "string"
  );
}

function isUnitMaterials(value: unknown): value is PromptUnitMaterials {
  if (!isRecord(value)) return false;
  return typeof value.mode === "string" && UNIT_MATERIAL_MODES.has(value.mode);
}

function isPromptFlow(value: unknown): value is PromptFlow {
  if (!isRecord(value)) return false;
  if (value.schemaVersion !== PROMPT_FLOW_SCHEMA_VERSION) return false;
  const template = value.template;
  if (!isRecord(template) || !Array.isArray(template.steps)) return false;
  return isRecord(value.versions);
}

/**
 * Legacy scene settings land on the steps that own them: the shot count drives
 * the storyboard step, the unit length and material branch drive the unit step.
 */
function legacyFlowSettings(
  value: unknown,
): Record<string, PromptFlowStepSettings> | undefined {
  if (!isRecord(value)) return undefined;
  const settings: Record<string, PromptFlowStepSettings> = {};
  if (typeof value.shotCount === "number") {
    settings[LEGACY_SHOT_COUNT_STEP_ID] = { shotCount: value.shotCount };
  }
  const unit: PromptFlowStepSettings = {};
  if (typeof value.durationSeconds === "number") {
    unit.durationSeconds = value.durationSeconds;
  }
  if (isUnitMaterials(value.materials)) unit.materials = value.materials;
  if (Object.keys(unit).length > 0) settings[LEGACY_UNIT_STEP_ID] = unit;
  return Object.keys(settings).length > 0 ? settings : undefined;
}

/**
 * Reads a stored flow of either shape. A v2 flow is returned unchanged; a
 * legacy four-stage flow is mapped onto `LEGACY_FLOW_TEMPLATE` with its version
 * chains and `basedOn` keys intact, so an upgraded session keeps its history.
 * Anything else is not a flow and returns null.
 */
export function migrateLegacyScriptFlow(value: unknown): PromptFlow | null {
  if (!isRecord(value)) return null;
  if (value.schemaVersion !== undefined) return isPromptFlow(value) ? value : null;
  if (!isRecord(value.versions)) return null;
  const versions: Record<string, PromptFlowVersion[]> = {};
  for (const step of LEGACY_FLOW_TEMPLATE.steps) {
    const stored = value.versions[step.id];
    versions[step.id] = Array.isArray(stored)
      ? stored.filter(isStoredFlowVersion)
      : [];
  }
  const settings = legacyFlowSettings(value.settings);
  return {
    schemaVersion: PROMPT_FLOW_SCHEMA_VERSION,
    template: LEGACY_FLOW_TEMPLATE,
    versions,
    ...(settings ? { settings } : {}),
  };
}