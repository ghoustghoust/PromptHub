import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import type {
  PromptReferenceItemPreview,
  PromptReferenceStyleProfile,
} from "../packages/shared/types/prompt-reference";
import { previewReferenceLibrary } from "../apps/desktop/src/main/services/prompt-reference-service";
import { isReferenceThumbnailSource } from "../apps/desktop/src/main/services/reference-thumbnail-path";

/**
 * Builds the bundled reference catalog from the editable color-card library.
 * The generated tree is what the app reads at runtime; prompt/ stays the
 * source of truth. Output must be byte-identical for an unchanged source, so
 * every field and file name is derived from card content only.
 */

const ROOT = path.resolve(__dirname, "..");
const SOURCE_ROOT = path.join(ROOT, "prompt", "references", "director-style");
const BUILTIN_REFERENCES = path.join(
  ROOT,
  "apps",
  "desktop",
  "resources",
  "builtin",
  "references",
);
const THUMBNAIL_DIR = path.join(BUILTIN_REFERENCES, "thumbs");
const CATALOG_PATH = path.join(BUILTIN_REFERENCES, "catalog.json");

const THUMBNAIL_WIDTH = 320;
const JPEG_QUALITY = 72;
const THUMBNAIL_BUDGET_BYTES = 5 * 1024 * 1024;
const EXPECTED_ENTRY_COUNT = 200;
/** Thumbnail file names are the catalog ids, so they must stay path-safe. */
const SAFE_DIRECTOR_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const OWNED_THUMBNAIL = /^[A-Za-z0-9][A-Za-z0-9_-]*\.jpg$/;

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

export interface BuiltinReferenceCatalog {
  /** Content hash of the entries; changes only when the catalog changes. */
  version: string;
  entries: BuiltinReferenceCatalogEntry[];
}

function fail(message: string): never {
  throw new Error(`[builtin-references] ${message}`);
}

/** Byte-order comparison keeps the sort independent of the host locale. */
function compareById(left: { id: string }, right: { id: string }): number {
  if (left.id === right.id) return 0;
  return left.id < right.id ? -1 : 1;
}

export function catalogVersion(entries: readonly BuiltinReferenceCatalogEntry[]): string {
  const digest = createHash("sha256").update(JSON.stringify(entries), "utf8").digest("hex");
  return `sha256:${digest}`;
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
  if (!fs.existsSync(SOURCE_ROOT) || !fs.statSync(SOURCE_ROOT).isDirectory()) {
    fail(`reference library root is missing: ${SOURCE_ROOT}`);
  }
  return SOURCE_ROOT;
}

/**
 * The bundle directory is generated, never authored. Refuse to write into a
 * path that escaped the builtin resources tree before touching any file.
 */
function requireOutputDirectories(): void {
  const relative = path.relative(BUILTIN_REFERENCES, THUMBNAIL_DIR);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    fail(`thumbnail directory escapes the builtin tree: ${THUMBNAIL_DIR}`);
  }
  const catalogRelative = path.relative(BUILTIN_REFERENCES, CATALOG_PATH);
  if (catalogRelative.startsWith("..") || path.isAbsolute(catalogRelative)) {
    fail(`catalog path escapes the builtin tree: ${CATALOG_PATH}`);
  }
  fs.mkdirSync(THUMBNAIL_DIR, { recursive: true });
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
  requireOutputDirectories();

  const entries: BuiltinReferenceCatalogEntry[] = [];
  const keep = new Set<string>();
  for (const item of preview.items) {
    const fileName = thumbFileName(item.directorId);
    const sourcePath = item.thumbnailPath;
    if (!sourcePath || !isReferenceThumbnailSource(sourcePath) || !fs.existsSync(sourcePath)) {
      fail(`card has no usable thumbnail image: ${item.sourcePath}`);
    }
    await writeThumbnail(sourcePath, path.join(THUMBNAIL_DIR, fileName));
    keep.add(fileName);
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

  const catalog: BuiltinReferenceCatalog = { version: catalogVersion(entries), entries };
  const catalogBytes = writeCatalog(catalog);
  const staleRemoved = removeStaleThumbnails(keep);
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