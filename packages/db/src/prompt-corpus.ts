import type Database from "./adapter";
import type {
  PromptCorpusCharacterPrompt,
  PromptCorpusEntry,
  PromptCorpusListResult,
  PromptCorpusQuery,
  PromptCorpusStats,
  PromptCorpusTermLink,
} from "@prompthub/shared/types";

/**
 * Read-only community prompt packs. One row is one reflected prompt record;
 * the JSON pack files stay in their source tree and are never rewritten.
 */
export const PROMPT_CORPUS_SCHEMA = `
CREATE TABLE IF NOT EXISTS prompt_corpus_entries (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_title TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  title TEXT NOT NULL,
  positive TEXT NOT NULL,
  negative TEXT NOT NULL DEFAULT '',
  rating TEXT NOT NULL DEFAULT '',
  category_path TEXT NOT NULL DEFAULT '',
  serial_title TEXT,
  note TEXT NOT NULL DEFAULT '',
  character_prompts_json TEXT NOT NULL DEFAULT '[]',
  image_name TEXT,
  width INTEGER,
  height INTEGER,
  imported_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_corpus_source ON prompt_corpus_entries(source_id);
CREATE INDEX IF NOT EXISTS idx_corpus_rating ON prompt_corpus_entries(rating);
CREATE INDEX IF NOT EXISTS idx_corpus_category ON prompt_corpus_entries(category_path);
CREATE TABLE IF NOT EXISTS prompt_corpus_term_links (
  entry_id TEXT NOT NULL REFERENCES prompt_corpus_entries(id) ON DELETE CASCADE,
  term_id TEXT NOT NULL REFERENCES prompt_terms(id) ON DELETE CASCADE,
  weight REAL,
  position INTEGER NOT NULL,
  PRIMARY KEY(entry_id, term_id)
);
CREATE INDEX IF NOT EXISTS idx_corpus_term_links_term
  ON prompt_corpus_term_links(term_id, position);
`;

export function migratePromptCorpus(db: Database.Database): void {
  db.exec(PROMPT_CORPUS_SCHEMA);
}

export interface PromptCorpusImportEntry {
  entryId: string;
  title: string;
  positive: string;
  negative: string;
  rating: string;
  categoryPath: string;
  serialTitle?: string;
  note: string;
  characterPrompts: PromptCorpusCharacterPrompt[];
  imageName?: string;
  width?: number;
  height?: number;
}

interface CorpusRow {
  id: string;
  source_id: string;
  source_title: string;
  entry_id: string;
  title: string;
  positive: string;
  negative: string;
  rating: string;
  category_path: string;
  serial_title: string | null;
  note: string;
  character_prompts_json: string;
  image_name: string | null;
  width: number | null;
  height: number | null;
  imported_at: number;
}

function parseCharacterPrompts(value: string): PromptCorpusCharacterPrompt[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const record = entry as Record<string, unknown>;
      if (typeof record.prompt !== "string" || !record.prompt.trim()) return [];
      return [{
        label: typeof record.label === "string" ? record.label : "",
        prompt: record.prompt,
        ...(typeof record.negative === "string" && record.negative
          ? { negative: record.negative }
          : {}),
      }];
    });
  } catch {
    return [];
  }
}

function toEntry(row: CorpusRow): PromptCorpusEntry {
  return {
    id: row.id,
    sourceId: row.source_id,
    sourceTitle: row.source_title,
    title: row.title,
    positive: row.positive,
    negative: row.negative,
    rating: row.rating,
    categoryPath: row.category_path,
    ...(row.serial_title ? { serialTitle: row.serial_title } : {}),
    note: row.note,
    characterPrompts: parseCharacterPrompts(row.character_prompts_json),
    ...(row.image_name ? { imageName: row.image_name } : {}),
    ...(typeof row.width === "number" ? { width: row.width } : {}),
    ...(typeof row.height === "number" ? { height: row.height } : {}),
    importedAt: row.imported_at,
  };
}

function clampLimit(value: number | undefined): number {
  if (!Number.isFinite(value)) return 20;
  return Math.min(100, Math.max(1, Math.trunc(value as number)));
}

export class PromptCorpusDB {
  constructor(private readonly db: Database.Database) {}

  /** Re-importing a pack replaces that source only; other sources stay intact. */
  replaceSource(
    sourceId: string,
    sourceTitle: string,
    entries: PromptCorpusImportEntry[],
  ): number {
    const importedAt = Date.now();
    let count = 0;
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM prompt_corpus_entries WHERE source_id = ?").run(sourceId);
      const insert = this.db.prepare(
        `INSERT INTO prompt_corpus_entries (
           id, source_id, source_title, entry_id, title, positive, negative,
           rating, category_path, serial_title, note, character_prompts_json,
           image_name, width, height, imported_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const entry of entries) {
        insert.run(
          `${sourceId}:${entry.entryId}`,
          sourceId,
          sourceTitle,
          entry.entryId,
          entry.title,
          entry.positive,
          entry.negative,
          entry.rating,
          entry.categoryPath,
          entry.serialTitle ?? null,
          entry.note,
          JSON.stringify(entry.characterPrompts),
          entry.imageName ?? null,
          entry.width ?? null,
          entry.height ?? null,
          importedAt,
        );
        count += 1;
      }
    })();
    return count;
  }

  list(query: PromptCorpusQuery = {}): PromptCorpusListResult {
    const where: string[] = [];
    const params: Array<string | number> = [];
    const search = query.query?.replace(/\u0000/g, "").trim();
    if (search) {
      where.push(
        "(instr(lower(title), lower(?)) > 0 OR instr(lower(positive), lower(?)) > 0 OR instr(lower(serial_title), lower(?)) > 0)",
      );
      params.push(search, search, search);
    }
    if (query.rating) {
      where.push("rating = ?");
      params.push(query.rating);
    }
    if (query.sourceId) {
      where.push("source_id = ?");
      params.push(query.sourceId);
    }
    if (query.categoryPath) {
      where.push("category_path = ?");
      params.push(query.categoryPath);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS count FROM prompt_corpus_entries ${clause}`)
      .get(...params) as { count: number };
    const limit = clampLimit(query.limit);
    const offset = Number.isFinite(query.offset)
      ? Math.max(0, Math.trunc(query.offset as number))
      : 0;
    const rows = this.db
      .prepare(
        `SELECT * FROM prompt_corpus_entries ${clause}
         ORDER BY source_id, category_path, title, entry_id
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as CorpusRow[];
    return { items: rows.map(toEntry), total: Number(totalRow.count ?? 0) };
  }

  stats(): PromptCorpusStats {
    const totalRow = this.db
      .prepare("SELECT COUNT(*) AS count FROM prompt_corpus_entries")
      .get() as { count: number };
    const ratings = this.db
      .prepare(
        "SELECT rating, COUNT(*) AS count FROM prompt_corpus_entries GROUP BY rating ORDER BY count DESC",
      )
      .all() as Array<{ rating: string; count: number }>;
    const sources = this.db
      .prepare(
        `SELECT source_id, source_title, COUNT(*) AS count
         FROM prompt_corpus_entries GROUP BY source_id, source_title ORDER BY source_title`,
      )
      .all() as Array<{ source_id: string; source_title: string; count: number }>;
    const categories = this.db
      .prepare(
        `SELECT category_path, COUNT(*) AS count
         FROM prompt_corpus_entries GROUP BY category_path ORDER BY category_path`,
      )
      .all() as Array<{ category_path: string; count: number }>;
    return {
      total: Number(totalRow.count ?? 0),
      ratings: ratings.map((row) => ({ rating: row.rating, count: Number(row.count) })),
      sources: sources.map((row) => ({
        sourceId: row.source_id,
        sourceTitle: row.source_title,
        count: Number(row.count),
      })),
      categories: categories.map((row) => ({
        categoryPath: row.category_path,
        count: Number(row.count),
      })),
    };
  }

  removeSource(sourceId: string): boolean {
    const result = this.db
      .prepare("DELETE FROM prompt_corpus_entries WHERE source_id = ?")
      .run(sourceId);
    return Number(result.changes ?? 0) > 0;
  }

  /** Rebuilds one source's term links without touching other sources. */
  replaceTermLinks(sourceId: string, links: PromptCorpusTermLink[]): number {
    let count = 0;
    this.db.transaction(() => {
      this.db
        .prepare(
          `DELETE FROM prompt_corpus_term_links
           WHERE entry_id IN (SELECT id FROM prompt_corpus_entries WHERE source_id = ?)`,
        )
        .run(sourceId);
      const insert = this.db.prepare(
        `INSERT OR IGNORE INTO prompt_corpus_term_links
           (entry_id, term_id, weight, position)
         VALUES (?, ?, ?, ?)`,
      );
      for (const link of links) {
        const result = insert.run(
          link.entryId,
          link.termId,
          link.weight ?? null,
          link.position,
        );
        count += Number(result.changes ?? 0);
      }
    })();
    return count;
  }

  /** Real prompts that use one term; used by the term evidence view. */
  examplesForTerm(termId: string, limit = 5): PromptCorpusEntry[] {
    const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
    const rows = this.db
      .prepare(
        `SELECT e.* FROM prompt_corpus_entries e
         JOIN prompt_corpus_term_links l ON l.entry_id = e.id
         WHERE l.term_id = ?
         ORDER BY l.position ASC, e.id ASC
         LIMIT ?`,
      )
      .all(termId, safeLimit) as CorpusRow[];
    return rows.map(toEntry);
  }
}