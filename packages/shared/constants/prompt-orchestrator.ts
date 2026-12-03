export const PROMPT_ORCHESTRATION_MODES = [
  "expand",
  "professional",
  "polish",
  "reverse",
  "edit",
  "random",
  "json",
  "lora",
  "video-text",
  "video-frames",
  "video-multi-reference",
  "video-long",
  "video-short-drama",
  "video-beat",
] as const;

export const PROMPT_ORCHESTRATION_SKILLS = [
  "moodyMoss",
  "moss",
  "k2",
  "minimaxH3",
] as const;

export const PROMPT_ORCHESTRATION_OUTPUT_FORMATS = [
  "caption",
  "tags",
  "layout",
  "h3",
  "agent-system",
] as const;