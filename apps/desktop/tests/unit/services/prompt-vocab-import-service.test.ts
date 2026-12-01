import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DatabaseAdapter,
  migratePromptVocabSchema,
  SCHEMA_TABLES,
} from "@prompthub/db";
import { importVocabularyFolder } from "../../../src/main/services/prompt-vocab-import-service";

let root: string;
let database: DatabaseAdapter.Database;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-vocab-import-"));
  database = new DatabaseAdapter(":memory:");
  database.exec(SCHEMA_TABLES);
  migratePromptVocabSchema(database);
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
      '{"entries": [secret-token-value}',
      "utf8",
    );
    expect(() => importVocabularyFolder(database, folder)).toThrow(
      /not valid JSON/i,
    );
    try {
      importVocabularyFolder(database, folder);
    } catch (error) {
      expect(String(error)).not.toContain("secret-token-value");
    }
  });
});