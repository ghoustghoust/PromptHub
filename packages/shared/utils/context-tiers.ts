export const MIN_CONTEXT_TOKENS = 4096;
export const MAX_CONTEXT_TOKENS = 131072;

const TIER_CANDIDATES = [8192, 16384, 32768, 65536, 131072] as const;

function clampWindow(tokens: number): number {
  if (!Number.isFinite(tokens)) return MIN_CONTEXT_TOKENS;
  return Math.max(
    MIN_CONTEXT_TOKENS,
    Math.min(MAX_CONTEXT_TOKENS, Math.floor(tokens)),
  );
}

/**
 * Tiers the current engine can really serve. The engine maximum is always
 * reachable, even when it is not one of the standard sizes.
 */
export function contextTiersFor(maxTokens: number): number[] {
  const max = clampWindow(maxTokens);
  const tiers: number[] = TIER_CANDIDATES.filter((tier) => tier <= max);
  if (!tiers.includes(max)) tiers.push(max);
  return [...new Set(tiers)].sort((left, right) => left - right);
}

export function contextTierLabel(tokens: number): string {
  return `${Math.round(clampWindow(tokens) / 1024)}K`;
}

/** A stored tier above a shrunken engine window falls back to the max. */
export function clampContextTier(tokens: number, maxTokens: number): number {
  const tiers = contextTiersFor(maxTokens);
  if (!Number.isFinite(tokens)) return tiers[tiers.length - 1] ?? MIN_CONTEXT_TOKENS;
  const value = Math.floor(tokens);
  if (tiers.includes(value)) return value;
  return tiers[tiers.length - 1] ?? clampWindow(value);
}