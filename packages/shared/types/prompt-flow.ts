import type {
  PromptScriptRunSnapshot,
  PromptUnitDialogue,
  PromptUnitMaterialMode,
  PromptUnitMaterials,
} from "./prompt-orchestrator";

/** Version of the Skill-owned flow template contract stored in `flow.json`. */
export const PROMPT_FLOW_SCHEMA_VERSION = 2;

/**
 * Template id of a migrated four-stage flow. It is not tied to one Skill's
 * method, so it is the only template a flow may stay unowned on. The id is
 * reserved: an authored `flow.json` cannot claim it.
 */
export const LEGACY_FLOW_TEMPLATE_ID = "legacy-four-stage";

export type PromptFlowStepKind = "text" | "unit";

export interface PromptFlowStepParams {
  durationSeconds?: number;
  shotCount?: number;
  dialogue?: PromptUnitDialogue;
  aspectRatio?: string;
  resolution?: string;
  /** Default material branch the Skill expects this unit to use. */
  imageMode?: PromptUnitMaterialMode;
}

export interface PromptFlowStep {
  id: string;
  title: string;
  kind: PromptFlowStepKind;
  /** A skipped optional step does not block later steps. */
  optional?: boolean;
  /** Ids of earlier steps only; templates are linear. */
  dependsOn: string[];
  guidance?: string;
  /** Unit defaults declared by the Skill; user settings override them. */
  params?: PromptFlowStepParams;
}

export interface PromptFlowTemplate {
  id: string;
  title: string;
  version: number;
  steps: PromptFlowStep[];
}

export interface PromptFlowVersion {
  version: number;
  text: string;
  createdAt: string;
  /** Upstream step ids mapped to the version each text was written against. */
  basedOn?: Record<string, number>;
  /** Unit step only: the material branch this version was planned for. */
  materials?: PromptUnitMaterials;
  /** Unit step only: dialogue requirement this version was written against. */
  dialogue?: PromptUnitDialogue;
  aspectRatio?: string;
  resolution?: string;
  /** Unit step only: what produced this text, kept for audit and re-run. */
  run?: PromptScriptRunSnapshot;
}

export interface PromptFlowStepSettings {
  /** Shots a storyboard step must produce (1–60). */
  shotCount?: number;
  /** Target clip length of one unit in whole seconds (1–15). */
  durationSeconds?: number;
  /** Material branch for a unit step, with the state of each slot. */
  materials?: PromptUnitMaterials;
  /** Spoken-dialogue requirement for a unit step. */
  dialogue?: PromptUnitDialogue;
  aspectRatio?: string;
  resolution?: string;
}

export interface PromptFlow {
  schemaVersion: typeof PROMPT_FLOW_SCHEMA_VERSION;
  /**
   * Skill the flow was created from, written when it is created from that
   * Skill's template. Absent on a legacy four-stage flow, which does not depend
   * on one Skill's method, and on a flow created before the Skill was known;
   * such a flow is bound before it runs instead of guessing an owner.
   */
  ownerSkillId?: string;
  template: PromptFlowTemplate;
  /** One version chain per step id; old versions stay in place. */
  versions: Record<string, PromptFlowVersion[]>;
  /** Scene settings that belong to the flow rather than to one version. */
  settings?: Record<string, PromptFlowStepSettings>;
  /** Step ids the user chose to skip. */
  skipped?: string[];
}
