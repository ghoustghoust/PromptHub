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
  corpus = new PromptCorpusDB(database);
});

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

    const result = importCorpusFolder(corpus, root);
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
    importCorpusFolder(corpus, root);
    write("fixture.json", {
      ...pack,
      entries: [{ id: "a", tags: "replaced", rating: "r18" }],
    });
    importCorpusFolder(corpus, root);

    expect(corpus.stats().total).toBe(1);
    expect(corpus.list().items[0]?.positive).toBe("replaced");
  });

  it("rejects a folder with no usable packs", () => {
    write("not-a-pack.json", { hello: "world" });
    expect(() => importCorpusFolder(corpus, root)).toThrow(/No prompt packs found/);
  });

  it("rejects a missing folder", () => {
    expect(() => importCorpusFolder(corpus, path.join(root, "missing"))).toThrow(
      /not a directory/,
    );
  });
});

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