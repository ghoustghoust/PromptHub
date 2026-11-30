import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { PromptReferenceDB, migratePromptReference } from "@prompthub/db";
import {
  commitReferenceImport,
  previewReferenceLibrary,
} from "../../src/main/services/prompt-reference-service";
import DatabaseAdapter from "../../src/main/database/sqlite";

const ROOT = path.resolve(
  __dirname,
  "../../../../prompt/new/导演视觉风格色卡_SKILL/第1期_SKILL_冷调与大地_001-080",
);

let rawDb: DatabaseAdapter.Database;
let references: PromptReferenceDB;

beforeEach(() => {
  rawDb = new DatabaseAdapter(":memory:");
  migratePromptReference(rawDb);
  references = new PromptReferenceDB(rawDb);
});

describe.skipIf(!fs.existsSync(ROOT))("real reference library", () => {
  it("imports the local director color cards into an isolated database", () => {
    const preview = previewReferenceLibrary(ROOT);
    expect(preview.items.length).toBeGreaterThan(0);
    expect(preview.categories.length).toBeGreaterThan(0);
    expect(preview.items.some((item) => Boolean(item.thumbnailPath))).toBe(true);
    expect(preview.items.filter((item) =>
      !item.style.lighting || !item.style.framing || !item.style.grading,
    )).toEqual([]);

    const committed = commitReferenceImport(references, preview);
    expect(committed.itemIds.length).toBe(preview.items.length);

    const stored = references.list();
    expect(stored.length).toBe(preview.items.length);
    expect(stored[0]?.nameZh).toBeTruthy();
    expect(stored[0]?.summary).toBeTruthy();
    expect(stored[0]?.sourcePath).toContain("导演视觉风格色卡");
  });
});