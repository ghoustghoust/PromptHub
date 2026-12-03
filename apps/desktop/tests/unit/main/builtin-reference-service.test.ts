import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BuiltinContentDB,
  DatabaseAdapter,
  migrateBuiltinContent,
  migratePromptReference,
  PromptReferenceDB,
} from "@prompthub/db";
import type { PromptReferenceItem } from "@prompthub/shared/types";
import type {
  BuiltinReferenceCatalog,
  BuiltinReferenceCatalogEntry,
} from "@prompthub/shared/types/builtin-reference";
import { seedBuiltinReferences } from "../../../src/main/services/builtin-reference-service";

const INSTALL_KEY = "references:director-style";
const VERSION_ONE = `sha256:${"1".repeat(64)}`;
const VERSION_TWO = `sha256:${"2".repeat(64)}`;

let root: string;
let resources: string;
let imagesDir: string;
let database: DatabaseAdapter.Database;
let installs: BuiltinContentDB;
let references: PromptReferenceDB;
let logs: string[];

function entry(directorId: string, overrides: Partial<BuiltinReferenceCatalogEntry> = {}): BuiltinReferenceCatalogEntry {
  return {
    id: `builtin-ref-${directorId}`,
    directorId,
    nameZh: `导演 ${directorId}`,
    nameEn: null,
    category: "黑色悬疑",
    nationality: null,
    era: null,
    summary: `风格 ${directorId}`,
    palette: ["#101010", "#202020"],
    style: { lighting: "侧光", framing: "固定机位", grading: "冷灰", avoid: ["暖滤镜"] },
    thumbnail: `references/thumbs/${directorId}.jpg`,
    sourceHash: "a".repeat(64),
    ...overrides,
  };
}

function writeCatalog(version: string, entries: BuiltinReferenceCatalogEntry[]): void {
  const catalog: BuiltinReferenceCatalog = {
    version,
    sourceDigest: `sha256:${"0".repeat(64)}`,
    entries,
  };
  const file = path.join(resources, "references", "catalog.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(catalog, null, 2), "utf8");
}

function writeThumbnail(directorId: string, bytes: string): void {
  const file = path.join(resources, "references", "thumbs", `${directorId}.jpg`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

function seed(overrides: { installedAt?: number } = {}): ReturnType<typeof seedBuiltinReferences> {
  return seedBuiltinReferences(database, {
    resourcesPath: resources,
    imagesDir,
    installedAt: overrides.installedAt ?? 1_000,
    log: (message: string) => logs.push(message),
  });
}

function seededThumbnail(directorId: string): string {
  return path.join(imagesDir, "references", `${directorId}.jpg`);
}

/** Startup logs may carry counts and error classes, never paths or card names. */
function expectNoPathOrCardLeak(messages: string[]): void {
  const text = messages.join("\n");
  expect(text).not.toContain(root);
  expect(text).not.toContain(imagesDir);
  expect(text).not.toMatch(/[A-Za-z]:[\\/]/);
  expect(text).not.toMatch(/references\/[^/\s]+\.jpg/);
}

function rowsById(): Map<string, PromptReferenceItem> {
  return new Map(references.list().map((row) => [row.id, row]));
}

const userRow = (
  id: string,
  overrides: Partial<PromptReferenceItem> = {},
): PromptReferenceItem => ({
  id,
  nameZh: "用户卡片",
  category: "用户分类",
  summary: "用户导入的卡片",
  palette: ["#000000"],
  style: { avoid: [] },
  sourcePath: "user/imported-card",
  sourceHash: "b".repeat(64),
  createdAt: 10,
  updatedAt: 10,
  ...overrides,
});

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-builtin-reference-"));
  resources = path.join(root, "resources");
  imagesDir = path.join(root, "profile", "images");
  logs = [];
  database = new DatabaseAdapter(":memory:");
  migratePromptReference(database);
  migrateBuiltinContent(database);
  installs = new BuiltinContentDB(database);
  references = new PromptReferenceDB(database);
});

afterEach(() => {
  database.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("built-in reference seeding", () => {
  it("copies thumbnails and seeds stable ids once", () => {
    writeCatalog(VERSION_ONE, [entry("1"), entry("2"), entry("3")]);
    for (const directorId of ["1", "2", "3"]) writeThumbnail(directorId, `thumb-${directorId}`);

    const first = seed();

    expect(first.inserted).toBe(3);
    expect(first.updated).toBe(0);
    expect(first.skippedEntries).toBe(0);
    expect(first.skipped).toBe(false);
    expect(first.errors).toEqual([]);
    const rows = references.list();
    expect(rows.map((row) => row.id).sort()).toEqual([
      "builtin-ref-1",
      "builtin-ref-2",
      "builtin-ref-3",
    ]);
    for (const row of rows) {
      expect(row.sourcePath).toMatch(/^builtin:director-style\/[123]$/);
      expect(row.sourceHash).toBe(VERSION_ONE);
      expect(row.thumbnailPath).toMatch(/^references\/[123]\.jpg$/);
      expect(path.isAbsolute(row.thumbnailPath ?? "")).toBe(false);
      expect(row.createdAt).toBe(1_000);
      expect(row.nameEn).toBeUndefined();
      expect(row.nationality).toBeUndefined();
      expect(row.era).toBeUndefined();
    }
    for (const directorId of ["1", "2", "3"]) {
      expect(fs.readFileSync(seededThumbnail(directorId), "utf8")).toBe(`thumb-${directorId}`);
    }
    const record = installs.get(INSTALL_KEY);
    expect(record).toMatchObject({
      key: INSTALL_KEY,
      kind: "reference",
      version: VERSION_ONE,
      sourceHash: VERSION_ONE,
      targetHash: VERSION_ONE,
      packId: null,
      installedAt: 1_000,
    });

    // A user-replaced thumbnail proves the second run copies nothing.
    fs.writeFileSync(seededThumbnail("2"), "kept");
    const second = seed();

    expect(second).toMatchObject({ inserted: 0, updated: 0, skipped: true, errors: [] });
    expect(fs.readFileSync(seededThumbnail("2"), "utf8")).toBe("kept");
    expect(references.list()).toHaveLength(3);
  });

  it("reseeds a changed catalog without changing ids or creation times", () => {
    writeCatalog(VERSION_ONE, [entry("1"), entry("2"), entry("3")]);
    for (const directorId of ["1", "2", "3"]) writeThumbnail(directorId, `thumb-${directorId}`);
    seed();
    const createdBefore = rowsById().get("builtin-ref-1")?.createdAt;

    writeCatalog(VERSION_TWO, [
      entry("1", { nameEn: "Director One", nameZh: "导演 一" }),
      entry("2", { summary: "新风格" }),
    ]);
    writeThumbnail("1", "thumb-1-v2");
    const result = seed({ installedAt: 2_000 });

    expect(result.inserted).toBe(0);
    expect(result.updated).toBe(2);
    expect(result.removed).toBe(1);
    expect(result.skippedEntries).toBe(0);
    expect(result.skipped).toBe(false);
    const rows = rowsById();
    expect([...rows.keys()].sort()).toEqual(["builtin-ref-1", "builtin-ref-2"]);
    expect(rows.get("builtin-ref-1")?.nameZh).toBe("导演 一");
    expect(rows.get("builtin-ref-2")?.summary).toBe("新风格");
    expect(rows.get("builtin-ref-1")?.createdAt).toBe(createdBefore);
    expect(rows.get("builtin-ref-1")?.updatedAt).toBe(2_000);
    expect(fs.readFileSync(seededThumbnail("1"), "utf8")).toBe("thumb-1-v2");
    expect(fs.existsSync(seededThumbnail("3"))).toBe(false);
    expect(installs.get(INSTALL_KEY)?.version).toBe(VERSION_TWO);
    expectNoPathOrCardLeak(logs);
  });

  it("keeps a user library that was imported before the first seed", () => {
    // Upgrade path: a real profile already imported the 200-card catalog, so
    // there is no built-in install record and no built-in source prefix.
    references.saveItems([
      userRow("user-card-1", { nameZh: "黑泽明", sourcePath: "user/director-style/001" }),
      userRow("user-card-2", { nameZh: "希区柯克", sourcePath: "user/director-style/002" }),
    ]);
    writeCatalog(VERSION_ONE, [entry("1"), entry("2")]);
    writeThumbnail("1", "thumb-1");
    writeThumbnail("2", "thumb-2");

    const first = seed();

    expect(first).toMatchObject({
      inserted: 0,
      updated: 0,
      removed: 0,
      skippedEntries: 0,
      skipped: true,
      errors: [],
    });
    const rowsAfterFirst = references.list();
    expect(rowsAfterFirst.map((row) => row.id).sort()).toEqual(["user-card-1", "user-card-2"]);
    expect(rowsAfterFirst.every((row) => row.id.startsWith("builtin-ref-"))).toBe(false);
    expect(rowsAfterFirst.map((row) => row.nameZh).sort()).toEqual(["希区柯克", "黑泽明"]);
    expect(fs.existsSync(path.join(imagesDir, "references"))).toBe(false);
    expect(installs.get(INSTALL_KEY)?.version).toBe(VERSION_ONE);
    // Startup notes stay aggregate-only: no card names or user paths.
    const startupNote = logs.join("\n");
    expect(startupNote).toContain("2");
    expect(startupNote).toContain(VERSION_ONE);
    expect(startupNote).not.toContain("黑泽明");
    expect(startupNote).not.toContain("user/director-style");

    // A new catalog version must not resurrect seeding over the user library.
    writeCatalog(VERSION_TWO, [entry("1"), entry("2"), entry("3")]);
    writeThumbnail("3", "thumb-3");
    const second = seed({ installedAt: 2_000 });

    expect(second).toMatchObject({ inserted: 0, updated: 0, skipped: true, errors: [] });
    expect(references.list().map((row) => row.id).sort()).toEqual([
      "user-card-1",
      "user-card-2",
    ]);
    expect(fs.existsSync(path.join(imagesDir, "references"))).toBe(false);
    expect(installs.get(INSTALL_KEY)?.version).toBe(VERSION_TWO);
    expect(installs.get(INSTALL_KEY)?.installedAt).toBe(2_000);
  });

  it("leaves a row that owns a built-in id from another source untouched", () => {
    writeCatalog(VERSION_ONE, [entry("1"), entry("2")]);
    writeThumbnail("1", "thumb-1");
    writeThumbnail("2", "thumb-2");
    seed();
    // A user row ends up owning a built-in id through its own source path.
    references.remove("builtin-ref-1");
    references.saveItems([userRow("builtin-ref-1", { sourcePath: "user/replaced-card" })]);

    writeCatalog(VERSION_TWO, [entry("1", { summary: "新风格" }), entry("2", { summary: "新风格" })]);
    writeThumbnail("1", "thumb-1-v2");
    const result = seed({ installedAt: 2_000 });

    expect(result.inserted).toBe(0);
    expect(result.updated).toBe(1);
    expect(result.removed).toBe(0);
    expect(result.skippedEntries).toBe(1);
    expect(result.errors).toEqual([]);
    const rows = rowsById();
    expect(rows.get("builtin-ref-1")?.sourcePath).toBe("user/replaced-card");
    expect(rows.get("builtin-ref-1")?.nameZh).toBe("用户卡片");
    expect(rows.get("builtin-ref-1")?.createdAt).toBe(10);
    expect(rows.get("builtin-ref-2")?.summary).toBe("新风格");
    expect(installs.get(INSTALL_KEY)?.version).toBe(VERSION_TWO);
  });

  it("keeps a stale thumbnail that another row still references", () => {
    writeCatalog(VERSION_ONE, [entry("1"), entry("2")]);
    writeThumbnail("1", "thumb-1");
    writeThumbnail("2", "thumb-2");
    seed();
    references.saveItems([
      userRow("user-card", {
        sourcePath: "user/shared-thumb",
        thumbnailPath: "references/2.jpg",
      }),
    ]);

    writeCatalog(VERSION_TWO, [entry("1")]);
    const result = seed({ installedAt: 2_000 });

    expect(result.removed).toBe(1);
    expect(fs.existsSync(seededThumbnail("2"))).toBe(true);
    expect(rowsById().has("builtin-ref-2")).toBe(false);
    expect(logs.join("\n")).toContain("kept 1 still-referenced thumbnail");
  });

  it("reports stale thumbnail cleanup as counts without paths or card names", () => {
    writeCatalog(VERSION_ONE, [entry("1"), entry("2"), entry("3")]);
    for (const directorId of ["1", "2", "3"]) writeThumbnail(directorId, `thumb-${directorId}`);
    seed();
    // Card 2 survives because another row uses its thumbnail.
    references.saveItems([
      userRow("user-card", {
        sourcePath: "user/shared-thumb",
        thumbnailPath: "references/2.jpg",
      }),
    ]);
    // Card 3 cannot be removed: a non-empty directory occupies its file name.
    fs.rmSync(seededThumbnail("3"));
    fs.mkdirSync(seededThumbnail("3"));
    fs.writeFileSync(path.join(seededThumbnail("3"), "blocker"), "x");

    writeCatalog(VERSION_TWO, [entry("1")]);
    logs.length = 0;
    const result = seed({ installedAt: 2_000 });

    expect(result.removed).toBe(2);
    expect(result.errors).toEqual([]);
    expect(fs.existsSync(seededThumbnail("2"))).toBe(true);
    expect(fs.existsSync(seededThumbnail("3"))).toBe(true);
    const text = logs.join("\n");
    expect(text).toContain("kept 1 still-referenced thumbnail");
    expect(text).toMatch(/failed to remove 1 stale thumbnail: \S+/);
    expect(text).not.toContain("blocker");
    expectNoPathOrCardLeak(logs);
  });

  it("reports a missing catalog without throwing or recording an install", () => {
    const result = seed();

    expect(result.skipped).toBe(true);
    expect(result.inserted).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/catalog/i);
    expect(installs.get(INSTALL_KEY)).toBeNull();
    expectNoPathOrCardLeak(logs);
  });

  it("reports a failed database write and leaves no install record", () => {
    writeCatalog(VERSION_ONE, [entry("1")]);
    writeThumbnail("1", "thumb-1");
    database.exec(
      "CREATE TRIGGER block_reference_insert BEFORE INSERT ON prompt_reference_items " +
        "BEGIN SELECT RAISE(ABORT, 'insert blocked'); END;",
    );

    const result = seed();

    expect(result.inserted).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/insert blocked/);
    expect(installs.get(INSTALL_KEY)).toBeNull();
    expect(references.list()).toEqual([]);
  });

  it("rejects catalog thumbnails that escape the bundled resources tree", () => {
    writeCatalog(VERSION_ONE, [entry("1", { thumbnail: "../../outside.jpg" })]);
    writeThumbnail("1", "thumb-1");

    const result = seed();

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/thumbnail/i);
    expect(references.list()).toEqual([]);
    expect(installs.get(INSTALL_KEY)).toBeNull();
  });

  it("rejects absolute thumbnail paths and unsafe director ids", () => {
    writeCatalog(VERSION_ONE, [
      entry("1", { thumbnail: path.join(root, "outside.jpg") }),
      entry("2"),
    ]);
    writeThumbnail("1", "thumb-1");
    writeThumbnail("2", "thumb-2");

    const result = seed();

    expect(result.errors.length).toBeGreaterThan(0);
    expect(references.list()).toEqual([]);
    expect(installs.get(INSTALL_KEY)).toBeNull();
    expect(fs.existsSync(seededThumbnail("2"))).toBe(false);
  });

  it("seeds the committed catalog without a source tree", () => {
    const bundled = path.resolve(__dirname, "../../../resources/builtin");

    const result = seedBuiltinReferences(database, {
      resourcesPath: bundled,
      imagesDir,
      installedAt: 3_000,
    });

    expect(result.errors).toEqual([]);
    expect(result.inserted).toBe(200);
    const rows = references.list();
    expect(rows).toHaveLength(200);
    expect(rows.filter((row) => row.id.startsWith("builtin-ref-"))).toHaveLength(200);
    expect(rows.every((row) => row.thumbnailPath?.startsWith("references/"))).toBe(true);
    expect(fs.readdirSync(path.join(imagesDir, "references"))).toHaveLength(200);
    expect(fs.statSync(path.join(imagesDir, "references", "001.jpg")).size).toBeGreaterThan(0);
  });
});
