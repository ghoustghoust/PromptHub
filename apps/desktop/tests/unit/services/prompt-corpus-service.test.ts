import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DatabaseAdapter,
  PromptCorpusDB,
  SCHEMA_TABLES,
  migratePromptCorpus,
  migratePromptVocabSchema,
} from "@prompthub/db";
import {
  importCorpusFolder,
  parseTermExamplesRequest,
  scanCorpusFolder,
} from "../../../src/main/services/prompt-corpus-service";

let root: string;
let database: DatabaseAdapter.Database;
let corpus: PromptCorpusDB;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-corpus-"));
  database = new DatabaseAdapter(":memory:");
  database.exec(SCHEMA_TABLES);
  migratePromptVocabSchema(database);
  migratePromptCorpus(database);
  seedTerm("term-backlight", "lighting", "backlighting");
  corpus = new PromptCorpusDB(database);
});

function seedTerm(id: string, category: string, en: string): void {
  database
    .prepare(
      `INSERT INTO prompt_terms (
         id, category, subcategory, en, zh, series, template, "function",
         applicable_task, applicable_models, source, domain, validation_status, created_at
       ) VALUES (?, ?, NULL, ?, NULL, NULL, NULL, NULL, NULL, '[]', 'test', 'shared', 'unvalidated', 1)`,
    )
    .run(id, category, en);
}

afterEach(() => {
  database.close();
  fs.rmSync(root, { recursive: true, force: true });
});

function write(name: string, value: unknown): void {
  fs.writeFileSync(path.join(root, name), JSON.stringify(value), "utf8");
}

const pack = {
  id: "fixture-pack",
  type: "pack",
  title: "Fixture pack",
  entries: [
    {
      id: "a",
      title: "Alpha",
      tags: "positive\u0000alpha",
      negative: "negative alpha",
      rating: "safe",
      path: ["Book", "常规"],
      serialTitle: "serial alpha",
      note: "Steps: 28",
      imageWidth: 832,
      imageHeight: 1216,
      image: "alpha.jpg",
      characterPrompts: [{ label: "char1", prompt: "girl", negative: "lowres" }],
    },
    { id: "b", tags: "" },
    null,
  ],
};

describe("prompt corpus import", () => {
  it("skips a JSON pack above the scan size limit", () => {
    const huge = path.join(root, "huge.json");
    fs.writeFileSync(huge, "{}");
    fs.truncateSync(huge, 64 * 1024 * 1024 + 1);

    const scanned = scanCorpusFolder(root);

    expect(scanned.packs).toHaveLength(0);
    expect(
      scanned.skipped.some(
        (item) => item.file === "huge.json" && /size|large/i.test(item.reason),
      ),
    ).toBe(true);
  });

  it("imports valid packs and reports skipped files and entries", () => {
    write("fixture.json", pack);
    write("not-a-pack.json", { id: "x", entries: [] });
    fs.writeFileSync(path.join(root, "broken.json"), "{", "utf8");

    const scanned = scanCorpusFolder(root);
    expect(scanned.packs).toHaveLength(1);
    expect(scanned.skipped.map((item) => item.file).sort()).toEqual([
      "broken.json",
      "not-a-pack.json",
    ]);

    const result = importCorpusFolder(database, root);
    expect(result.imported).toBe(1);
    expect(result.skippedEntries).toBe(2);
    expect(result.sources).toEqual([
      { sourceId: "fixture-pack", sourceTitle: "Fixture pack", count: 1 },
    ]);

    const item = corpus.list().items[0];
    expect(item.positive).toBe("positivealpha");
    expect(item.categoryPath).toBe("Book/常规");
    expect(item.serialTitle).toBe("serial alpha");
    expect(item.width).toBe(832);
    expect(item.characterPrompts).toEqual([
      { label: "char1", prompt: "girl", negative: "lowres" },
    ]);
  });

  it("re-imports a pack without duplicating rows", () => {
    write("fixture.json", pack);
    importCorpusFolder(database, root);
    write("fixture.json", {
      ...pack,
      entries: [{ id: "a", tags: "replaced", rating: "r18" }],
    });
    importCorpusFolder(database, root);

    expect(corpus.stats().total).toBe(1);
    expect(corpus.list().items[0]?.positive).toBe("replaced");
  });

  it("does not leak pack content into a skipped-file reason", () => {
    fs.writeFileSync(
      path.join(root, "leaky.json"),
      '{"type":"pack","entries":[{"id":"a","tags":SUPERSECRETLEAK}]}',
      "utf8",
    );

    const scanned = scanCorpusFolder(root);

    expect(scanned.skipped).toHaveLength(1);
    expect(scanned.skipped[0]?.reason).toMatch(/invalid JSON/i);
    expect(scanned.skipped[0]?.reason).not.toContain("SECRETLEAK");
  });

  it("rejects a folder with no usable packs", () => {
    write("not-a-pack.json", { hello: "world" });
    expect(() => importCorpusFolder(database, root)).toThrow(/No prompt packs found/);
  });

  it("rejects a missing folder", () => {
    expect(() => importCorpusFolder(database, path.join(root, "missing"))).toThrow(
      /not a directory/,
    );
  });

  it("links imported entries to stored vocabulary and reports the aggregates", () => {
    write("linked.json", {
      id: "linked-pack",
      type: "pack",
      title: "Linked pack",
      entries: [
        { id: "x", tags: "1.2::backlighting::, solo" },
        { id: "y", tags: "no match here" },
      ],
    });

    const result = importCorpusFolder(database, root);

    expect(result.imported).toBe(2);
    expect(result.link.linkedEntries).toBe(1);
    expect(result.link.links).toBe(1);
    expect(result.link.entries).toBe(2);
    expect(result.link.sources).toEqual([
      { sourceId: "linked-pack", entries: 2, linkedEntries: 1, links: 1 },
    ]);
    expect(corpus.examplesForTerm("term-backlight")).toHaveLength(1);
  });

  it("re-runs the link pass idempotently on re-import", () => {
    write("linked.json", {
      id: "linked-pack",
      type: "pack",
      title: "Linked pack",
      entries: [{ id: "x", tags: "backlighting" }],
    });

    importCorpusFolder(database, root);
    const second = importCorpusFolder(database, root);

    expect(second.link.linkedEntries).toBe(1);
    expect(second.link.links).toBe(1);
    const count = database
      .prepare("SELECT COUNT(*) AS count FROM prompt_corpus_term_links")
      .get() as { count: number };
    expect(count.count).toBe(1);
  });

  it("keeps committed entries and reports a link failure so it can be retried", () => {
    const corpusOnly = new DatabaseAdapter(":memory:");
    try {
      corpusOnly.exec(SCHEMA_TABLES);
      migratePromptCorpus(corpusOnly);
      write("linked.json", {
        id: "linked-pack",
        type: "pack",
        title: "Linked pack",
        entries: [{ id: "x", tags: "backlighting" }],
      });
      // Simulates a broken vocabulary store: the corpus tables stay intact.
      corpusOnly.exec("ALTER TABLE prompt_terms RENAME TO prompt_terms_offline");

      expect(() => importCorpusFolder(corpusOnly, root)).toThrow(
        /term linking failed/i,
      );
      let failure: Error | undefined;
      try {
        importCorpusFolder(corpusOnly, root);
      } catch (error) {
        failure = error as Error;
      }
      expect(failure?.cause).toBeInstanceOf(Error);
      const stored = corpusOnly
        .prepare("SELECT COUNT(*) AS count FROM prompt_corpus_entries")
        .get() as { count: number };
      expect(stored.count).toBe(1);

      corpusOnly.exec("ALTER TABLE prompt_terms_offline RENAME TO prompt_terms");
      seedTermIn(corpusOnly, "term-backlight", "lighting", "backlighting");
      const retried = importCorpusFolder(corpusOnly, root);
      expect(retried.link.linkedEntries).toBe(1);
    } finally {
      corpusOnly.close();
    }
  });
});

function seedTermIn(
  target: DatabaseAdapter.Database,
  id: string,
  category: string,
  en: string,
): void {
  target
    .prepare(
      `INSERT INTO prompt_terms (
         id, category, subcategory, en, zh, series, template, "function",
         applicable_task, applicable_models, source, domain, validation_status, created_at
       ) VALUES (?, ?, NULL, ?, NULL, NULL, NULL, NULL, NULL, '[]', 'test', 'shared', 'unvalidated', 1)`,
    )
    .run(id, category, en);
}

describe("term examples request", () => {
  it("requires a term id and strips null bytes", () => {
    expect(() => parseTermExamplesRequest(undefined)).toThrow(/term is required/);
    expect(() => parseTermExamplesRequest({ termId: "   " })).toThrow(/termId is required/);
    expect(parseTermExamplesRequest({ termId: " t\u0000erm " })).toEqual({
      termId: "term",
      limit: 5,
    });
  });

  it("clamps the requested limit", () => {
    expect(parseTermExamplesRequest({ termId: "t", limit: 0 }).limit).toBe(1);
    expect(parseTermExamplesRequest({ termId: "t", limit: 500 }).limit).toBe(20);
    expect(parseTermExamplesRequest({ termId: "t", limit: 3.9 }).limit).toBe(3);
    expect(parseTermExamplesRequest({ termId: "t", limit: Number.NaN }).limit).toBe(5);
    expect(parseTermExamplesRequest({ termId: "t", limit: "7" }).limit).toBe(5);
  });
});
