import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DatabaseAdapter,
  migratePromptCorpus,
  migratePromptVocabSchema,
  PromptCorpusDB,
  SCHEMA_TABLES,
} from "@prompthub/db";
import { importCorpusFolder } from "../../../src/main/services/prompt-corpus-service";
import { importVocabularyFolder } from "../../../src/main/services/prompt-vocab-import-service";

let root: string;
let database: DatabaseAdapter.Database;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-vocab-import-"));
  database = new DatabaseAdapter(":memory:");
  database.exec(SCHEMA_TABLES);
  migratePromptVocabSchema(database);
  migratePromptCorpus(database);
});

afterEach(() => {
  database.close();
  fs.rmSync(root, { recursive: true, force: true });
});

function writeLexicon(value: unknown): string {
  const folder = path.join(root, "vocab-pack");
  fs.mkdirSync(path.join(folder, "lexicon"), { recursive: true });
  fs.writeFileSync(
    path.join(folder, "lexicon", "index.json"),
    JSON.stringify(value),
    "utf8",
  );
  return folder;
}

/** Corpus pack whose entries reference a term created by the vocabulary import. */
function writeCorpusPack(tags: string): string {
  const folder = path.join(root, "corpus-pack");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, "pack.json"),
    JSON.stringify({
      id: "linked-pack",
      type: "pack",
      title: "Linked pack",
      entries: [{ id: "a", tags }],
    }),
    "utf8",
  );
  return folder;
}

function storedTermId(en: string): string {
  const row = database
    .prepare("SELECT id FROM prompt_terms WHERE en = ?")
    .get(en) as { id: string } | undefined;
  if (!row) throw new Error(`missing term ${en}`);
  return row.id;
}

describe("vocabulary lexicon import", () => {
  it("imports terms and Chinese aliases from the selected folder", () => {
    const folder = writeLexicon({
      entries: [
        { t: "swimsuit", zh: "泳装", p: "服装" },
        { t: "bikini", zh: "比基尼", p: "泳装" },
        { t: "artist:wlop", zh: "", p: "画师" },
      ],
    });

    const result = importVocabularyFolder(database, folder);

    expect(result.inserted).toBe(2);
    expect(result.aliases).toBe(2);
    expect(result.skipped).toBe(1);

    const terms = database
      .prepare("SELECT en, zh, template FROM prompt_terms ORDER BY en")
      .all() as Array<{ en: string; zh: string | null; template: string }>;
    expect(terms.map((term) => term.en)).toEqual(["bikini", "swimsuit"]);
    expect(terms.map((term) => term.zh)).toEqual(["比基尼", "泳装"]);
    expect(terms[1]?.template).toBe("swimsuit");

    const aliasKeys = database
      .prepare("SELECT alias_key FROM term_aliases ORDER BY alias_key")
      .all() as Array<{ alias_key: string }>;
    expect(aliasKeys.map((row) => row.alias_key)).toEqual(["比基尼", "泳装"]);
  });

  it("rejects a folder that does not contain lexicon/index.json", () => {
    fs.mkdirSync(path.join(root, "empty-pack"), { recursive: true });
    expect(() => importVocabularyFolder(database, path.join(root, "empty-pack"))).toThrow(
      /lexicon[/\\]index\.json/,
    );
  });

  it("rejects empty and relative folder paths", () => {
    expect(() => importVocabularyFolder(database, "   ")).toThrow(
      /folder is required/i,
    );
    expect(() => importVocabularyFolder(database, "relative/pack")).toThrow(
      /absolute/i,
    );
  });

  it("does not leak file content into a parse failure", () => {
    const folder = path.join(root, "broken-pack");
    fs.mkdirSync(path.join(folder, "lexicon"), { recursive: true });
    fs.writeFileSync(
      path.join(folder, "lexicon", "index.json"),
      '{"entries":[{"t":"swimsuit"}],"SUPERSECRETLEAK":]}',
      "utf8",
    );
    let message = "";
    try {
      importVocabularyFolder(database, folder);
    } catch (error) {
      message = String(error);
    }
    expect(message).toMatch(/not valid JSON/i);
    expect(message).not.toContain("SECRETLEAK");
    expect(message).not.toContain("swimsuit");
  });

  it("reports position-only details for a structural parse failure", () => {
    const folder = path.join(root, "position-pack");
    fs.mkdirSync(path.join(folder, "lexicon"), { recursive: true });
    fs.writeFileSync(
      path.join(folder, "lexicon", "index.json"),
      '{"entries": ["a" "b"]}',
      "utf8",
    );
    let message = "";
    try {
      importVocabularyFolder(database, folder);
    } catch (error) {
      message = String(error);
    }
    expect(message).toMatch(/not valid JSON/i);
    expect(message).toMatch(/at byte \d+/);
    expect(message).not.toContain("entries");
  });

  it("rejects an index at the size cap and accepts a null-byte path", () => {
    const folder = writeLexicon({ entries: [{ t: "swimsuit", zh: "泳装", p: "裙子" }] });
    const indexPath = path.join(folder, "lexicon", "index.json");
    fs.truncateSync(indexPath, 64 * 1024 * 1024 + 1);
    expect(() => importVocabularyFolder(database, folder)).toThrow(/too large/i);

    const valid = writeLexicon({ entries: [{ t: "bikini", zh: "比基尼", p: "裙子" }] });
    const result = importVocabularyFolder(database, `${valid}\u0000`);
    expect(result.inserted).toBe(1);
  });

  it("rejects an index path that is a directory", () => {
    const folder = path.join(root, "directory-index");
    fs.mkdirSync(path.join(folder, "lexicon", "index.json"), { recursive: true });
    expect(() => importVocabularyFolder(database, folder)).toThrow(
      /lexicon[/\\]index\.json/,
    );
  });

  it("keeps corpus term links after re-importing the vocabulary", () => {
    const folder = writeLexicon({ entries: [{ t: "swimsuit", zh: "泳装", p: "裙子" }] });
    importVocabularyFolder(database, folder);
    const termId = storedTermId("swimsuit");
    const corpus = new PromptCorpusDB(database);
    importCorpusFolder(database, writeCorpusPack("swimsuit, solo"));
    expect(corpus.examplesForTerm(termId)).toHaveLength(1);

    // Re-import deletes and reinserts every lexicon term row, which cascades
    // the term links unless the import relinks the committed corpus.
    importVocabularyFolder(database, folder);

    expect(corpus.examplesForTerm(termId)).toHaveLength(1);
  });

  it("keeps imported terms when relinking fails and retries idempotently", () => {
    const folder = writeLexicon({ entries: [{ t: "bikini", zh: "比基尼", p: "裙子" }] });
    database.exec(
      "ALTER TABLE prompt_corpus_entries RENAME TO prompt_corpus_entries_offline",
    );
    let failure: Error | undefined;
    try {
      importVocabularyFolder(database, folder);
    } catch (error) {
      failure = error as Error;
    }
    expect(failure?.message).toMatch(/relink|link/i);
    expect(failure?.cause).toBeInstanceOf(Error);
    const stored = database
      .prepare("SELECT COUNT(*) AS count FROM prompt_terms WHERE en = 'bikini'")
      .get() as { count: number };
    expect(stored.count).toBe(1);

    database.exec(
      "ALTER TABLE prompt_corpus_entries_offline RENAME TO prompt_corpus_entries",
    );
    const retried = importVocabularyFolder(database, folder);
    expect(retried.inserted).toBe(1);
    const afterRetry = database
      .prepare("SELECT COUNT(*) AS count FROM prompt_terms WHERE en = 'bikini'")
      .get() as { count: number };
    expect(afterRetry.count).toBe(1);
  });
});
