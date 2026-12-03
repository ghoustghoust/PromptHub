import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  assertReferenceSourceRoot,
  catalogVersion,
  readThumbnailDigests,
} from "../../../../../scripts/builtin-reference-catalog";

/**
 * Guards the committed bundle produced by `pnpm builtin:prepare`. The catalog
 * and its thumbnails ship inside the app, so a stale or absolute path here
 * breaks first-run seeding on a user machine, not in a unit test fixture.
 */

const REFERENCES_DIR = path.resolve(__dirname, "../../../resources/builtin/references");
/** The `thumbnail` field is relative to the builtin resources root. */
const BUILTIN_DIR = path.resolve(REFERENCES_DIR, "..");
const CATALOG_PATH = path.join(REFERENCES_DIR, "catalog.json");
const THUMBNAIL_DIR = path.join(REFERENCES_DIR, "thumbs");
const THUMBNAIL_BUDGET_BYTES = 5 * 1024 * 1024;
const THUMBNAIL_WIDTH = 320;
const EXPECTED_ENTRY_COUNT = 200;
const STYLE_TEXT_FIELDS = ["lighting", "framing", "grading"] as const;
const ENTRY_FIELDS = [
  "id",
  "directorId",
  "nameZh",
  "nameEn",
  "category",
  "nationality",
  "era",
  "summary",
  "palette",
  "style",
  "thumbnail",
  "sourceHash",
].sort();

interface CatalogEntry {
  id: string;
  directorId: string;
  nameZh: string;
  nameEn: string | null;
  category: string;
  nationality: string | null;
  era: string | null;
  summary: string;
  palette: string[];
  style: { lighting?: string; framing?: string; grading?: string; avoid: string[] };
  thumbnail: string;
  sourceHash: string;
}

interface Catalog {
  version: string;
  sourceDigest: string;
  entries: CatalogEntry[];
}

// JSON.parse widens to any; the committed catalog is asserted field by field below.
function readCatalog(): Catalog {
  return JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8")) as Catalog;
}

function directoryBytes(directory: string): number {
  let total = 0;
  for (const name of fs.readdirSync(directory)) {
    const stat = fs.statSync(path.join(directory, name));
    if (stat.isFile()) total += stat.size;
  }
  return total;
}

function isJpeg(filePath: string): boolean {
  const head = Buffer.alloc(3);
  const file = fs.openSync(filePath, "r");
  try {
    fs.readSync(file, head, 0, 3, 0);
  } finally {
    fs.closeSync(file);
  }
  return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
}

describe("bundled reference catalog", () => {
  const catalog = readCatalog();
  it("records a source digest distinct from the bundle version", () => {
    expect(catalog.sourceDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(catalog.sourceDigest).not.toBe(catalog.version);
  });

  it("keeps every director identity in the committed id map", () => {
    const map = JSON.parse(
      fs.readFileSync(path.join(REFERENCES_DIR, "director-ids.json"), "utf8"),
    ) as { entries: Array<{ key: string; id: string }> };
    const ids = new Set(map.entries.map((entry) => entry.id));
    expect(map.entries).toHaveLength(catalog.entries.length);
    expect(new Set(map.entries.map((entry) => entry.key)).size).toBe(map.entries.length);
    for (const entry of catalog.entries) expect(ids.has(entry.directorId)).toBe(true);
  });

  it("carries one entry per bundled color card", () => {
    expect(catalog.entries).toHaveLength(EXPECTED_ENTRY_COUNT);
    expect(fs.readdirSync(THUMBNAIL_DIR)).toHaveLength(EXPECTED_ENTRY_COUNT);
  });

  it("keeps ids unique and sorted so the file diff stays reviewable", () => {
    const ids = catalog.entries.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort());
    for (const entry of catalog.entries) {
      expect(entry.id).toBe(`builtin-ref-${entry.directorId}`);
      expect(entry.directorId).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);
    }
  });

  it("writes every documented field with no optional drift", () => {
    for (const entry of catalog.entries) {
      expect(Object.keys(entry).sort()).toEqual(ENTRY_FIELDS);
      expect(entry.nameZh.trim()).not.toBe("");
      expect(entry.category.trim()).not.toBe("");
      expect(entry.summary.trim()).not.toBe("");
      expect(entry.sourceHash).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.nameEn === null || entry.nameEn.trim() !== "").toBe(true);
      expect(entry.nationality === null || entry.nationality.trim() !== "").toBe(true);
      expect(entry.era === null || entry.era.trim() !== "").toBe(true);
      expect(entry.palette.length).toBeGreaterThan(0);
      for (const hex of entry.palette) expect(hex).toMatch(/^#[0-9a-fA-F]{6}$/);
      for (const key of STYLE_TEXT_FIELDS) {
        const value = entry.style[key];
        expect(value === undefined || value.trim() !== "").toBe(true);
      }
      expect(Array.isArray(entry.style.avoid)).toBe(true);
    }
  });

  it("documents the style fields every committed card declares", () => {
    for (const key of STYLE_TEXT_FIELDS) {
      const declared = catalog.entries.filter((entry) => entry.style[key] !== undefined);
      expect(declared).toHaveLength(EXPECTED_ENTRY_COUNT);
    }
  });

  it("points at committed thumbnails with relative bundle paths", () => {
    for (const entry of catalog.entries) {
      expect(entry.thumbnail).toBe(`references/thumbs/${entry.directorId}.jpg`);
      expect(path.isAbsolute(entry.thumbnail)).toBe(false);
      expect(entry.thumbnail.includes("..")).toBe(false);
      const absolute = path.join(BUILTIN_DIR, entry.thumbnail);
      expect(fs.existsSync(absolute)).toBe(true);
      expect(isJpeg(absolute)).toBe(true);
    }
  });

  it("keeps the thumbnail payload inside the bundle budget", () => {
    expect(directoryBytes(THUMBNAIL_DIR)).toBeLessThan(THUMBNAIL_BUDGET_BYTES);
  });

  it("ships thumbnails at the bundled width", async () => {
    for (const entry of catalog.entries) {
      const metadata = await sharp(path.join(BUILTIN_DIR, entry.thumbnail)).metadata();
      expect(metadata.format).toBe("jpeg");
      expect(metadata.width).toBe(THUMBNAIL_WIDTH);
    }
  });

  it("derives the version from the entries and the thumbnail bytes", () => {
    const thumbnails = readThumbnailDigests(
      THUMBNAIL_DIR,
      catalog.entries.map((entry) => `${entry.directorId}.jpg`),
    );
    const expected = catalogVersion(catalog.entries, thumbnails);
    expect(catalog.version).toBe(expected);
    expect(catalog.version).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

/**
 * Regeneration is an explicit maintainer step; ordinary builds and clean
 * clones rely on the committed bytes, so the guard must only fire for the
 * explicit regeneration path.
 */
describe("reference generator source guard", () => {
  it("fails loudly with the missing source path", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-reference-source-"));
    const missing = path.join(root, "director-style");
    try {
      const run = (): void => assertReferenceSourceRoot(missing);
      expect(run).toThrow(/editable reference source is missing/);
      expect(run).toThrow(missing);
      expect(run).toThrow(/builtin:references/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("accepts a directory and rejects a file at the source path", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-reference-source-"));
    const source = path.join(root, "director-style");
    const file = path.join(root, "not-a-directory");
    try {
      fs.mkdirSync(source);
      fs.writeFileSync(file, "x");
      expect(() => assertReferenceSourceRoot(source)).not.toThrow();
      expect(() => assertReferenceSourceRoot(file)).toThrow(/not a directory/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
