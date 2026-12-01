import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DatabaseAdapter,
  migratePromptCorpus,
  migratePromptVocabSchema,
  PromptCorpusDB,
  SCHEMA_TABLES,
} from "@prompthub/db";
import { linkPromptCorpusTerms } from "../src/prompt-corpus-term-links";

let database: DatabaseAdapter.Database;
let corpus: PromptCorpusDB;

beforeEach(() => {
  database = new DatabaseAdapter(":memory:");
  database.exec(SCHEMA_TABLES);
  migratePromptVocabSchema(database);
  migratePromptCorpus(database);
  corpus = new PromptCorpusDB(database);
  const insert = database.prepare(
    `INSERT INTO prompt_terms (
       id, category, subcategory, en, zh, series, template, "function",
       applicable_task, applicable_models, source, domain, validation_status, created_at
     ) VALUES (?, ?, NULL, ?, NULL, NULL, NULL, NULL, NULL, '[]', 'test', 'shared', 'unvalidated', 1)`,
  );
  insert.run("term-backlight", "lighting", "backlighting");
  insert.run("term-bikini", "clothing", "bikini");
  insert.run("term-1girl", "character", "1girl");
  insert.run("term-artist", "artist", "artist:wlop");
  insert.run("term-quality", "meta", "best quality");
});

afterEach(() => database.close());

function entry(entryId: string, positive: string) {
  return {
    entryId,
    title: entryId,
    positive,
    negative: "",
    rating: "safe",
    categoryPath: "Test",
    note: "",
    characterPrompts: [],
  };
}

function seedLinkedCorpus(): { db: DatabaseAdapter.Database; corpus: PromptCorpusDB } {
  database
    .prepare(
      `INSERT INTO prompt_corpus_entries (
         id, source_id, source_title, entry_id, title, positive, imported_at
       ) VALUES (?, ?, ?, ?, ?, ?, 1)`,
    )
    .run("entry-1", "source-a", "Source A", "entry-1", "Entry 1", "backlighting");
  linkPromptCorpusTerms(database);
  return { db: database, corpus };
}

describe("corpus term links", () => {
  it("links only stored, non-excluded terms and keeps weighted groups intact", () => {
    corpus.replaceSource("pack", "Pack", [
      entry("a", "1girl, 1.2::backlighting::, bikini, artist:wlop, best quality"),
      entry("b", "0.75::artist:a, artist:b::, backlighting"),
    ]);

    const result = linkPromptCorpusTerms(database);
    expect(result.entries).toBe(2);
    expect(result.linkedEntries).toBe(2);
    expect(result.links).toBe(4);

    const backlight = corpus.examplesForTerm("term-backlight");
    expect(backlight.map((item) => item.id)).toEqual(["pack:a", "pack:b"]);
    expect(corpus.examplesForTerm("term-artist")).toEqual([]);
    expect(corpus.examplesForTerm("term-quality")).toEqual([]);

    const weighted = database
      .prepare(
        "SELECT weight FROM prompt_corpus_term_links WHERE entry_id = ? AND term_id = ?",
      )
      .get("pack:a", "term-backlight") as { weight: number };
    expect(weighted.weight).toBe(1.2);
  });

  it("rebuilds links idempotently", () => {
    const source = [entry("a", "1girl, backlighting")];
    corpus.replaceSource("pack", "Pack", source);
    linkPromptCorpusTerms(database);
    const second = linkPromptCorpusTerms(database);
    expect(second.links).toBe(2);
    const count = database
      .prepare("SELECT COUNT(*) AS count FROM prompt_corpus_term_links")
      .get() as { count: number };
    expect(count.count).toBe(2);
  });

  it("removes links when a source stops matching", () => {
    const { db, corpus } = seedLinkedCorpus();
    expect(corpus.examplesForTerm("term-backlight")).toHaveLength(1);
    db.prepare(
      "UPDATE prompt_corpus_entries SET positive = 'portrait only' WHERE id = 'entry-1'",
    ).run();
    const result = linkPromptCorpusTerms(db);
    expect(corpus.examplesForTerm("term-backlight")).toHaveLength(0);
    expect(result.sources.find((s) => s.sourceId === "source-a")?.links).toBe(0);
  });
});