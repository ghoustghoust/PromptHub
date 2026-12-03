import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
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
/** Stable director identity -> numeric id. Inserting a card never renumbers. */
const DIRECTOR_ID_MAP_PATH = path.join(REFERENCES_ROOT, "director-ids.json");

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

interface DirectorIdMapEntry {
  key: string;
  id: string;
}

interface DirectorIdMap {
  version: 1;
  entries: DirectorIdMapEntry[];
}

function identityKey(item: PromptReferenceItemPreview): string {
  const name = item.nameEn?.trim() || item.nameZh.trim();
  return `${name}|${item.category.trim()}|${item.nationality?.trim() ?? ""}`;
}

function readDirectorIdMap(): Map<string, string> {
  if (!fs.existsSync(DIRECTOR_ID_MAP_PATH)) return new Map();
  const raw = JSON.parse(fs.readFileSync(DIRECTOR_ID_MAP_PATH, "utf8")) as DirectorIdMap;
  if (raw.version !== 1 || !Array.isArray(raw.entries)) {
    fail("director id map has an unsupported shape");
  }
  const map = new Map<string, string>();
  const ids = new Set<string>();
  for (const entry of raw.entries) {
    if (!entry.key || !SAFE_DIRECTOR_ID.test(entry.id)) {
      fail("director id map contains an invalid entry");
    }
    if (map.has(entry.key) || ids.has(entry.id)) {
      fail(`director id map has a duplicate key or id: ${entry.key}`);
    }
    map.set(entry.key, entry.id);
    ids.add(entry.id);
  }
  return map;
}

function writeDirectorIdMap(map: Map<string, string>): void {
  const entries = [...map.entries()]
    .map(([key, id]) => ({ key, id }))
    .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
  fs.writeFileSync(
    DIRECTOR_ID_MAP_PATH,
    `${JSON.stringify({ version: 1, entries }, null, 2)}\n`,
    "utf8",
  );
}

function allocateDirectorId(used: Set<string>): string {
  let value = 1;
  for (;;) {
    const id = String(value).padStart(3, "0");
    if (!used.has(id)) return id;
    value += 1;
  }
}

function buildEntry(
  item: PromptReferenceItemPreview,
  fileName: string,
  directorId: string,
): BuiltinReferenceCatalogEntry {
  if (!directorId) fail(`card has no stable director id: ${item.sourcePath}`);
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

function sourceDigest(entries: readonly BuiltinReferenceCatalogEntry[]): string {
  const payload = entries
    .map((entry) => `${entry.id}\0${entry.sourceHash}`)
    .sort()
    .join("\n");
  return `sha256:${createHash("sha256").update(payload, "utf8").digest("hex")}`;
}

async function buildEntries(
  preview: ReturnType<typeof previewReferenceLibrary>,
  map: Map<string, string>,
  writeThumbs: boolean,
): Promise<{ entries: BuiltinReferenceCatalogEntry[]; targets: Map<string, string> }> {
  const thumbnailDirectory = writeThumbs ? requireOutputDirectories() : THUMBNAIL_DIR;
  const used = new Set(map.values());
  const entries: BuiltinReferenceCatalogEntry[] = [];
  const targets = new Map<string, string>();
  for (const item of preview.items) {
    const key = identityKey(item);
    let directorId = map.get(key);
    if (!directorId) {
      directorId = allocateDirectorId(used);
      map.set(key, directorId);
      used.add(directorId);
    }
    const fileName = thumbFileName(directorId);
    const targetPath = path.join(thumbnailDirectory, fileName);
    if (writeThumbs) {
      const sourcePath = item.thumbnailPath;
      if (!sourcePath || !isReferenceThumbnailSource(sourcePath) || !fs.existsSync(sourcePath)) {
        fail(`card has no usable thumbnail image: ${item.sourcePath}`);
      }
      await writeThumbnail(sourcePath, assertInsideBuiltinRoot(targetPath));
      targets.set(fileName, targetPath);
    } else if (!fs.existsSync(targetPath)) {
      fail(`committed thumbnail is missing for ${directorId}: ${fileName}`);
    }
    entries.push(buildEntry(item, fileName, directorId));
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
  return { entries, targets };
}

async function buildCatalog(): Promise<BuildSummary> {
  const preview = previewReferenceLibrary(requireSourceRoot());
  const map = readDirectorIdMap();
  const { entries, targets } = await buildEntries(preview, map, true);
  writeDirectorIdMap(map);

  const thumbnails = readThumbnailDigests(THUMBNAIL_DIR, [...targets.keys()]);
  const catalog: BuiltinReferenceCatalog = {
    version: catalogVersion(entries, thumbnails),
    sourceDigest: sourceDigest(entries),
    entries,
  };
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

async function checkCatalog(): Promise<void> {
  const preview = previewReferenceLibrary(requireSourceRoot());
  const map = readDirectorIdMap();
  const { entries } = await buildEntries(preview, map, false);
  const committed = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8")) as BuiltinReferenceCatalog;
  const drift: string[] = [];
  if (committed.sourceDigest !== sourceDigest(entries)) {
    drift.push("sourceDigest differs from the editable source cards");
  }
  if (JSON.stringify(committed.entries) !== JSON.stringify(entries)) {
    drift.push("catalog entries differ from a fresh scan");
  }
  const committedMap = new Map(committed.entries.map((entry) => [entry.directorId, entry.id]));
  for (const [key, id] of map) {
    if (![...committedMap.keys()].includes(id)) {
      drift.push(`director id map contains an id missing from the catalog: ${key}`);
    }
  }
  if (drift.length > 0) {
    fail(`catalog is stale:\n- ${drift.join("\n- ")}`);
  }
  console.log(`[builtin-references] catalog matches source (${entries.length} cards)`);
}

void (async (): Promise<void> => {
  try {
    if (process.argv.includes("--check")) {
      await checkCatalog();
    } else {
      const summary = await buildCatalog();
      console.log("BUILTIN_REFERENCES", JSON.stringify(summary));
    }
  } catch (error) {
    console.error("Builtin reference generation failed", error);
    process.exitCode = 1;
  }
})();
