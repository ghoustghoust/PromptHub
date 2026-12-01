import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { PromptReferenceItemPreview } from "../packages/shared/types/prompt-reference";
import { previewReferenceLibrary } from "../apps/desktop/src/main/services/prompt-reference-service";
import { isReferenceThumbnailSource } from "../apps/desktop/src/main/services/reference-thumbnail-path";
import {
  assertReferenceSourceRoot,
  catalogVersion,
  readThumbnailDigests,
  REFERENCE_SOURCE_RELATIVE_PATH,
  type BuiltinReferenceCatalog,
  type BuiltinReferenceCatalogEntry,
} from "./builtin-reference-catalog";

/**
 * Regenerates the bundled reference catalog from the editable color-card
 * library. The generated tree is committed and ships inside the app, so
 * builds read the committed bytes and never re-encode here. Run it explicitly
 * with `pnpm builtin:references`; that step needs prompt/, which a clean clone
 * does not carry. Output must be byte-identical for an unchanged source, so
 * every field and file name is derived from card content only.
 */

const ROOT = path.resolve(__dirname, "..");
const SOURCE_ROOT = path.join(ROOT, REFERENCE_SOURCE_RELATIVE_PATH);
/** Everything below this root is copied into the packaged app. */
const BUILTIN_ROOT = path.join(ROOT, "apps", "desktop", "resources", "builtin");
const REFERENCES_ROOT = path.join(BUILTIN_ROOT, "references");
const THUMBNAIL_DIR = path.join(REFERENCES_ROOT, "thumbs");
const CATALOG_PATH = path.join(REFERENCES_ROOT, "catalog.json");

const THUMBNAIL_WIDTH = 320;
const JPEG_QUALITY = 72;
const THUMBNAIL_BUDGET_BYTES = 5 * 1024 * 1024;
const EXPECTED_ENTRY_COUNT = 200;
/** Thumbnail file names are the catalog ids, so they must stay path-safe. */
const SAFE_DIRECTOR_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const OWNED_THUMBNAIL = /^[A-Za-z0-9][A-Za-z0-9_-]*\.jpg$/;

function fail(message: string): never {
  throw new Error(`[builtin-references] ${message}`);
}

/** Byte-order comparison keeps the sort independent of the host locale. */
function compareById(left: { id: string }, right: { id: string }): number {
  if (left.id === right.id) return 0;
  return left.id < right.id ? -1 : 1;
}

function directoryBytes(directory: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(directory)) {
    const target = path.join(directory, entry);
    const stat = fs.statSync(target);
    if (stat.isFile()) total += stat.size;
  }
  return total;
}

function requireSourceRoot(): string {
  assertReferenceSourceRoot(SOURCE_ROOT);
  return SOURCE_ROOT;
}

/**
 * The bundle directory is generated, never authored. Every write target is
 * resolved and checked against the packaged builtin root, so a bad constant or
 * an escaping relative segment fails before any file is touched.
 */
function assertInsideBuiltinRoot(target: string): string {
  const resolved = path.resolve(target);
  const relative = path.relative(BUILTIN_ROOT, resolved);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    fail(`write target is outside the builtin bundle: ${resolved}`);
  }
  return resolved;
}

function requireOutputDirectories(): string {
  const thumbnailDirectory = assertInsideBuiltinRoot(THUMBNAIL_DIR);
  assertInsideBuiltinRoot(CATALOG_PATH);
  fs.mkdirSync(thumbnailDirectory, { recursive: true });
  return thumbnailDirectory;
}

function thumbFileName(directorId: string | undefined): string {
  const value = directorId?.trim() ?? "";
  if (!SAFE_DIRECTOR_ID.test(value)) {
    fail(`director id is not usable as a thumbnail file name: ${JSON.stringify(directorId)}`);
  }
  return `${value}.jpg`;
}

async function writeThumbnail(sourcePath: string, targetPath: string): Promise<void> {
  await sharp(sourcePath)
    .rotate()
    .resize({ width: THUMBNAIL_WIDTH, withoutEnlargement: true })
    .jpeg({ quality: JPEG_QUALITY })
    .toFile(targetPath);
}

function buildEntry(
  item: PromptReferenceItemPreview,
  fileName: string,
): BuiltinReferenceCatalogEntry {
  const directorId = item.directorId?.trim();
  if (!directorId) fail(`card has no director id: ${item.sourcePath}`);
  if (item.palette.length === 0) fail(`card has no palette hexes: ${item.sourcePath}`);
  return {
    id: `builtin-ref-${directorId}`,
    directorId,
    nameZh: item.nameZh,
    nameEn: item.nameEn ?? null,
    category: item.category,
    nationality: item.nationality ?? null,
    era: item.era ?? null,
    summary: item.summary,
    palette: [...item.palette],
    style: item.style,
    thumbnail: `references/thumbs/${fileName}`,
    sourceHash: item.sourceHash,
  };
}

/** Removes thumbnails of cards that no longer exist; returns the file names. */
function removeStaleThumbnails(keep: ReadonlySet<string>): string[] {
  const removed: string[] = [];
  for (const name of fs.readdirSync(THUMBNAIL_DIR).sort()) {
    if (!OWNED_THUMBNAIL.test(name) || keep.has(name)) continue;
    fs.rmSync(path.join(THUMBNAIL_DIR, name), { force: true });
    removed.push(name);
  }
  return removed;
}

function writeCatalog(catalog: BuiltinReferenceCatalog): number {
  const serialized = `${JSON.stringify(catalog, null, 2)}\n`;
  fs.writeFileSync(CATALOG_PATH, serialized, "utf8");
  return Buffer.byteLength(serialized);
}

interface BuildSummary {
  version: string;
  entries: number;
  thumbnailsWritten: number;
  thumbnailBytes: number;
  catalogBytes: number;
  staleRemoved: string[];
  skipped: number;
  conflicts: number;
}

async function buildCatalog(): Promise<BuildSummary> {
  const preview = previewReferenceLibrary(requireSourceRoot());
  const thumbnailDirectory = requireOutputDirectories();

  const entries: BuiltinReferenceCatalogEntry[] = [];
  const targets = new Map<string, string>();
  for (const item of preview.items) {
    const fileName = thumbFileName(item.directorId);
    const sourcePath = item.thumbnailPath;
    if (!sourcePath || !isReferenceThumbnailSource(sourcePath) || !fs.existsSync(sourcePath)) {
      fail(`card has no usable thumbnail image: ${item.sourcePath}`);
    }
    const targetPath = assertInsideBuiltinRoot(path.join(thumbnailDirectory, fileName));
    await writeThumbnail(sourcePath, targetPath);
    targets.set(fileName, targetPath);
    entries.push(buildEntry(item, fileName));
  }

  entries.sort(compareById);
  const ids = new Set<string>();
  for (const entry of entries) {
    if (ids.has(entry.id)) fail(`duplicate catalog id: ${entry.id}`);
    ids.add(entry.id);
  }
  if (entries.length !== EXPECTED_ENTRY_COUNT) {
    console.warn(
      `[builtin-references] expected ${EXPECTED_ENTRY_COUNT} cards, generated ${entries.length}`,
    );
  }

  const thumbnails = readThumbnailDigests(thumbnailDirectory, [...targets.keys()]);
  const catalog: BuiltinReferenceCatalog = { version: catalogVersion(entries, thumbnails), entries };
  const catalogBytes = writeCatalog(catalog);
  const staleRemoved = removeStaleThumbnails(new Set(targets.keys()));
  const thumbnailBytes = directoryBytes(THUMBNAIL_DIR);
  if (thumbnailBytes > THUMBNAIL_BUDGET_BYTES) {
    console.warn(
      `[builtin-references] thumbnails use ${(thumbnailBytes / 1024 / 1024).toFixed(2)}MB, over the ${THUMBNAIL_BUDGET_BYTES / 1024 / 1024}MB budget`,
    );
  }
  return {
    version: catalog.version,
    entries: entries.length,
    thumbnailsWritten: entries.length,
    thumbnailBytes,
    catalogBytes,
    staleRemoved,
    skipped: preview.skipped.length,
    conflicts: preview.conflicts.length,
  };
}

void (async (): Promise<void> => {
  try {
    const summary = await buildCatalog();
    console.log("BUILTIN_REFERENCES", JSON.stringify(summary));
  } catch (error) {
    console.error("Builtin reference generation failed", error);
    process.exitCode = 1;
  }
})();
