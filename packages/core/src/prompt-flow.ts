/**
 * Flow rules for a Skill-declared N-step flow.
 *
 * A Skill ships `flow.json` as a linear template; every step owns a version
 * chain, so revising an earlier step never overwrites the text a later step was
 * written from. A step whose `basedOn` is older than the current upstream
 * version is reported as stale instead of being reused silently. Legacy
 * four-stage sessions (outline → script → storyboard → unit) are read through
 * the same type by migrating them onto the legacy template.
 *
 * Stored flows reach this module as JSON from the session row, so it also owns
 * the read boundary: a document that does not match the contract it claims is
 * rejected with the offending step named, instead of failing later inside a
 * rule or losing versions the user can no longer see.
 *
 * A flow also records the Skill it belongs to. A flow created from a Skill
 * template names that Skill; only the legacy four-stage flow, which is not one
 * Skill's method, may stay unowned, and any other unowned flow is bound before
 * it runs instead of running under whatever Skill happens to be selected.
 */

import {
  LEGACY_FLOW_TEMPLATE_ID,
  PROMPT_FLOW_SCHEMA_VERSION,
  type PromptFlow,
  type PromptFlowStep,
  type PromptFlowStepParams,
  type PromptFlowStepSettings,
  type PromptFlowTemplate,
  type PromptFlowVersion,
  type PromptScriptRunSnapshot,
  type PromptScriptStage,
  type PromptUnitDialogue,
  type PromptUnitMaterials,
  type PromptUnitMaterialSlot,
} from "@prompthub/shared/types";
import { resolveStageContract } from "./prompt-stage-contract";
import { parsePromptFlowStepParams } from "./prompt-flow-template";
import { DEFAULT_SCRIPT_SHOT_COUNT } from "./prompt-script-flow";

/** Steps the legacy scene settings belong to. */
const LEGACY_SHOT_COUNT_STEP_ID = "storyboard";
const LEGACY_UNIT_STEP_ID = "unit";

/** A stored material file name is a name inside the images directory, not a path. */
const STORED_IMAGE_NAME_MAX_LENGTH = 200;

/**
 * The output contract a legacy text stage used to send, reused as the step's
 * guidance so a migrated flow keeps the quality of the fixed four stages. The
 * step title is neutral (equal to its id) because the UI labels a legacy step by
 * id in the user's locale.
 */
function legacyStageGuidance(
  stage: PromptScriptStage,
  shotCount: number,
): string {
  const contract = resolveStageContract(
    { prompt: "", stage, shotCount },
    { plainText: true },
  );
  return contract?.system ?? "";
}

/**
 * The four stages a legacy session was built from. The template and its steps
 * are frozen, because every migrated flow shares this snapshot. The storyboard
 * count is part of the guidance, so each count keeps its own frozen snapshot.
 */
function buildLegacyFlowTemplate(shotCount: number): PromptFlowTemplate {
  const steps: PromptFlowStep[] = [
    {
      id: "outline",
      title: "outline",
      kind: "text",
      dependsOn: [],
      guidance: legacyStageGuidance("outline", shotCount),
    },
    {
      id: "script",
      title: "script",
      kind: "text",
      dependsOn: ["outline"],
      guidance: legacyStageGuidance("script", shotCount),
    },
    {
      id: "storyboard",
      title: "storyboard",
      kind: "text",
      dependsOn: ["script"],
      guidance: legacyStageGuidance("storyboard", shotCount),
    },
    { id: "unit", title: "unit", kind: "unit", dependsOn: ["storyboard"] },
  ];
  for (const step of steps) {
    Object.freeze(step.dependsOn);
    Object.freeze(step);
  }
  Object.freeze(steps);
  return Object.freeze({
    id: LEGACY_FLOW_TEMPLATE_ID,
    title: "旧版四步",
    version: 1,
    steps,
  });
}

const legacyTemplates = new Map<number, PromptFlowTemplate>();

/** The frozen legacy template for one storyboard count, built once per count. */
function legacyFlowTemplate(shotCount: number): PromptFlowTemplate {
  const existing = legacyTemplates.get(shotCount);
  if (existing) return existing;
  const built = buildLegacyFlowTemplate(shotCount);
  legacyTemplates.set(shotCount, built);
  return built;
}

/** Flow template a legacy four-stage session is migrated onto. */
export const LEGACY_FLOW_TEMPLATE: PromptFlowTemplate =
  legacyFlowTemplate(DEFAULT_SCRIPT_SHOT_COUNT);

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

/**
 * An empty flow with one version chain per template step. A flow created from a
 * Skill template records that Skill; a blank id records no owner rather than a
 * broken one, and the owner-required gate then asks for a binding.
 */
export function createPromptFlow(
  template: PromptFlowTemplate,
  ownerSkillId?: string,
): PromptFlow {
  const versions: Record<string, PromptFlowVersion[]> = {};
  for (const step of template.steps) versions[step.id] = [];
  const owner = ownerSkillId?.trim() ?? "";
  return {
    schemaVersion: PROMPT_FLOW_SCHEMA_VERSION,
    template,
    versions,
    ...(owner ? { ownerSkillId: owner } : {}),
  };
}

/**
 * Records which Skill a flow belongs to. The binding is never inferred: an
 * empty id is refused instead of stored, because an unowned flow must stay
 * visibly unowned until the user names the Skill it runs under.
 */
export function bindPromptFlowOwner(
  flow: PromptFlow,
  skillId: string,
): PromptFlow {
  const owner = skillId.trim();
  if (!owner) {
    throw new Error("Flow owner needs a non-empty Skill id");
  }
  return { ...flow, ownerSkillId: owner };
}

/**
 * Whether a flow still has to be bound before it runs. The legacy four-stage
 * flow is exempt because it is not one Skill's method; every other template
 * must name its owning Skill so the wrong Skill cannot run it.
 */
export function flowNeedsOwnerBinding(flow: PromptFlow): boolean {
  if (flow.template.id === LEGACY_FLOW_TEMPLATE_ID) return false;
  const owner = flow.ownerSkillId;
  return owner === undefined || owner.trim().length === 0;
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

/**
 * Whether a stored flow holds any saved version. A missing flow and a row that
 * only carries settings are both empty: there is no text to keep, so leaving the
 * draft owner (a new session, another Skill) can drop it without asking.
 */
export function promptFlowHasContent(flow: PromptFlow | null | undefined): boolean {
  if (!flow) return false;
  return Object.values(flow.versions).some((list) => list.length > 0);
}

function stepById(flow: PromptFlow, stepId: string): PromptFlowStep | undefined {
  return flow.template.steps.find((step) => step.id === stepId);
}

/** Keeps `skipped` absent rather than empty, so a stored flow has one shape. */
function flowWithSkipped(flow: PromptFlow, stepIds: readonly string[]): PromptFlow {
  const next: PromptFlow = { ...flow };
  const skipped = [...new Set(stepIds)];
  if (skipped.length === 0) {
    delete next.skipped;
    return next;
  }
  next.skipped = skipped;
  return next;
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
 * The one start gate: recording a version and every surface that offers a step
 * ask this function, so a step cannot be shown as runnable and then refused. An
 * unknown step never starts.
 */
export function canStartPromptFlowStep(
  flow: PromptFlow,
  stepId: string,
): boolean {
  const step = stepById(flow, stepId);
  if (!step) return false;
  return canStartStep(flow, step);
}

/**
 * Materials and run facts are copied by value: a version keeps the branch and
 * the run it was written from even after those objects are edited in place.
 */
function copyUnitMaterials(value: PromptUnitMaterials): PromptUnitMaterials {
  return {
    mode: value.mode,
    ...(value.referenceCount === undefined
      ? {}
      : { referenceCount: value.referenceCount }),
    slots: value.slots.map((slot) => ({ ...slot })),
  };
}

/**
 * Records a new version of one step and clears its skipped flag, because a
 * written step is no longer left out. `basedOn` maps every dependency that is
 * still part of the run to the version the text was written against; a skipped
 * dependency is left out even when it keeps an older version, so a step written
 * with every dependency skipped carries an empty map rather than no map.
 */
/** A speaker line such as `信使：…` or `Courier: …`; time/structural rows do not count. */
export function unitDialogueSatisfied(text: string): boolean {
  return text.split(/\r?\n/).some((line) => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    if (/^(镜头|分镜|shot|scene)\b/i.test(trimmed)) return false;
    return /^[^\d|:：\s][^|:：]{0,31}[:：]\s*\S+/.test(trimmed);
  });
}

export function recordPromptFlowStep(
  flow: PromptFlow,
  input: RecordPromptFlowStepInput,
): RecordPromptFlowStepResult {
  const step = stepById(flow, input.stepId);
  if (!step) throw new Error(`Unknown flow step: ${input.stepId}`);
  const text = input.text.trim();
  if (!text) throw new Error(`Flow step ${step.id} needs text`);
  const unitDialogue = flow.settings?.[step.id]?.dialogue ?? step.params?.dialogue;
  if (step.kind === "unit" && unitDialogue === "required" && !unitDialogueSatisfied(text)) {
    throw new Error(`Flow step ${step.id} requires a speaker dialogue line`);
  }
  if (!canStartPromptFlowStep(flow, step.id)) {
    throw new Error(`Flow step ${step.id} has unfinished dependencies`);
  }
  const list = flow.versions[step.id] ?? [];
  const skipped = flow.skipped ?? [];
  const upstream: Record<string, number> = {};
  for (const dependency of step.dependsOn) {
    if (skipped.includes(dependency)) continue;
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
      ? { materials: copyUnitMaterials(settings.materials) }
      : {}),
    ...(step.kind === "unit" && settings?.dialogue
      ? { dialogue: settings.dialogue }
      : {}),
    ...(step.kind === "unit" && settings?.aspectRatio
      ? { aspectRatio: settings.aspectRatio }
      : {}),
    ...(step.kind === "unit" && settings?.resolution
      ? { resolution: settings.resolution }
      : {}),
    ...(step.kind === "unit" && input.run
      ? { run: structuredClone(input.run) }
      : {}),
  };
  return {
    flow: flowWithSkipped(
      {
        ...flow,
        versions: { ...flow.versions, [step.id]: [...list, version] },
      },
      skipped.filter((id) => id !== step.id),
    ),
    version,
  };
}

/**
 * Steps whose stored text was written against an older upstream version. They
 * are still valid history but must be regenerated before being used as the
 * current step. A skipped dependency is not compared: it left the run, so it
 * cannot make its dependents stale.
 */
export function stalePromptFlowSteps(flow: PromptFlow): string[] {
  const skipped = flow.skipped ?? [];
  const stale: string[] = [];
  for (const step of flow.template.steps) {
    const own = currentPromptFlowVersion(flow, step.id);
    if (!own) continue;
    for (const dependency of step.dependsOn) {
      if (skipped.includes(dependency)) continue;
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
  const skipped = flow.skipped ?? [];
  for (const step of flow.template.steps) {
    if (skipped.includes(step.id)) continue;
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
  return flowWithSkipped(flow, [...(flow.skipped ?? []), stepId]);
}

/** Puts a skipped step back into the run. */
export function unskipPromptFlowStep(flow: PromptFlow, stepId: string): PromptFlow {
  if (!stepById(flow, stepId)) throw new Error(`Unknown flow step: ${stepId}`);
  const skipped = flow.skipped ?? [];
  if (!skipped.includes(stepId)) {
    throw new Error(`Flow step ${stepId} is not skipped`);
  }
  return flowWithSkipped(
    flow,
    skipped.filter((id) => id !== stepId),
  );
}

/** Raised when a stored document does not match the flow contract it claims. */
function invalidStoredFlow(message: string): never {
  throw new Error(`Stored prompt flow is invalid: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isStoredImageName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= STORED_IMAGE_NAME_MAX_LENGTH &&
    !value.includes("/") &&
    !value.includes("\\") &&
    !value.includes("..")
  );
}

/**
 * Optional fields are read through these helpers: an absent field stays absent,
 * a present one must match its type. Optional reads keep the narrowing explicit
 * instead of relying on `!== undefined` checks, which only narrow in strict mode.
 */
function readOptionalPositiveInteger(
  value: unknown,
  where: string,
): number | undefined {
  if (value === undefined) return undefined;
  if (!isPositiveInteger(value)) {
    invalidStoredFlow(`${where} must be a positive integer`);
  }
  return value;
}

function readOptionalText(value: unknown, where: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) {
    invalidStoredFlow(`${where} must be a non-empty string`);
  }
  return value;
}

function readOptionalStoredImageName(
  value: unknown,
  where: string,
): string | undefined {
  if (value === undefined) return undefined;
  if (!isStoredImageName(value)) {
    invalidStoredFlow(`${where} is not a stored image name`);
  }
  return value;
}

function readOptionalBoolean(
  value: unknown,
  where: string,
): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") invalidStoredFlow(`${where} must be a boolean`);
  return value;
}

function readStringArray(value: unknown, where: string): string[] {
  if (!Array.isArray(value)) invalidStoredFlow(`${where} must be an array`);
  const entries: string[] = [];
  value.forEach((entry: unknown, index: number) => {
    if (typeof entry !== "string") {
      invalidStoredFlow(`${where} entry ${index} is not a string`);
    }
    entries.push(entry);
  });
  return entries;
}

function readVersionMap(value: unknown, where: string): Record<string, number> {
  if (!isRecord(value)) invalidStoredFlow(`${where} basedOn must be an object`);
  const basedOn: Record<string, number> = {};
  for (const [stepId, version] of Object.entries(value)) {
    if (!isPositiveInteger(version)) {
      invalidStoredFlow(`${where} basedOn for ${stepId} must be a version number`);
    }
    basedOn[stepId] = version;
  }
  return basedOn;
}

function readMaterialSlot(value: unknown, where: string): PromptUnitMaterialSlot {
  if (!isRecord(value)) invalidStoredFlow(`${where} is not an object`);
  const kind = value.kind;
  if (kind !== "first-frame" && kind !== "last-frame" && kind !== "reference") {
    invalidStoredFlow(`${where} kind is invalid`);
  }
  const index = readOptionalPositiveInteger(value.index, `${where} index`);
  const fileName = readOptionalStoredImageName(
    value.fileName,
    `${where} file name`,
  );
  const label = readOptionalText(value.label, `${where} label`);
  const description = readOptionalText(value.description, `${where} description`);
  return {
    kind,
    ...(index === undefined ? {} : { index }),
    ...(fileName === undefined ? {} : { fileName }),
    ...(label === undefined ? {} : { label }),
    ...(description === undefined ? {} : { description }),
  };
}

/**
 * Materials are the branch a unit step plans for, so the mode and its slot list
 * are both required: a slot-less object cannot say what the unit still needs.
 */
function readUnitMaterials(value: unknown, where: string): PromptUnitMaterials {
  if (!isRecord(value)) invalidStoredFlow(`${where} materials are not an object`);
  const { mode, slots } = value;
  if (mode !== "text" && mode !== "first-frame" && mode !== "first-last" && mode !== "references") {
    invalidStoredFlow(`${where} materials mode is invalid`);
  }
  const referenceCount = readOptionalPositiveInteger(
    value.referenceCount,
    `${where} materials referenceCount`,
  );
  if (!Array.isArray(slots)) {
    invalidStoredFlow(`${where} materials slots must be an array`);
  }
  const parsedSlots: PromptUnitMaterialSlot[] = [];
  slots.forEach((slot: unknown, index: number) => {
    parsedSlots.push(readMaterialSlot(slot, `${where} materials slot ${index}`));
  });
  return {
    mode,
    ...(referenceCount === undefined ? {} : { referenceCount }),
    slots: parsedSlots,
  };
}

function isRunSnapshot(value: unknown): value is PromptScriptRunSnapshot {
  if (!isRecord(value)) return false;
  return (
    typeof value.modelId === "string" &&
    value.modelId.trim().length > 0 &&
    typeof value.generatedAt === "string" &&
    value.generatedAt.trim().length > 0
  );
}

/** Keeps extra run fields as stored; only the identity of the run is required. */
function readRunSnapshot(value: unknown, where: string): PromptScriptRunSnapshot {
  if (!isRunSnapshot(value)) invalidStoredFlow(`${where} run snapshot is invalid`);
  return value;
}

/** One stored step version: the text a step produced and what it was based on. */
function readVersion(value: unknown, where: string): PromptFlowVersion {
  if (!isRecord(value)) invalidStoredFlow(`${where} is not an object`);
  const {
    version,
    text,
    createdAt,
    basedOn,
    materials,
    dialogue,
    aspectRatio,
    resolution,
    run,
  } = value;
  if (!isPositiveInteger(version)) {
    invalidStoredFlow(`${where} must be a positive version number`);
  }
  if (typeof text !== "string") invalidStoredFlow(`${where} text must be a string`);
  if (typeof createdAt !== "string") {
    invalidStoredFlow(`${where} createdAt must be a string`);
  }
  return {
    version,
    text,
    createdAt,
    ...(basedOn === undefined ? {} : { basedOn: readVersionMap(basedOn, where) }),
    ...(materials === undefined
      ? {}
      : { materials: readUnitMaterials(materials, where) }),
    ...(dialogue === undefined
      ? {}
      : { dialogue: readDialogue(dialogue, `${where} dialogue`) }),
    ...(aspectRatio === undefined
      ? {}
      : { aspectRatio: readOptionalText(aspectRatio, `${where} aspectRatio`) }),
    ...(resolution === undefined
      ? {}
      : { resolution: readOptionalText(resolution, `${where} resolution`) }),
    ...(run === undefined ? {} : { run: readRunSnapshot(run, where) }),
  };
}

function readVersionList(value: unknown, stepLabel: string): PromptFlowVersion[] {
  if (!Array.isArray(value)) {
    invalidStoredFlow(`${stepLabel} versions must be an array`);
  }
  const versions: PromptFlowVersion[] = [];
  value.forEach((entry: unknown, index: number) => {
    versions.push(readVersion(entry, `${stepLabel} version at index ${index}`));
  });
  return versions;
}

function readFlowStep(value: unknown, index: number): PromptFlowStep {
  if (!isRecord(value)) invalidStoredFlow(`template step ${index} is not an object`);
  const { id, title, kind, dependsOn } = value;
  if (typeof id !== "string" || !id.trim()) {
    invalidStoredFlow(`template step ${index} id is required`);
  }
  if (typeof title !== "string" || !title.trim()) {
    invalidStoredFlow(`template step ${id} title is required`);
  }
  if (kind !== "text" && kind !== "unit") {
    invalidStoredFlow(`template step ${id} kind is invalid`);
  }
  const optional = readOptionalBoolean(
    value.optional,
    `template step ${id} optional`,
  );
  const guidance = readOptionalText(
    value.guidance,
    `template step ${id} guidance`,
  );
  let params: PromptFlowStepParams | undefined;
  try {
    params = parsePromptFlowStepParams(value.params, id);
  } catch (cause) {
    invalidStoredFlow(cause instanceof Error ? cause.message : String(cause));
  }
  return {
    id: id.trim(),
    title: title.trim(),
    kind,
    ...(optional === true ? { optional: true } : {}),
    dependsOn: readStringArray(dependsOn, `template step ${id} dependsOn`),
    ...(guidance === undefined ? {} : { guidance }),
    ...(params === undefined ? {} : { params }),
  };
}

/**
 * Reads a stored template snapshot. Steps stay linear: a dependency may only
 * name an earlier step, because the template order is the execution order.
 */
function readTemplate(value: unknown): PromptFlowTemplate {
  if (!isRecord(value)) invalidStoredFlow("template is not an object");
  const { id, title, version, steps } = value;
  if (typeof id !== "string" || !id.trim()) {
    invalidStoredFlow("template id is required");
  }
  if (typeof title !== "string" || !title.trim()) {
    invalidStoredFlow("template title is required");
  }
  if (!isPositiveInteger(version)) {
    invalidStoredFlow("template version must be a positive integer");
  }
  if (!Array.isArray(steps) || steps.length === 0) {
    invalidStoredFlow("template needs at least one step");
  }
  const parsed: PromptFlowStep[] = [];
  steps.forEach((step: unknown, index: number) => {
    parsed.push(readFlowStep(step, index));
  });
  const earlier: PromptFlowStep[] = [];
  for (const step of parsed) {
    if (earlier.some((previous) => previous.id === step.id)) {
      invalidStoredFlow(`template step id is duplicate: ${step.id}`);
    }
    for (const dependency of step.dependsOn) {
      if (!earlier.some((previous) => previous.id === dependency)) {
        invalidStoredFlow(
          `template step ${step.id} depends on an unknown or later step: ${dependency}`,
        );
      }
    }
    earlier.push(step);
  }
  return { id: id.trim(), title: title.trim(), version, steps: parsed };
}

/** Every template step needs a chain, and no chain may name a step that left. */
function readVersionChains(
  value: unknown,
  steps: readonly PromptFlowStep[],
): Record<string, PromptFlowVersion[]> {
  if (!isRecord(value)) invalidStoredFlow("versions must be an object");
  const known = new Set(steps.map((step) => step.id));
  for (const stepId of Object.keys(value)) {
    if (!known.has(stepId)) {
      invalidStoredFlow(`versions names an unknown step: ${stepId}`);
    }
  }
  const chains: Record<string, PromptFlowVersion[]> = {};
  for (const step of steps) {
    const stored = value[step.id];
    chains[step.id] = stored === undefined ? [] : readVersionList(stored, `step ${step.id}`);
  }
  return chains;
}

function readDialogue(
  value: unknown,
  where: string,
): PromptUnitDialogue | undefined {
  if (value === undefined) return undefined;
  if (value !== "required" && value !== "optional" && value !== "none") {
    invalidStoredFlow(`${where} dialogue must be required, optional, or none`);
  }
  return value;
}

function readStepSettings(
  value: unknown,
  where: string,
): PromptFlowStepSettings {
  if (!isRecord(value)) invalidStoredFlow(`${where} settings are not an object`);
  const shotCount = readOptionalPositiveInteger(
    value.shotCount,
    `${where} shotCount`,
  );
  const durationSeconds = readOptionalPositiveInteger(
    value.durationSeconds,
    `${where} durationSeconds`,
  );
  const materials =
    value.materials === undefined
      ? undefined
      : readUnitMaterials(value.materials, where);
  const dialogue = readDialogue(value.dialogue, `${where} dialogue`);
  const aspectRatio = readOptionalText(value.aspectRatio, `${where} aspectRatio`);
  const resolution = readOptionalText(value.resolution, `${where} resolution`);
  return {
    ...(shotCount === undefined ? {} : { shotCount }),
    ...(durationSeconds === undefined ? {} : { durationSeconds }),
    ...(materials === undefined ? {} : { materials }),
    ...(dialogue === undefined ? {} : { dialogue }),
    ...(aspectRatio === undefined ? {} : { aspectRatio }),
    ...(resolution === undefined ? {} : { resolution }),
  };
}

function readSettings(
  value: unknown,
  steps: readonly PromptFlowStep[],
): Record<string, PromptFlowStepSettings> | undefined {
  if (!isRecord(value)) invalidStoredFlow("settings must be an object");
  const known = new Set(steps.map((step) => step.id));
  const settings: Record<string, PromptFlowStepSettings> = {};
  for (const [stepId, raw] of Object.entries(value)) {
    if (!known.has(stepId)) {
      invalidStoredFlow(`settings names an unknown step: ${stepId}`);
    }
    const parsed = readStepSettings(raw, `step ${stepId}`);
    if (Object.keys(parsed).length > 0) settings[stepId] = parsed;
  }
  return Object.keys(settings).length > 0 ? settings : undefined;
}

function readSkipped(
  value: unknown,
  steps: readonly PromptFlowStep[],
): string[] {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const skipped = readStringArray(value, "skipped");
  for (const stepId of skipped) {
    const step = byId.get(stepId);
    if (!step) invalidStoredFlow(`skipped names an unknown step: ${stepId}`);
    if (step.optional !== true) {
      invalidStoredFlow(`skipped names a required step: ${stepId}`);
    }
  }
  return skipped;
}

/**
 * A stored owner is optional: a legacy flow and a flow created without a Skill
 * carry none. A present value must be a Skill id, because a blank or non-string
 * owner would otherwise become a binding the user never confirmed. Writers must
 * omit the field when there is no owner instead of serializing `null`: only an
 * absent field reads as unowned.
 */
function readOptionalOwnerSkillId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) {
    invalidStoredFlow("ownerSkillId must be a non-empty string");
  }
  return value.trim();
}

/** Reads a stored v2 flow, rejecting a document that does not match the contract. */
function readPromptFlow(value: Record<string, unknown>): PromptFlow {
  if (value.schemaVersion !== PROMPT_FLOW_SCHEMA_VERSION) {
    invalidStoredFlow(`schemaVersion must be ${PROMPT_FLOW_SCHEMA_VERSION}`);
  }
  const template = readTemplate(value.template);
  const versions = readVersionChains(value.versions, template.steps);
  const ownerSkillId = readOptionalOwnerSkillId(value.ownerSkillId);
  const settings =
    value.settings === undefined
      ? undefined
      : readSettings(value.settings, template.steps);
  const skipped =
    value.skipped === undefined
      ? []
      : readSkipped(value.skipped, template.steps);
  return {
    schemaVersion: PROMPT_FLOW_SCHEMA_VERSION,
    template,
    versions,
    ...(ownerSkillId === undefined ? {} : { ownerSkillId }),
    ...(settings === undefined ? {} : { settings }),
    ...(skipped.length === 0 ? {} : { skipped }),
  };
}

/**
 * Legacy scene settings land on the steps that own them: the shot count drives
 * the storyboard step, the unit length and material branch drive the unit step.
 */
function legacyFlowSettings(
  value: unknown,
): Record<string, PromptFlowStepSettings> | undefined {
  if (!isRecord(value)) return undefined;
  const { shotCount, durationSeconds, materials } = value;
  const settings: Record<string, PromptFlowStepSettings> = {};
  if (shotCount !== undefined) {
    if (!isPositiveInteger(shotCount)) {
      invalidStoredFlow("legacy settings shotCount must be a positive integer");
    }
    settings[LEGACY_SHOT_COUNT_STEP_ID] = { shotCount };
  }
  const unit: PromptFlowStepSettings = {};
  if (durationSeconds !== undefined) {
    if (!isPositiveInteger(durationSeconds)) {
      invalidStoredFlow(
        "legacy settings durationSeconds must be a positive integer",
      );
    }
    unit.durationSeconds = durationSeconds;
  }
  if (materials !== undefined) {
    unit.materials = readUnitMaterials(materials, "legacy unit step");
  }
  if (Object.keys(unit).length > 0) settings[LEGACY_UNIT_STEP_ID] = unit;
  return Object.keys(settings).length > 0 ? settings : undefined;
}

/**
 * Reads a stored flow of either shape. A v2 flow is validated and normalized; a
 * legacy four-stage flow is mapped onto `LEGACY_FLOW_TEMPLATE` with its version
 * chains and `basedOn` keys intact, so an upgraded session keeps its history and
 * its version numbering. A legacy version that cannot be read is an error naming
 * the step and index, never a silently dropped entry. A migrated legacy flow
 * carries no owner, because the four stages are not one Skill's method.
 * Anything that is not a flow document returns null.
 */
export function migrateLegacyScriptFlow(value: unknown): PromptFlow | null {
  if (!isRecord(value)) return null;
  if (value.schemaVersion !== undefined) {
    if (value.schemaVersion !== PROMPT_FLOW_SCHEMA_VERSION) return null;
    return readPromptFlow(value);
  }
  if (!isRecord(value.versions)) return null;
  const settings = legacyFlowSettings(value.settings);
  const shotCount =
    settings?.[LEGACY_SHOT_COUNT_STEP_ID]?.shotCount ?? DEFAULT_SCRIPT_SHOT_COUNT;
  const template = legacyFlowTemplate(shotCount);
  const knownStages = new Set(template.steps.map((step) => step.id));
  for (const stageId of Object.keys(value.versions)) {
    if (!knownStages.has(stageId)) {
      invalidStoredFlow(`legacy versions names an unknown stage: ${stageId}`);
    }
  }
  const versions: Record<string, PromptFlowVersion[]> = {};
  for (const step of template.steps) {
    const stored = value.versions[step.id];
    versions[step.id] =
      stored === undefined ? [] : readVersionList(stored, `legacy step ${step.id}`);
  }
  return {
    schemaVersion: PROMPT_FLOW_SCHEMA_VERSION,
    template,
    versions,
    ...(settings === undefined ? {} : { settings }),
  };
}
