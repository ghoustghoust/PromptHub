import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { PromptReferenceStyleProfile } from "../packages/shared/types/prompt-reference";

/**
 * Catalog shape and version contract for the bundled reference bundle.
 * Kept free of Electron and sharp imports so the generator and its tests can
 * share one definition of what `version` covers.
 */

export interface BuiltinReferenceCatalogEntry {
  id: string;
  directorId: string;
  nameZh: string;
  nameEn: string | null;
  category: string;
  nationality: string | null;
  era: string | null;
  summary: string;
  palette: string[];
  style: PromptReferenceStyleProfile;
  /** Bundle-relative path inside resources/builtin. */
  thumbnail: string;
  sourceHash: string;
}

export interface BuiltinReferenceThumbnailDigest {
  /** Thumbnail file name inside the thumbs directory, e.g. `001.jpg`. */
  name: string;
  sha256: string;
}

export interface BuiltinReferenceCatalog {
  /** Content hash of the entries and their thumbnail bytes. */
  version: string;
  entries: BuiltinReferenceCatalogEntry[];
}

function compareByName(
  left: BuiltinReferenceThumbnailDigest,
  right: BuiltinReferenceThumbnailDigest,
): number {
  if (left.name === right.name) return 0;
  return left.name < right.name ? -1 : 1;
}

function sha256File(filePath: string): string {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

/**
 * Digests the encoded thumbnail files that belong to the catalog. The catalog
 * version must cover these bytes: an edited source image can re-encode to
 * different JPEG bytes while every card field stays the same, and a version
 * derived from the entries alone would then skip a needed re-seed.
 */
export function readThumbnailDigests(
  directory: string,
  fileNames: readonly string[],
): BuiltinReferenceThumbnailDigest[] {
  return fileNames
    .map((name) => ({ name, sha256: sha256File(path.join(directory, name)) }))
    .sort(compareByName);
}

/**
 * Content hash over the ordered entries plus the sorted thumbnail digests.
 * Only content enters the payload: no timestamp, host path or iteration order,
 * so an unchanged checkout reproduces the same version.
 */
export function catalogVersion(
  entries: readonly BuiltinReferenceCatalogEntry[],
  thumbnails: readonly BuiltinReferenceThumbnailDigest[],
): string {
  const payload = JSON.stringify({
    entries,
    thumbnails: [...thumbnails]
      .sort(compareByName)
      .map((thumbnail) => [thumbnail.name, thumbnail.sha256]),
  });
  return `sha256:${createHash("sha256").update(payload, "utf8").digest("hex")}`;
}