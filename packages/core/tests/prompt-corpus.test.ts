import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DatabaseAdapter,
  PromptCorpusDB,
  SCHEMA_TABLES,
  migratePromptCorpus,
  migratePromptVocabSchema,
} from "@prompthub/db";
import type { PromptCorpusImportEntry } from "@prompthub/db";

let database: DatabaseAdapter.Database;
let corpus: PromptCorpusDB;

beforeEach(() => {
  database = new DatabaseAdapter(":memory:");
  database.exec(SCHEMA_TABLES);
  migratePromptVocabSchema(database);
  migratePromptCorpus(database);
  corpus = new PromptCorpusDB(database);
});

afterEach(() => database.close());

function entry(overrides: Partial<PromptCorpusImportEntry> = {}): PromptCorpusImportEntry {
  return {
    entryId: "e1",
    title: "first",
    positive: "positive prompt",
    negative: "negative prompt",
    rating: "safe",
    categoryPath: "Pack/常规",
    note: "Steps: 28",
    characterPrompts: [],
    ...overrides,
  };
}

describe("PromptCorpusDB", () => {
  it("lists, filters and paginates imported entries", () => {
    corpus.replaceSource("p1", "Pack 1", [
      entry(),
      entry({ entryId: "e2", title: "second", rating: "r18", categoryPath: "Pack/NSFW" }),
    ]);
    corpus.replaceSource("p2", "Pack 2", [
      entry({
        entryId: "e3",
        title: "third",
        positive: "unique needle",
        rating: "r18",
        categoryPath: "Other/常规",
      }),
    ]);

    const stats = corpus.stats();
    expect(stats.total).toBe(3);
    expect(stats.sources.map((source) => source.count)).toEqual([2, 1]);
    expect(stats.ratings.find((row) => row.rating === "r18")?.count).toBe(2);
    expect(stats.categories.find((row) => row.categoryPath === "Pack/NSFW")?.count).toBe(1);

    expect(corpus.list({ rating: "r18" }).total).toBe(2);
    expect(corpus.list({ sourceId: "p1" }).total).toBe(2);
    expect(corpus.list({ categoryPath: "Pack/常规" }).total).toBe(1);
    expect(corpus.list({ query: "needle" }).items.map((item) => item.sourceId)).toEqual(["p2"]);
    expect(corpus.list({ limit: 1, offset: 0 }).items).toHaveLength(1);
    expect(corpus.list({ limit: 1, offset: 2 }).items).toHaveLength(1);
  });

  it("round-trips character prompts and optional fields", () => {
    corpus.replaceSource("p1", "Pack 1", [
      entry({
        characterPrompts: [{ label: "char1", prompt: "girl, smile", negative: "lowres" }],
        serialTitle: "serial 1",
        imageName: "a.jpg",
        width: 832,
        height: 1216,
      }),
    ]);
    const item = corpus.list().items[0];
    expect(item.characterPrompts).toEqual([
      { label: "char1", prompt: "girl, smile", negative: "lowres" },
    ]);
    expect(item.serialTitle).toBe("serial 1");
    expect(item.imageName).toBe("a.jpg");
    expect(item.width).toBe(832);
    expect(item.height).toBe(1216);
  });

  it("replaces one source without touching the other", () => {
    corpus.replaceSource("p1", "Pack 1", [entry(), entry({ entryId: "e2" })]);
    corpus.replaceSource("p2", "Pack 2", [entry({ entryId: "e3" })]);
    corpus.replaceSource("p1", "Pack 1", [entry()]);

    expect(corpus.list({ sourceId: "p1" }).total).toBe(1);
    expect(corpus.list({ sourceId: "p2" }).total).toBe(1);
    expect(corpus.removeSource("p2")).toBe(true);
    expect(corpus.stats().total).toBe(1);
  });
});