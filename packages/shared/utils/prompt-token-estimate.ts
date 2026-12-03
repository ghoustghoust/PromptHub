/**
 * Deterministic estimate used only for budgeting, not an official model
 * tokenizer: counts words, CJK characters and remaining punctuation as one
 * token each. Shared by the core orchestrator and the renderer so the budget
 * preview matches what the orchestrator will check.
 */
export function estimatePromptTokens(text: string): number {
  return (
    text.match(/[A-Za-z0-9_]+(?:[-'][A-Za-z0-9_]+)*|[\u3400-\u9fff]|[^\s]/g)
      ?.length ?? 0
  );
}

/**
 * Conservative budget estimate: real tokenizers split English words into more
 * subword tokens than a whitespace count suggests. Used where an underestimate
 * would let a layer overrun the context instead of being blocked.
 */
export function estimatePromptTokensConservative(text: string): number {
  const tokens = text.match(
    /[A-Za-z0-9_]+(?:[-'][A-Za-z0-9_]+)*|[\u3400-\u9fff]|[^\s]/g,
  ) ?? [];
  let words = 0;
  let other = 0;
  for (const token of tokens) {
    if (/^[A-Za-z0-9_]+(?:[-'][A-Za-z0-9_]+)*$/.test(token)) words += 1;
    else other += 1;
  }
  return Math.ceil(words * 1.3) + other;
}
