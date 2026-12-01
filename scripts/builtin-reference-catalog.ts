import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { BuiltinReferenceCatalogEntry } from "../packages/shared/types/builtin-reference";

/**
 * Version contract for the bundled reference catalog. The catalog types live
 * in `@prompthub/shared` so the desktop seeder and this generator share one
 * definition; only the build-time hashing stays here, free of Electron and
 * sharp imports.
 */

export type {
  BuiltinReferenceCatalog,
  BuiltinReferenceCatalogEntry,
} from "../packages/shared/types/builtin-reference";

export interface BuiltinReferenceThumbnailDigest {
  /** Thumbnail file name inside the thumbs directory, e.g. `001.jpg`. */
  name: string;
  sha256: string;
}

/** Editable reference library inside the repository; not committed. */
export const REFERENCE_SOURCE_RELATIVE_PATH = path.join("prompt", "references", "director-style");

/**
 * The committed catalog under `apps/desktop/resources/builtin/references` is
 * the release artifact. Regeneration is an explicit maintainer step that needs
 * the editable library, so only that step fails loudly when the source is
 * absent; ordinary builds and clean clones use the committed bytes as-is.
 */
export function assertReferenceSourceRoot(sourceRoot: string): void {
  let stats: fs.Stats;
  try {
    stats = fs.statSync(sourceRoot);
  } catch {
    throw new Error(
      `[builtin-references] editable reference source is missing at ${sourceRoot}; ` +
        "the committed catalog ships as-is. Run `pnpm builtin:references` only where " +
        "the source tree is present.",
    );
  }
  if (!stats.isDirectory()) {
    throw new Error(
      `[builtin-references] editable reference source is not a directory: ${sourceRoot}`,
    );
  }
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
