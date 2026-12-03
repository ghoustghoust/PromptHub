import type {
  PromptOrchestrationInput,
  PromptScriptStage,
  PromptUnitDialogue,
  PromptUnitMaterials,
} from "@prompthub/shared/types";
import {
  DEFAULT_SCRIPT_SHOT_COUNT,
  MAX_SCRIPT_SHOT_COUNT,
} from "./prompt-script-flow";

export interface PromptStageContract {
  stage: PromptScriptStage;
  /** Only for the storyboard stage: how many shots the user asked for. */
  requiredShotCount?: number;
  /** System-prompt text for this stage; empty string means no extra rules. */
  system: string;
}

export interface StageContractOptions {
  /**
   * Plain-text stage: the run returns the stage text itself, not a JSON
   * payload, so the contract must not ask for a JSON object or a
   * completePrompt field. The stage rules stay the same.
   */
  plainText?: boolean;
}

const CN_DIGIT: Record<string, number> = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function parseChineseNumber(text: string): number | null {
  if (text === "十") return 10;
  if (text.startsWith("十")) {
    const rest = CN_DIGIT[text.slice(1)];
    return rest ? 10 + rest : null;
  }
  const tens = text.match(
    /^([一二两三四五六七八九])十([一二三四五六七八九])?$/,
  );
  if (tens) {
    const head = CN_DIGIT[tens[1]];
    const tail = tens[2] ? CN_DIGIT[tens[2]] : 0;
    return head * 10 + tail;
  }
  const single = CN_DIGIT[text];
  return single ?? null;
}

function isUsableShotCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_SCRIPT_SHOT_COUNT
  );
}

/**
 * Shot count: an explicit panel setting wins, then a number named in the
 * intent (「六个分镜」「8 个分镜」「十二镜」), then the default.
 */
export function resolveRequestedShotCount(
  prompt: string | undefined,
  explicit?: number,
): number {
  if (isUsableShotCount(explicit)) return explicit;
  const text = prompt ?? "";
  const arabic = text.match(
    /(\d{1,2})\s*(?:个|格|张)?\s*(?:分镜|镜头|镜|shots?)/i,
  );
  if (arabic) {
    const value = Number.parseInt(arabic[1], 10);
    if (Number.isFinite(value) && value >= 1 && value <= 60) return value;
  }
  const chinese = text.match(
    /([一二两三四五六七八九十]{1,3})\s*(?:个|格)?\s*(?:分镜|镜头|镜)/,
  );
  if (chinese) {
    const value = parseChineseNumber(chinese[1]);
    if (value && value >= 1 && value <= 60) return value;
  }
  return DEFAULT_SCRIPT_SHOT_COUNT;
}

function outlineText(): string {
  return [
    "This stage produces an outline in beats.",
    "Write one beat per line and keep the order of events. If the user asks for a number of beats (for example four beats), write exactly that many lines: do not merge them into one sentence and do not drop beats. Keep every beat's unresolved tension and do not compress, summarize or skip material that later stages will need; length follows the story, so a long story gets a long outline. Do not add a new ending that the user did not ask for.",
  ].join(" ");
}

function scriptText(plainText: boolean): string {
  return [
    "This stage produces script pages in four blocks, the way a screenplay is written: scene heading, action lines, character cue, dialogue.",
    "Scene heading: `INT.` or `EXT.`, the location, and the time (`NIGHT`, `DAY`, `CONTINUOUS`).",
    "Action lines: present tense, active voice, only what the camera can see. No inner thoughts and no camera language such as close-up or push-in; keep paragraphs to three to five lines.",
    "Character cue and dialogue: the speaker name in capitals (a Chinese name followed by a colon is fine), then one or two spoken lines. At least one line is required; when the material has none, invent a short line that fits the scene.",
    "Write the whole page in the language of the user's intent and step material; only INT./EXT. stays as a marker. The caption rule card's single-paragraph shape does not apply to this stage.",
    plainText
      ? "A page with no spoken line is incomplete, so finish it before answering."
      : "Inside the required JSON object, the completePrompt value must be the script page itself: heading, action, character cue and line. A page with no spoken line is incomplete, so finish it before answering, but still return the JSON object the output contract asks for.",
  ].join(" ");
}

/** How the storyboard enforces the shot count; only the opening differs in plain text. */
function storyboardCountRule(shotCount: number, plainText: boolean): string {
  const opening = plainText
    ? "Count the shot lines before answering; a shorter list is wrong even when the beats feel sufficient."
    : "Inside the required JSON object, the completePrompt value must contain exactly that many shot lines; count them before answering, and a shorter list is wrong even when the beats feel sufficient.";
  return [
    opening,
    `When the material looks too short for the count, split existing actions into more shots instead of writing fewer lines: a ${shotCount}-shot storyboard is written as ${shotCount} lines. Before returning, count the shot lines; if the count is below ${shotCount}, add the missing shots by splitting the same actions more finely and count again. Do not merge beats to reach a smaller number, and do not invent new story to reach a larger one. If the request text mentions a different number, the configured count above wins.`,
  ].join(" ");
}

function storyboardText(shotCount: number, plainText: boolean): string {
  return [
    `This stage produces a storyboard of exactly ${shotCount} shots, one shot per line, numbered 分镜1 … 分镜${shotCount}.`,
    "Each line carries exactly six fields in this fixed order, separated by a pipe with one space on each side (` | `): shot number, shot size (wide / medium / close / insert), camera position or angle, camera movement (static / push / pull / pan / handheld), the visual line (subject + action + environment + lighting), and the duration in seconds. A line looks like `分镜1 | 大远景 | 平视 | 固定 | 雨夜市场街，信使走入，雨打铁皮棚 | 2.5s`.",
    "No header row, no `---` separator row, no blank lines between shots, and no markdown table: only the shot lines. All six fields are mandatory on every line; when a value is unknown, write `—` in that field instead of dropping it. Write the field values in the language of the user's intent; the pipe and the 分镜 numbering stay the same.",
    "Put dialogue only in the shot where it is spoken, at the end of the visual line as `角色：台词`. Never add a seventh field for it.",
    storyboardCountRule(shotCount, plainText),
  ].join(" ");
}

function unitText(
  durationSeconds: number,
  shotCount: number,
  materials?: PromptUnitMaterials,
  dialogue?: PromptUnitDialogue,
  aspectRatio?: string,
  resolution?: string,
): string {
  const count = shotCount > 0 ? shotCount : 4;
  return [
    `This stage produces a shot-ready prompt for ${durationSeconds} seconds, split into ${count} timed shots.`,
    "Give each shot an explicit time range, framing and action, then add the soundscape; keep the people, places and event order of the storyboard.",
    ...(aspectRatio ? [`The output aspect ratio is ${aspectRatio}.`] : []),
    ...(resolution ? [`The output resolution is ${resolution}.`] : []),
    ...unitMaterialText(materials),
    ...unitMaterialDescriptionText(materials),
    ...unitDialogueText(dialogue),
  ].join(" ");
}

function slotLabel(slot: PromptUnitMaterials["slots"][number]): string {
  if (slot.kind === "first-frame") return "first frame";
  if (slot.kind === "last-frame") return "last frame";
  return `reference ${slot.index ?? 1}`;
}

function unitMaterialDescriptionText(
  materials: PromptUnitMaterials | undefined,
): string[] {
  if (!materials) return [];
  const described = materials.slots.filter((slot) => slot.description);
  if (described.length === 0) return [];
  return [
    "The user supplied these image descriptions; use them as facts and do not invent details beyond them:",
    ...described.map((slot) => `${slotLabel(slot)}: ${slot.description}`),
  ];
}

function unitDialogueText(dialogue: PromptUnitDialogue | undefined): string[] {
  if (dialogue === "required") {
    return [
      "At least one shot must contain a spoken line written as `speaker: line`. A unit without spoken dialogue does not satisfy this requirement.",
    ];
  }
  if (dialogue === "none") {
    return [
      "Do not write spoken dialogue; use ambience, music and physical sound only.",
    ];
  }
  if (dialogue === "optional") {
    return [
      "Include spoken dialogue only when a character is actually speaking; otherwise omit it.",
    ];
  }
  return [];
}

/** The material branch a unit is planned for changes what the prompt owes. */
function unitMaterialText(
  materials: PromptUnitMaterials | undefined,
): string[] {
  if (!materials) return [];
  if (materials.mode === "first-frame") {
    return [
      "The first frame is already fixed: shot 1 must state in its own description that it continues from the supplied first frame, keeping its subject, framing, wardrobe and light.",
    ];
  }
  if (materials.mode === "first-last") {
    return [
      "The first and last frames are already fixed: shot 1 must state that it continues from the supplied first frame, the final shot must state that it lands on the supplied last frame, and the motion between them stays continuous.",
    ];
  }
  if (materials.mode === "references") {
    const count = materials.referenceCount ?? materials.slots.length;
    return [
      `${count} reference images fix subject identity, wardrobe and palette: shot 1 must state which subjects follow them, and every shot stays consistent.`,
    ];
  }
  return [];
}

/**
 * The output shape a script stage owes, independent of the model rule card.
 * Only the fields the stage needs are filled; nothing is invented for stages
 * the user has not declared.
 */
export function resolveStageContract(
  input: PromptOrchestrationInput,
  options: StageContractOptions = {},
): PromptStageContract | null {
  const stage = input.stage;
  if (!stage) return null;
  const plainText = options.plainText === true;
  if (stage === "outline") {
    return { stage, system: outlineText() };
  }
  if (stage === "script") {
    return { stage, system: scriptText(plainText) };
  }
  if (stage === "storyboard") {
    const requiredShotCount = resolveRequestedShotCount(
      input.prompt,
      input.shotCount,
    );
    return {
      stage,
      requiredShotCount,
      system: storyboardText(requiredShotCount, plainText),
    };
  }
  const durationSeconds = input.video?.durationSeconds ?? 8;
  const shotCount = input.video?.shotCount ?? 0;
  return {
    stage,
    system: unitText(
      durationSeconds,
      shotCount,
      input.unitMaterials,
      input.dialogueRequirement,
      input.unitAspectRatio,
      input.unitResolution,
    ),
  };
}
