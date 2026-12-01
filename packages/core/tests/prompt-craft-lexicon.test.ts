import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DatabaseAdapter,
  migratePromptVocabSchema,
  PromptVocabDB,
  SCHEMA_TABLES,
} from "@prompthub/db";
import { importPromptCraftLexicon } from "../src/prompt-craft-lexicon";

let database: DatabaseAdapter.Database;
let vocabulary: PromptVocabDB;

beforeEach(() => {
  database = new DatabaseAdapter(":memory:");
  database.exec(SCHEMA_TABLES);
  migratePromptVocabSchema(database);
  vocabulary = new PromptVocabDB(database);
  database
    .prepare(
      `INSERT INTO prompt_terms (
         id, category, subcategory, en, zh, series, template, "function",
         applicable_task, applicable_models, source, domain, validation_status, created_at
       ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, '[]', ?, 'shared', 'unvalidated', ?)`,
    )
    .run("legacy-swimsuit", "clothing", null, "swimsuit", null, "skyloong-taglib", 1);
});

afterEach(() => database.close());

const index = {
  entries: [
    { c: "raven", t: "swimsuit", zh: "泳装", p: "泳装" },
    { c: "raven", t: "bikini", zh: "比基尼", p: "泳装" },
    { c: "raven", t: "1girl, solo, best quality", zh: "", p: "构图" },
    { c: "raven", t: "artist:wlop", zh: "", p: "画师" },
    { c: "qianteng", t: "bikini", zh: "重复条目", p: "套装" },
  ],
};

describe("prompt-craft lexicon import", () => {
  it("fills Chinese translations, inserts atomic tags, and skips prompts/noise", () => {
    const result = importPromptCraftLexicon(database, index);
    expect(result).toEqual({ inserted: 1, updatedZh: 1, aliases: 2, skipped: 3 });

    const legacy = database
      .prepare("SELECT zh FROM prompt_terms WHERE id = ?")
      .get("legacy-swimsuit") as { zh: string };
    expect(legacy.zh).toBe("泳装");

    const imported = database
      .prepare(
        "SELECT en, template, category, subcategory, source FROM prompt_terms WHERE source = ?",
      )
      .all("prompt-craft-lexicon") as Array<Record<string, string>>;
    expect(imported).toEqual([
      {
        en: "bikini",
        template: "bikini",
        category: "clothing",
        subcategory: "泳装",
        source: "prompt-craft-lexicon",
      },
    ]);
    expect(vocabulary.searchTerms({ query: "泳装" }).map((term) => term.en)).toContain(
      "swimsuit",
    );
  });

  it("rebuilds its own rows without duplicating existing terms", () => {
    importPromptCraftLexicon(database, index);
    const second = importPromptCraftLexicon(database, index);
    expect(second.inserted).toBe(1);
    expect(second.updatedZh).toBe(0);
    expect(second.aliases).toBe(1);
    const count = database
      .prepare("SELECT COUNT(*) AS count FROM prompt_terms")
      .get() as { count: number };
    expect(count.count).toBe(2);
  });
});