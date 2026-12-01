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
  const catalog: BuiltinReferenceCatalog = { version, entries };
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
  });
}

function seededThumbnail(directorId: string): string {
  return path.join(imagesDir, "references", `${directorId}.jpg`);
}

function rowsById(): Map<string, PromptReferenceItem> {
  return new Map(references.list().map((row) => [row.id, row]));
}

const userRow = (id: string): PromptReferenceItem => ({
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
});

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-builtin-reference-"));
  resources = path.join(root, "resources");
  imagesDir = path.join(root, "profile", "images");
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

    expect(second).toMatchObject({ inserted: 0, skipped: true, errors: [] });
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

    expect(result.inserted).toBe(2);
    expect(result.removed).toBe(1);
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
  });

  it("updates an existing row that already owns a built-in id", () => {
    references.saveItems([userRow("builtin-ref-1")]);
    writeCatalog(VERSION_ONE, [entry("1"), entry("2")]);
    writeThumbnail("1", "thumb-1");
    writeThumbnail("2", "thumb-2");

    const result = seed();

    expect(result.errors).toEqual([]);
    expect(result.inserted).toBe(2);
    const rows = rowsById();
    expect(rows.get("builtin-ref-1")?.sourcePath).toBe("builtin:director-style/1");
    expect(rows.get("builtin-ref-1")?.nameZh).toBe("导演 1");
    expect(rows.get("builtin-ref-1")?.createdAt).toBe(10);
  });

  it("reports a missing catalog without throwing or recording an install", () => {
    const result = seed();

    expect(result.skipped).toBe(true);
    expect(result.inserted).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/catalog/i);
    expect(installs.get(INSTALL_KEY)).toBeNull();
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