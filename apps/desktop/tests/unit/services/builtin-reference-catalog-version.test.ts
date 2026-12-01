import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  catalogVersion,
  readThumbnailDigests,
  type BuiltinReferenceCatalogEntry,
} from "../../../../../scripts/builtin-reference-catalog";

/**
 * The bundle version is the only signal Task 5b uses to decide whether to
 * re-seed. It must change when a thumbnail image changes, even if every card
 * field stays identical, otherwise an updated source image ships stale bytes.
 */

const TEMP_PREFIX = "prompthub-builtin-ref-version-";
const VERSION_PATTERN = /^sha256:[0-9a-f]{64}$/;

function createEntry(directorId: string): BuiltinReferenceCatalogEntry {
  return {
    id: `builtin-ref-${directorId}`,
    directorId,
    nameZh: `导演 ${directorId}`,
    nameEn: null,
    category: "test",
    nationality: null,
    era: null,
    summary: "summary",
    palette: ["#101010"],
    style: { avoid: [] },
    thumbnail: `references/thumbs/${directorId}.jpg`,
    sourceHash: "0".repeat(64),
  };
}

describe("builtin catalog version", () => {
  const temporaryDirectories: string[] = [];

  function createThumbnailDirectory(): string {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
    temporaryDirectories.push(directory);
    return directory;
  }

  afterEach(() => {
    for (const directory of temporaryDirectories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("changes when thumbnail bytes change and the entries do not", () => {
    const directory = createThumbnailDirectory();
    fs.writeFileSync(path.join(directory, "001.jpg"), "first-thumbnail-bytes");
    fs.writeFileSync(path.join(directory, "002.jpg"), "second-thumbnail-bytes");
    const entries = [createEntry("001"), createEntry("002")];
    const names = ["001.jpg", "002.jpg"];

    const initial = catalogVersion(entries, readThumbnailDigests(directory, names));
    expect(initial).toMatch(VERSION_PATTERN);
    expect(catalogVersion(entries, readThumbnailDigests(directory, names))).toBe(initial);

    fs.writeFileSync(path.join(directory, "002.jpg"), "replaced-thumbnail-bytes");
    const afterImageChange = catalogVersion(entries, readThumbnailDigests(directory, names));

    expect(afterImageChange).not.toBe(initial);
    expect(afterImageChange).toMatch(VERSION_PATTERN);
  });

  it("ignores the order in which thumbnail names are supplied", () => {
    const directory = createThumbnailDirectory();
    fs.writeFileSync(path.join(directory, "001.jpg"), "first-thumbnail-bytes");
    fs.writeFileSync(path.join(directory, "002.jpg"), "second-thumbnail-bytes");
    const entries = [createEntry("001"), createEntry("002")];

    const forward = catalogVersion(
      entries,
      readThumbnailDigests(directory, ["001.jpg", "002.jpg"]),
    );
    const reversed = catalogVersion(
      entries,
      readThumbnailDigests(directory, ["002.jpg", "001.jpg"]),
    );

    expect(reversed).toBe(forward);
  });

  it("changes when a catalog entry changes", () => {
    const directory = createThumbnailDirectory();
    fs.writeFileSync(path.join(directory, "001.jpg"), "first-thumbnail-bytes");
    const names = ["001.jpg"];
    const base = [createEntry("001")];
    const renamed = [{ ...createEntry("001"), nameZh: "另一个名字" }];

    expect(catalogVersion(renamed, readThumbnailDigests(directory, names))).not.toBe(
      catalogVersion(base, readThumbnailDigests(directory, names)),
    );
  });
});