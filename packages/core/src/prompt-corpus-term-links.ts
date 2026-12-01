import type Database from "@prompthub/db/adapter";
import { PromptCorpusDB } from "@prompthub/db";
import type { PromptCorpusTermLink } from "@prompthub/shared/types";
import { normalizeEntityKey } from "@prompthub/shared/utils/prompt-entity-key";
import { resolveTermKey } from "@prompthub/shared/utils/prompt-term-key";

const EXCLUDED_CATEGORIES = new Set(["artist", "meta", "negative", "nsfw"]);
const MAX_TAG_LENGTH = 120;

export interface CorpusTermLinkSourceResult {
  sourceId: string;
  entries: number;
  linkedEntries: number;
  links: number;
}

export interface CorpusTermLinkResult {
  entries: number;
  linkedEntries: number;
  links: number;
  sources: CorpusTermLinkSourceResult[];
}

interface WeightedTag {
  tag: string;
  weight?: number;
  position: number;
}

function splitWeightedTags(text: string): WeightedTag[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let weighted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (char === ":" && next === ":" && depth === 0) {
      weighted = !weighted;
      current += "::";
      index += 1;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth += 1;
    if (char === ")" || char === "]" || char === "}") depth = Math.max(0, depth - 1);
    if (char === "," && depth === 0 && !weighted) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);

  const out: WeightedTag[] = [];
  parts.forEach((part, position) => {
    let tag = part.trim();
    if (!tag) return;
    let weight: number | undefined;
    const grouped = /^([+-]?\d+(?:\.\d+)?)\s*::\s*([\s\S]*?)\s*::?$/.exec(tag);
    if (grouped) {
      weight = Number(grouped[1]);
      tag = grouped[2].trim();
    } else if (tag.endsWith("::")) {
      tag = tag.slice(0, -2).trim();
    }
    if (!tag || tag.length > MAX_TAG_LENGTH) return;
    out.push({
      tag,
      ...(weight !== undefined && Number.isFinite(weight) ? { weight } : {}),
      position,
    });
  });
  return out;
}

interface TermLookup {
  id: string;
  category: string;
}

function buildLookup(db: Database.Database): Map<string, TermLookup> {
  const lookup = new Map<string, TermLookup>();
  const add = (key: string, term: TermLookup): void => {
    if (key && !lookup.has(key)) lookup.set(key, term);
  };
  for (const row of db
    .prepare(
      "SELECT id, en, category FROM prompt_terms WHERE validation_status <> 'deprecated'",
    )
    .all() as Array<{ id: string; en: string; category: string }>) {
    if (EXCLUDED_CATEGORIES.has(row.category)) continue;
    const term = { id: row.id, category: row.category };
    add(resolveTermKey(row.en), term);
    add(normalizeEntityKey(row.en), term);
  }
  for (const row of db
    .prepare(
      `SELECT a.alias_key, t.id, t.category FROM term_aliases a
       JOIN prompt_terms t ON t.id = a.term_id
       WHERE t.validation_status <> 'deprecated'`,
    )
    .all() as Array<{ alias_key: string; id: string; category: string }>) {
    if (EXCLUDED_CATEGORIES.has(row.category)) continue;
    add(row.alias_key, { id: row.id, category: row.category });
  }
  return lookup;
}

function termForTag(tag: string, lookup: Map<string, TermLookup>): TermLookup | null {
  return lookup.get(resolveTermKey(tag)) ?? lookup.get(normalizeEntityKey(tag)) ?? null;
}

/** Links real corpus prompts to stored vocabulary; re-running replaces links. */
export function linkPromptCorpusTerms(db: Database.Database): CorpusTermLinkResult {
  const lookup = buildLookup(db);
  const corpus = new PromptCorpusDB(db);
  const entries = db
    .prepare("SELECT id, source_id, positive FROM prompt_corpus_entries")
    .all() as Array<{ id: string; source_id: string; positive: string }>;
  const bySource = new Map<string, PromptCorpusTermLink[]>();
  const sourceEntries = new Map<string, number>();
  let linkedEntries = 0;

  for (const entry of entries) {
    sourceEntries.set(entry.source_id, (sourceEntries.get(entry.source_id) ?? 0) + 1);
    const seen = new Map<string, PromptCorpusTermLink>();
    for (const candidate of splitWeightedTags(entry.positive)) {
      const term = termForTag(candidate.tag, lookup);
      if (!term) continue;
      const existing = seen.get(term.id);
      if (existing) {
        if (candidate.weight !== undefined) existing.weight = candidate.weight;
        continue;
      }
      seen.set(term.id, {
        entryId: entry.id,
        termId: term.id,
        ...(candidate.weight !== undefined ? { weight: candidate.weight } : {}),
        position: candidate.position,
      });
    }
    if (seen.size === 0) continue;
    linkedEntries += 1;
    const links = bySource.get(entry.source_id) ?? [];
    links.push(...seen.values());
    bySource.set(entry.source_id, links);
  }

  const sources: CorpusTermLinkSourceResult[] = [];
  let links = 0;
  for (const [sourceId, sourceLinks] of bySource) {
    const inserted = corpus.replaceTermLinks(sourceId, sourceLinks);
    links += inserted;
    sources.push({
      sourceId,
      entries: sourceEntries.get(sourceId) ?? 0,
      linkedEntries: new Set(sourceLinks.map((link) => link.entryId)).size,
      links: inserted,
    });
  }
  for (const [sourceId, count] of sourceEntries) {
    if (bySource.has(sourceId)) continue;
    const inserted = corpus.replaceTermLinks(sourceId, []);
    links += inserted;
    sources.push({ sourceId, entries: count, linkedEntries: 0, links: inserted });
  }
  return { entries: entries.length, linkedEntries, links, sources };
}