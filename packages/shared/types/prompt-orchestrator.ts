import type {
  PromptModelProfileKind,
  PromptTermDomain,
  PromptTermValidationStatus,
} from "./prompt-vocab";
import type {
  PromptMossLayoutDraft,
  PromptMossLayoutResult,
} from "./prompt-moss-layout";
import type {
  PromptKnowledgeContractGroup,
  PromptKnowledgeModuleLayer,
  PromptKnowledgeModuleRole,
} from "./prompt-knowledge";
import type { PromptTaskContract } from "./prompt-task-contract";

export type PromptOrchestrationMode =
  | "expand"
  | "professional"
  | "polish"
  | "reverse"
  | "edit"
  | "random"
  | "json"
  | "lora"
  | "video-text"
  | "video-frames"
  | "video-multi-reference"
  | "video-long"
  | "video-short-drama"
  | "video-beat";

export type PromptCreativityLayer = "fixed" | "flexible" | "optional";
export type PromptOrchestrationSkill =
  | "moodyMoss"
  | "moss"
  | "k2"
  | "minimaxH3";
export type PromptOrchestrationOutputFormat =
  | "caption"
  | "tags"
  | "layout"
  | "h3"
  | "agent-system";
export type PromptGuidanceMode = "agent-led" | "human-led";

/** Where an artist name can actually take effect. */
export type PromptArtistPipeline =
  | "anima"
  | "kaloscope"
  | "moss"
  | "k2"
  | "h3"
  | "unknown";

export type PromptEntitySignal =
  | "at-prefix"
  | "series-qualified"
  | "quoted"
  | "cjk"
  | "alias";

export type PromptEntityStatus = "resolved" | "ambiguous" | "unresolved";

/**
 * One recognized identity. Multiple stored rows (a name-only row and a
 * name+appearance bundle) collapse into one identity; the bundle is never used
 * as the identity value.
 */
export interface PromptEntityCandidate {
  identityKey: string;
  displayName: string;
  category: string;
  subcategory: string | null;
  series: string | null;
  zh: string | null;
  termIds: string[];
  /** True when a stored row appends an appearance list after the name. */
  hasAppearanceBundle: boolean;
  validationStatus: PromptTermValidationStatus;
}

export interface PromptEntityMention {
  text: string;
  /** Character offsets into the original prompt. */
  start: number;
  end: number;
  /** How the mention was recognized; `alias` means a plain dictionary hit. */
  signal: PromptEntitySignal;
}

/**
 * Exact/alias identity lookup for one mention. `ambiguous` carries candidates
 * instead of a guess; `unresolved` keeps the user's text verbatim.
 */
export interface PromptEntityResolution {
  mention: PromptEntityMention;
  status: PromptEntityStatus;
  /** Preferred stored row; absent when ambiguous or unresolved. */
  termId?: string;
  displayName?: string;
  candidates: PromptEntityCandidate[];
  reason: string;
}

export type PromptRouteSegmentKind =
  | "named-entity"
  | "trigger"
  | "constrained"
  | "atomic-tag"
  | "prose";

export interface PromptRouteSegment {
  kind: PromptRouteSegmentKind;
  text: string;
  /** Identity, trigger and parameter text must survive verbatim. */
  verbatim: boolean;
  allowCreate: boolean;
  negated: boolean;
  relation: boolean;
}

/** Which retrieval path the input needs, and what the model may not invent. */
export interface PromptRoutePlan {
  path: "lexical" | "entity-only" | "hybrid";
  segments: PromptRouteSegment[];
  allowCreate: boolean;
  /** Categories automatic retrieval must never query for this input. */
  forbiddenCategories: string[];
  warnings: string[];
}

export interface PromptArtistInjection {
  artistName: string;
  bank: string;
  styleGuidance: number;
  adapterStrength: number;
  baseModel: string;
}

export interface PromptArtistRoute {
  pipeline: PromptArtistPipeline;
  termId: string;
  artistName: string;
  /** Token written into the prompt body; null means it must stay out of text. */
  promptToken: string | null;
  injection: PromptArtistInjection | null;
  reason: string;
}

export interface PromptOrchestrationCanvas {
  width: number;
  height: number;
}

export interface PromptRandomConstraints {
  subject: string;
  setting: string;
  seed?: string | number;
}

export interface PromptVideoOrchestrationInput {
  durationSeconds?: number;
  shotCount?: number;
  style?: string;
  action?: string;
  cameraMotion?: string;
  lighting?: string;
  audio?: string;
  music?: string;
  dialogue?: string;
  referencePlan?: string;
  beatTimestamps?: string;
  continuity?: string;
}

/** Upstream facts every target model shares; compiled once per run. */
export interface PromptSharedSemantics {
  subject?: string;
  action?: string;
  setting?: string;
  composition?: string;
  lighting?: string;
  palette?: string;
  continuity?: string;
constraints?: string[];
}

/** A script is a linear task: outline → script → storyboard → unit. */
export type PromptScriptStage = "outline" | "script" | "storyboard" | "unit";

/**
 * What a generation unit expects as input material. "text" needs no image;
 * the frame and reference modes do, and a unit can be planned before the user
 * has produced those images, so each slot carries its own state.
 */
export type PromptUnitMaterialMode = "text" | "first-frame" | "first-last" | "references";

export type PromptUnitMaterialKind = "first-frame" | "last-frame" | "reference";

/** Whether a unit must, may, or must not contain spoken dialogue. */
export type PromptUnitDialogue = "required" | "optional" | "none";

export interface PromptUnitMaterialSlot {
  kind: PromptUnitMaterialKind;
  /** 1-based position for reference slots; absent for frame slots. */
  index?: number;
  /**
   * File name inside the app images directory. Absent means the slot is still
   * waiting for the user; the image itself is never sent by this feature.
   */
  fileName?: string;
  /** Original file name, kept for display. */
  label?: string;
  /** Text derived from the image, safe to send to a text model. */
  description?: string;
}

export interface PromptUnitMaterials {
  mode: PromptUnitMaterialMode;
  /** Reference images the mode expects when mode is "references" (1–9). */
  referenceCount?: number;
  slots: PromptUnitMaterialSlot[];
}

export interface PromptScriptVersion {
  /** 1-based, monotonic per stage. */
  version: number;
  text: string;
  createdAt: string;
  /** Upstream stage versions this text was written against. */
  basedOn?: Partial<Record<PromptScriptStage, number>>;
  /** Unit stage only: the material branch this version was planned for. */
  materials?: PromptUnitMaterials;
  /** Unit stage only: what produced this text, kept for audit and re-run. */
  run?: PromptScriptRunSnapshot;
}

/**
 * Observable facts about the generation that produced one unit version. It is
 * a record of the run, never the model's own narration of it.
 */
export interface PromptScriptRunSnapshot {
  /** Chat or image model config id that wrote the unit text. */
  modelId: string;
  /** Target clip length the unit was written for, when the stage declares one. */
  durationSeconds?: number;
  /** True when the answer was cut off at the output token limit. */
  truncated?: boolean;
  /** Complete-prompt token budget the run planned against. */
  budgetTotal?: number;
  /** Context window the run was planned within. */
  contextTokens?: number;
  elapsedMs?: number;
  generatedAt: string;
}

export interface PromptScriptFlow {
  /** One version chain per stage; old versions stay in place. */
  versions: Record<PromptScriptStage, PromptScriptVersion[]>;
  /**
   * Scene settings that belong to the flow rather than to one version, so a
   * reload keeps them. Absent means the defaults apply.
   */
  settings?: PromptScriptSettings;
}

export interface PromptScriptSettings {
  /** Shots this scene's storyboard must produce (1–60). */
  shotCount?: number;
  /** Material branch for the generation unit, with the state of each slot. */
  materials?: PromptUnitMaterials;
  /** Target clip length of one unit in whole seconds (1–15). */
  durationSeconds?: number;
}

export interface PromptOrchestrationInput {
  /** User intent, source prompt, or textual reference for reverse mode. */
  prompt?: string;
  /**
   * Material from the previous step or the current stage (outline text, scene
   * beats, upstream output). It is context, not an instruction: the model must
   * not rewrite it unless the task explicitly asks to revise that text.
   */
  stepContext?: string;
  /** Which script stage produced this run; drives the stage output contract. */
  stage?: PromptScriptStage;
  /** Shots the storyboard stage must produce; wins over numbers in the intent. */
  shotCount?: number;
  /** Material branch the unit stage is planned for; ignored by other stages. */
  unitMaterials?: PromptUnitMaterials;
  /** Dialogue requirement for a unit step; ignored by other stages. */
  dialogueRequirement?: PromptUnitDialogue;
  /** Output aspect ratio declared by the unit step, e.g. 16:9. */
  unitAspectRatio?: string;
  /** Output resolution declared by the unit step, e.g. 1920x1080. */
  unitResolution?: string;
  mode?: PromptOrchestrationMode;
  /** Image model id used for applicable_models filtering. */
  modelId?: string;
  /**
   * Target pipeline for artist routing. Anima consumes `@artist`; Kaloscope
   * takes the artist as node parameters; MOSS/Krea2 do not parse `@`.
   * Omitted derives from `skill` and falls back to `unknown`.
   */
  targetPipeline?: PromptArtistPipeline;
  /** Optional series filter; generic terms remain eligible. */
  series?: string;
  /** Specific subject domain also includes shared descriptors. */
  domain?: PromptTermDomain;
  outputFormat?: PromptOrchestrationOutputFormat;
  canvas?: PromptOrchestrationCanvas;
  /** Native editable MOSS layout; normalized boxes are compiled deterministically. */
  layout?: PromptMossLayoutDraft;
  loraIds?: string[];
  categories?: string[];
  selectedTermIds?: string[];
  lockedTermIds?: string[];
  /** Optional material: the model may reuse, adapt or ignore these terms. */
  referenceTermIds?: string[];
  excludedTermIds?: string[];
  fixedDetails?: string[];
  constraints?: string[];
  editInstruction?: string;
  random?: PromptRandomConstraints;
  /** HTTP(S) image URLs or data:image URLs, used by reverse mode. */
  imageUrls?: string[];
  candidateLimitPerCategory?: number;
  validatedOnly?: boolean;
  skill?: PromptOrchestrationSkill;
  /** Human-led keeps explicit vocabulary selections central and disables automatic additions by default. */
  guidanceMode?: PromptGuidanceMode;
  /**
   * Extra system-layer instruction applied on top of the rule card, such as a
   * house style, camera language, or required action beats. It steers the
   * composition and is never copied verbatim into the final prompt.
   */
  systemPromptLayer?: string;
  /** Title of the saved prompt or preset the layer came from, for provenance display. */
  systemPromptLayerSource?: string;
  /** Writing preset id; recorded for provenance, never used to authorize content. */
  systemPromptLayerPresetId?: string;
  /**
   * Context window the layer must fit in. Local runs use the engine setting;
   * cloud runs must declare it explicitly instead of assuming a model window.
   */
  systemPromptLayerContextSize?: number;
  /** Output tokens reserved so the layer cannot eat the answer budget. */
  systemPromptLayerOutputReserve?: number;
  /**
   * Imported knowledge modules appended to the writing layer. They share the
   * same token budget as `systemPromptLayer` and are never executed.
   */
  knowledgeModules?: PromptKnowledgeModuleSelection[];
  /**
   * Content range for the rule card. Absent or false keeps the all-ages
   * default; true allows the explicit adult branch of the skill contract.
   * It permits a branch, it never forces one.
   */
  allowAdult?: boolean;
  /** Director color cards (reference layer), at most three per run. */
  referenceStyles?: PromptReferenceStyleInput[];
  /** Adds a structured payload without turning JSON into a separate authoring task. */
  includePayload?: boolean;
  /** Estimated automatic-vocabulary budget; explicit user selections are retained. */
  vocabularyTokenBudget?: number;
  video?: PromptVideoOrchestrationInput;
  /** Shared scene facts; when present they are compiled ahead of the rule card. */
  sharedSemantics?: PromptSharedSemantics;
}

/**
 * One imported knowledge module selected for this run. Only the text is used;
 * module ids are recorded in provenance so the result panel can show sources.
 */
export interface PromptKnowledgeModuleSelection {
  id: string;
  packId?: string;
  packName?: string;
  moduleKey: string;
  title: string;
  layer?: PromptKnowledgeModuleLayer;
  /** Contract modules declare which project group they drive. */
  role?: PromptKnowledgeModuleRole;
  /** Present when role is `contract`; one group may have one primary pack. */
  contractGroups?: PromptKnowledgeContractGroup[];
  /** Estimated tokens from the import preview; the orchestrator re-checks. */
  tokens?: number;
  content: string;
}

/**
 * One selected director color card. Reference styles are injected as a compact
 * visual-direction block, never as P/S/H writing-layer modules.
 */
export interface PromptReferenceStyleInput {
  id: string;
  nameZh: string;
  nameEn?: string;
  category: string;
  summary: string;
  palette: string[];
  style?: {
    lighting?: string;
    framing?: string;
    grading?: string;
    avoid?: string[];
  };
}

export type PromptTermSelectionReason = "explicit" | "relevance" | "random" | "reference";

export interface PromptSelectedTerm {
  id: string;
  category: string;
  en: string;
  zh: string | null;
  series: string | null;
  template: string | null;
  source: string | null;
  validationStatus: PromptTermValidationStatus;
  locked: boolean;
  selectionReason: PromptTermSelectionReason;
}

export type PromptTermDecisionStrategy = "reuse" | "adapt" | "create" | "ignore";

export interface PromptTermDecisionTerm {
  id: string;
  category: string;
  en: string;
  zh: string | null;
}

/** Auditable knowledge-use decision for one semantic slot in a polished prompt. */
export interface PromptTermDecision {
  slotId: string;
  category: string;
  sourceText: string;
  strategy: PromptTermDecisionStrategy;
  terms: PromptTermDecisionTerm[];
  /** Empty only for ignore; create intentionally has no vocabulary terms. */
  output: string;
  rationale: string;
  /**
   * `model` means the LLM chose the strategy; `policy` means Core derived it
   * from explicit selections and field usage in modes without model decisions.
   */
  origin?: "model" | "policy";
}

export interface PromptRetrievalSummary {
  rounds: number;
  queryCount: number;
  candidateCount: number;
}

export type PromptRetrievalCandidateStatus =
  | "presented"
  | "avoid"
  | "duplicate"
  | "conflict"
  | "budget"
  | "relation"
  | "collapsed";

/** One candidate observed by the retrieval policy and its actual disposition. */
export interface PromptRetrievalCandidateTrace {
  id: string;
  en: string;
  zh?: string | null;
  match?: "exact" | "phrase" | "lexical";
  relation?: "equivalent" | "narrower" | "broader" | "related" | "opposite";
  score?: number;
  status: PromptRetrievalCandidateStatus;
  reason?: string;
}

/** A real search issued during one assistant round. */
export interface PromptRetrievalSearchTrace {
  round: number;
  origin: "model" | "policy";
  slotId: string;
  category: string;
  query: string;
  alternateQuery?: string;
  purpose: "resolve" | "compare" | "inspire";
  depth: "exact" | "focused" | "exploratory";
  status: "match" | "no_match" | "budget_exceeded" | "forbidden";
  escalated: boolean;
  truncated: boolean;
  candidates: PromptRetrievalCandidateTrace[];
}

/** Exact identity lookup; ambiguous candidates are shown without guessing. */
export interface PromptIdentityLookupTrace {
  round: number;
  origin: "model" | "policy";
  term: string;
  status: "resolved" | "ambiguous" | "unresolved" | "budget_exceeded";
  displayName?: string;
  candidates: Array<{
    displayName: string;
    category: string;
    series: string | null;
    zh: string | null;
  }>;
}

export interface PromptRetrievalToolErrorTrace {
  round: number;
  tool: string;
  error: string;
  message: string;
}

export interface PromptRetrievalFallbackTrace {
  from: string;
  to: string;
  reason: string;
}

/** Observable execution evidence, not a model chain-of-thought transcript. */
export interface PromptRetrievalTrace {
  searches: PromptRetrievalSearchTrace[];
  identities: PromptIdentityLookupTrace[];
  errors: PromptRetrievalToolErrorTrace[];
  fallbacks: PromptRetrievalFallbackTrace[];
}

export interface PromptModelDirective {
  modelId: string;
  kind: PromptModelProfileKind;
  triggerWords: string[];
  weightRange: string | null;
}

export type PromptFieldSource =
  | "user"
  | "vocabulary"
  | "model-profile"
  | "llm";

export interface PromptOrchestrationField {
  name: string;
  value: string;
  layer: PromptCreativityLayer;
  source: PromptFieldSource;
  rationale?: string;
  termId?: string;
}

export interface DesktopPromptOrchestrationRequest {
  input: PromptOrchestrationInput;
  /** Existing PromptHub chat model config id; omitted uses mainText/default. */
  llmModelId?: string;
  /** Stream events are tagged with this id; generated by the renderer per run. */
  runId?: string;
}

export type PromptOrchestratorStreamStage = "planning" | "retrieval" | "compose";

export type PromptOrchestratorStreamEvent =
  | {
      type: "phase";
      stage: PromptOrchestratorStreamStage;
      round: number;
      detail?: string;
    }
  | { type: "delta"; text: string }
  | { type: "structure"; fields: string[]; percent: number }
  | {
      type: "stats";
      mode: "stream" | "buffered";
      firstTokenMs?: number;
      completionTokens?: number;
      tokensPerSecond?: number;
      source: "provider" | "estimate";
    };

export interface PromptOrchestratorStreamEnvelope {
  runId: string;
  event: PromptOrchestratorStreamEvent;
}

export type PromptOrchestratorIPCReply<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string } };

export interface DesktopPromptSkillGenerationRequest
  extends DesktopPromptOrchestrationRequest {
  /** Optional slug; the generator normalizes model-derived names when omitted. */
  skillName?: string;
}

export interface DesktopPromptLayoutCaptionRequest {
  draft: PromptMossLayoutDraft;
  /** Overall scene intent used to fill empty per-box descriptions. */
  intent?: string;
  /** Existing PromptHub chat model config id; omitted uses mainText/default. */
  llmModelId?: string;
  /** Cancellation id, matching prompt:orchestrator:cancel. */
  runId?: string;
}

export interface DesktopPromptLayoutReverseRequest {
  images: string[];
  canvas: { width: number; height: number };
  intent?: string;
  llmModelId?: string;
  runId?: string;
}

export type PromptSkillReferenceKind =
  | "rule-card"
  | "vocabulary"
  | "model-profile";

export interface PromptSkillReferenceItem {
  kind: PromptSkillReferenceKind;
  id: string;
  label: string;
  content: string;
  validationStatus?: PromptTermValidationStatus;
}

export interface PromptSkillSuggestion {
  title: string;
  content: string;
  rationale?: string;
}

export interface PromptSkillDraft {
  name: string;
  description: string;
  ruleCard: PromptOrchestrationSkill;
  content: string;
  references: PromptSkillReferenceItem[];
  suggestions: PromptSkillSuggestion[];
  warnings: string[];
  status: "complete" | "degraded";
}

export interface PromptTokenMetrics {
  initialPromptTokens: number;
  completePromptTokens: number;
  vocabularyEstimatedTokens: number;
  method: "llm-tokenizer" | "estimate";
}

export interface PromptVocabularySearchItem {
  id: string;
  category: string;
  subcategory: string | null;
  en: string;
  zh: string | null;
  series: string | null;
  template: string | null;
  /** Subject domain; omitted rows are treated as shared by older callers. */
  domain?: PromptTermDomain;
  validationStatus: PromptTermValidationStatus;
  /** Local reference picture bound to the term; display-only, never injected. */
  visual?: { boardId: string; label: string | null } | null;
}

export interface PromptVocabularySearchInput {
  query?: string;
  category?: string;
  series?: string;
  /** Import source such as `female-appearance-atlas`; omitted searches every source. */
  source?: string;
  /** Specific domain also matches `shared` terms; omit to search every domain. */
  domain?: PromptTermDomain;
  limit?: number;
}

export interface PromptVocabularyBrowseInput extends PromptVocabularySearchInput {
  /** Empty string selects rows without a subcategory; omitted keeps every subcategory. */
  subcategory?: string;
  offset?: number;
  translation?: "all" | "missing" | "translated";
  /** Page order. `newest` uses the import time, since terms carry no usage log yet. */
  sort?: "alpha" | "length" | "newest";
}

export interface PromptVocabularyCategoryCount {
  category: string;
  count: number;
}

export interface PromptVocabularySourceCount {
  source: string;
  count: number;
}

export interface PromptVocabularySubcategoryCount {
  subcategory: string | null;
  count: number;
}

/** Database-backed page with exact counts, never a truncated 5000-row estimate. */
export interface PromptVocabularyBrowseResult {
  items: PromptVocabularySearchItem[];
  total: number;
  offset: number;
  limit: number;
  categories: PromptVocabularyCategoryCount[];
  subcategories: PromptVocabularySubcategoryCount[];
  /** Rows with no Chinese value under the current filters, before subcategory selection. */
  missingTranslation: number;
}

/**
 * Exact lookup used by curated collections (style packs and preset combos).
 * Matching ignores case, underscores, escaped parentheses and extra spacing so
 * one reference resolves against whichever spelling the imported library uses.
 */
export interface PromptVocabularyResolveInput {
  terms: string[];
}

export interface PromptAlignmentSegment {
  id: string;
  text: string;
}

/**
 * One visual row of a side-by-side comparison. A row either pairs a source
 * sentence with a generated sentence, marks a generated sentence as new, or
 * shows a source sentence that produced no counterpart.
 */
export interface PromptAlignmentRow {
  id: string;
  /** Linked source sentence; null for sentences the assistant added. */
  leftId: string | null;
  /** Linked generated sentence; null for unmatched source sentences. */
  rightId: string | null;
  /** True when the generated sentence has no counterpart in the source text. */
  isNew: boolean;
}

export interface PromptAlignment {
  leftSegments: PromptAlignmentSegment[];
  rightSegments: PromptAlignmentSegment[];
  rows: PromptAlignmentRow[];
  /** "none" means one side was empty and no pairing could be computed. */
  method: "sentence-match" | "none";
}

export type PromptDecisionOrigin = "user" | "model" | "policy";

export type PromptProvenanceState =
  | "locked"
  | "recommended"
  | "reference"
  | "excluded"
  | "auto"
  | "random"
  | "resolved"
  | "ambiguous"
  | "unresolved";

export type PromptProvenanceOutcome =
  | "fixed"
  | "verbatim"
  | "adapted"
  | "absent"
  | "injected";

/**
 * One row of the cross-mode decision trail: every vocabulary term, resolved
 * identity, artist route and user constraint gets a state and an outcome, no
 * matter which mode produced the result.
 */
export interface PromptProvenanceEntry {
  /** Stable key: term id, `entity:<mention>`, `artist:<termId>` or `field:<name>`. */
  id: string;
  kind: "term" | "entity" | "artist" | "constraint" | "module" | "reference";
  label: string;
  state: PromptProvenanceState;
  outcome: PromptProvenanceOutcome;
  /** What actually entered the prompt; empty when absent or injected. */
  excerpt: string;
  origin: PromptDecisionOrigin;
  termId?: string;
  slotId?: string;
  strategy?: PromptTermDecisionStrategy;
  reason?: string;
}

export type PromptPickerTermState = "locked" | "recommended" | "reference" | "excluded";

/**
 * Picker rows persisted with the workspace. Only fields needed to render and
 * re-run the selection are stored; vocabulary content remains owned by
 * prompt_terms.
 */
export interface PromptOrchestratorWorkspaceTerm {
  id: string;
  category: string;
  subcategory: string | null;
  en: string;
  zh: string | null;
  series: string | null;
  template: string | null;
  validationStatus: PromptTermValidationStatus;
  state: PromptPickerTermState;
}

/** Durable selection and archive for the orchestrator workbench. */
export interface PromptOrchestratorWorkspaceState {
  prefabTerms: PromptOrchestratorWorkspaceTerm[];
  modelId: string;
  loraIds: string;
  /** Assembled writing layer text, persisted so a manual edit survives reload. */
  systemLayerText?: string;
  systemLayerSource?: string | null;
  writingPresetId?: string | null;
  writingPresetVariant?: PromptWritingLayerVariant;
  writingPresetSectionIds?: string[];
  /** Canvas draft (size and boxes) so a reload keeps the current layout. */
  mossLayout?: PromptMossLayoutDraft;
  /** Imported knowledge packs shown in the writing-layer picker. */
  knowledgePackIds?: string[];
  /** Selected knowledge modules appended to the writing layer. */
  knowledgeModuleIds?: string[];
  /** Project type used to pick one contract group (script/storyboard/novel). */
  knowledgeContractGroup?: PromptKnowledgeContractGroup;
  /** Selected director color cards; at most three per run. */
  referenceItemIds?: string[];
  /** Content range switch; absent or false keeps the all-ages default. */
  allowAdult?: boolean;
  /** Upstream facts shared by every target model, persisted with the workspace. */
  sharedSemantics?: PromptSharedSemantics;
  updatedAt?: string;
}

export type PromptWritingLayerVariant = "compressed" | "original";

export type PromptResultRating = "usable" | "unusable";

export type PromptResultFeedbackReason =
  | "intent-drift"
  | "subject-wrong"
  | "too-generic"
  | "too-specific"
  | "conflicting"
  | "style-off"
  | "format-broken"
  | "other";

export interface PromptResultFeedbackInput {
  rating: PromptResultRating;
  reasons: PromptResultFeedbackReason[];
  note?: string;
}

/** Stored result-level feedback; never upgrades term validation by itself. */
export interface PromptResultFeedbackRecord {
  id: string;
  createdAt: string;
  runId: string | null;
  mode: string;
  skill: string;
  outputFormat: string | null;
  guidanceMode: string | null;
  status: "complete" | "degraded";
  rating: PromptResultRating;
  reasons: PromptResultFeedbackReason[];
  note: string | null;
  promptExcerpt: string;
  resultExcerpt: string;
}

export interface CreatePromptResultFeedbackDTO {
  runId?: string | null;
  mode: string;
  skill: string;
  outputFormat?: string | null;
  guidanceMode?: string | null;
  status: "complete" | "degraded";
  rating: PromptResultRating;
  reasons?: PromptResultFeedbackReason[];
  note?: string | null;
  promptExcerpt: string;
  resultExcerpt: string;
  /** Full result snapshot for later analysis; never contains credentials. */
  snapshot: unknown;
}

export interface DesktopPromptFeedbackRequest {
  input: PromptOrchestrationInput;
  result: PromptOrchestrationResult;
  feedback: PromptResultFeedbackInput;
}

export interface PromptWritingLayerBudgetPreview {
  contextTokens: number;
  outputReserveTokens: number;
  contractTokens: number;
  inputTokens: number;
  vocabularyTokens: number;
  imageTokens: number;
  safetyTokens: number;
  /** Reference color-card tokens reserved separately from the writing layer. */
  referenceTokens: number;
  /** Tokens left for the writing layer in this configuration. */
  budgetTokens: number;
  /** The same contract the real run will work under. */
  taskContract: PromptTaskContract;
}

export interface DesktopPromptWritingBudgetRequest {
  skill?: PromptOrchestrationSkill;
  mode?: PromptOrchestrationMode;
  outputFormat?: PromptOrchestrationOutputFormat;
  vocabularyTokenBudget?: number;
  imageCount?: number;
  contextTokens?: number;
  outputReserveTokens?: number;
  /** Reference tokens the UI already selected; the preview reserves them. */
  referenceTokens?: number;
  /** Content range of the rule card the preview must price. */
  allowAdult?: boolean;
  /** Guidance mode the preview must price; the contract depends on it. */
  guidanceMode?: PromptGuidanceMode;
}

export interface PromptSystemPromptLayerMetrics {
  /** Estimated tokens of the injected writing layer (not the model tokenizer). */
  tokens: number;
  /** Tokens available for the layer under the declared context and reserve. */
  budgetTokens: number;
  contextTokens: number;
  outputReserveTokens: number;
  /** Static rule card and contract tokens counted against the same context. */
  contractTokens: number;
  safetyTokens: number;
  referenceTokens?: number;
  presetId?: string;
}

export interface PromptOrchestrationResult {
  mode: PromptOrchestrationMode;
  skill: PromptOrchestrationSkill;
  outputFormat?: PromptOrchestrationOutputFormat;
  media: "image" | "video";
  initialPrompt: string;
  completePrompt: string;
  fields: PromptOrchestrationField[];
  selectedTerms: PromptSelectedTerm[];
  modelDirectives: PromptModelDirective[];
  warnings: string[];
  tokenMetrics: PromptTokenMetrics;
  /** Degraded means the deterministic fallback was used after an LLM failure. */
  status: "complete" | "degraded";
  /** Stored orchestration run this result belongs to, when recording succeeded. */
  runId?: string;
  /** Guidance mode that produced this result, for result-level feedback. */
  guidanceMode?: PromptGuidanceMode;
  /** Additional directly consumable payload returned in JSON mode. */
  payload?: unknown;
  /** Sentence-level pairing between the user's input and the final prompt. */
  alignment?: PromptAlignment;
  /** Present when the native MOSS layout canvas produced the final JSON. */
  layout?: PromptMossLayoutResult;
  /** Present for the dynamic polish prototype; ignored candidates remain auditable. */
  termDecisions?: PromptTermDecision[];
  retrievalSummary?: PromptRetrievalSummary;
  /** Actual queries, candidates, identity lookups, tool errors and fallbacks. */
  retrievalTrace?: PromptRetrievalTrace;
  /** Named identities recognized in the input, including ambiguous candidates. */
  entityResolutions?: PromptEntityResolution[];
  /** Deterministic input classification used to choose the retrieval path. */
  routePlan?: PromptRoutePlan;
  /** Artist names split out of the prompt body according to the target pipeline. */
  artistRoutes?: PromptArtistRoute[];
  /** Cross-mode decision trail for terms, identities, artists and constraints. */
  provenance?: PromptProvenanceEntry[];
  /** Present when a writing layer was injected, with the budget it had to fit. */
  systemPromptLayerMetrics?: PromptSystemPromptLayerMetrics;
  /** Deterministic rights this run worked under, including rejected input. */
  taskContract?: PromptTaskContract;
  /** What Core assembled itself versus what the model wrote. */
  assembly?: PromptAssemblyReport;
  /** Observed actions and model claims, kept separate on purpose. */
  evidence?: PromptEvidenceLedger;
  /** Layer-by-layer token estimate for this run. */
  load?: PromptRunLoad;
}

/**
 * `deterministic` means Core serialized the structured output itself;
 * `model-assisted` means the model wrote the prompt under fixed requirements.
 */
export interface PromptAssemblyReport {
  strategy: "deterministic" | "model-assisted";
  deterministicParts: Array<"fixed-fields" | "selected-vocabulary" | "layout-json">;
  /** Machine-checkable requirements confirmed in the final text. */
  verifiedFacts: string[];
  /** Requirements absent from the final text; Core never rewrites silently. */
  missingFacts: string[];
}

/** Counts describe the run, never the model's opinion about the run. */
export interface PromptEvidenceLedger {
  observations: {
    retrievalRounds: number;
    retrievalQueries: number;
    candidatesShown: number;
    knowledgeModules: number;
    referenceCards: number;
    modelDecisions: number;
    policyDecisions: number;
    fixedFields: number;
  };
  /** Decisions whose rationale is the model's own explanation, not evidence. */
  modelClaims: number;
  /** Kept empty on purpose: one run cannot attribute downstream quality. */
  effectInferences: string[];
}

/** Where one run's context actually went; estimates, not tokenizer counts. */
export interface PromptRunLoad {
  method: "estimate";
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  breakdown: {
    ruleCard: number;
    contract: number;
    writingLayer: number;
    knowledge: number;
    reference: number;
    vocabulary: number;
    images: number;
    history: number;
  };
  rounds: number;
  toolCalls: number;
  candidates: number;
  elapsedMs: number;
  taskKind: string;
  modelTools: boolean;
}

export function isVideoOrchestrationMode(
  mode: PromptOrchestrationMode | undefined,
): boolean {
  return mode?.startsWith("video-") === true;
}

export function supportsReferenceImages(
  mode: PromptOrchestrationMode | undefined,
): boolean {
  return (
    mode === "reverse" ||
    mode === "video-frames" ||
    mode === "video-multi-reference" ||
    mode === "video-long"
  );
}


/** Durable summary of one orchestration run; content is excerpted, never full. */
export interface PromptOrchestrationRunSummary {
  id: string;
  createdAt: number;
  mode: string;
  skill: string;
  outputFormat?: string;
  guidanceMode?: string;
  status: string;
  modelId?: string;
  durationMs?: number;
  promptExcerpt: string;
  resultExcerpt: string;
}

/** The contract, evidence and assembly report a run actually worked under. */
export interface PromptOrchestrationRunRecord extends PromptOrchestrationRunSummary {
  taskContract?: PromptTaskContract;
  evidence?: PromptEvidenceLedger;
  assembly?: PromptAssemblyReport;
  load?: PromptRunLoad;
  retrievalSummary?: PromptRetrievalSummary;
  warnings: string[];
}


/** One stored run with every feedback row and Prompt test run linked to it. */
export interface PromptOrchestrationRunDetail {
  run: PromptOrchestrationRunRecord;
  feedback: PromptResultFeedbackRecord[];
  testRuns: Array<{
    id: string;
    createdAt: number;
    runId?: string;
    mode: "single" | "compare";
    models: string[];
    successCount: number;
    resultCount: number;
  }>;
}
