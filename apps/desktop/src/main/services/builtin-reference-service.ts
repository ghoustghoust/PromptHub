import fs from "node:fs";
import path from "node:path";
import { BuiltinContentDB, PromptReferenceDB } from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import type {
  BuiltinInstallRecord,
  PromptReferenceItem,
  PromptReferenceStyleProfile,
} from "@prompthub/shared/types";
import type {
  BuiltinReferenceCatalog,
  BuiltinReferenceCatalogEntry,
} from "@prompthub/shared/types/builtin-reference";

/**
 * Seeds the reference library bundled with the installer. The catalog and its
 * thumbnails ship inside the app, so first run must not depend on the editable
 * source tree. Records use stable `builtin-ref-<directorId>` ids and a pseudo
 * source path, which keeps saved selections resolvable across catalog versions.
 */

export const BUILTIN_REFERENCE_INSTALL_KEY = "references:director-style";
export const BUILTIN_REFERENCE_SOURCE_PREFIX = "builtin:director-style/";

const CATALOG_RELATIVE_PATH = path.join("references", "catalog.json");
const REFERENCE_IMAGE_DIR = "references";
/** Matches the generator's file-name rule, so ids stay usable in paths. */
const DIRECTOR_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const CONTENT_VERSION = /^sha256:[0-9a-f]{64}$/;
const SOURCE_HASH = /^[0-9a-f]{64}$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export interface SeedBuiltinReferencesOptions {
  /** Directory that contains references/catalog.json and references/thumbs. */
  resourcesPath: string;
  /** User data images directory; thumbnails land in references/ below it. */
  imagesDir: string;
  installedAt?: number;
  log?: (message: string) => void;
}

export interface SeedBuiltinReferencesResult {
  inserted: number;
  removed: number;
  skipped: boolean;
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readText(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Built-in reference catalog ${field} must be a non-empty string`);
  }
  return value.trim();
}

function readNullableText(value: unknown, field: string): string | null {
  if (value === null) return null;
  return readText(value, field);
}

function readTextList(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`Built-in reference catalog ${field} must be an array`);
  }
  const values = value.filter((entry): entry is string => typeof entry === "string");
  if (values.length !== value.length) {
    throw new Error(`Built-in reference catalog ${field} must only contain strings`);
  }
  return values;
}

function parseStyle(value: unknown, field: string): PromptReferenceStyleProfile {
  if (!isRecord(value)) {
    throw new Error(`Built-in reference catalog ${field} must be an object`);
  }
  const lighting = value.lighting === undefined ? undefined : readText(value.lighting, `${field}.lighting`);
  const framing = value.framing === undefined ? undefined : readText(value.framing, `${field}.framing`);
  const grading = value.grading === undefined ? undefined : readText(value.grading, `${field}.grading`);
  return {
    ...(lighting ? { lighting } : {}),
    ...(framing ? { framing } : {}),
    ...(grading ? { grading } : {}),
    avoid: readTextList(value.avoid, `${field}.avoid`),
  };
}

function parsePalette(value: unknown, field: string): string[] {
  const palette = readTextList(value, field);
  if (palette.length === 0) {
    throw new Error(`Built-in reference catalog ${field} must not be empty`);
  }
  for (const hex of palette) {
    if (!HEX_COLOR.test(hex)) {
      throw new Error(`Built-in reference catalog ${field} has an invalid color: ${hex}`);
    }
  }
  return palette;
}

function parseEntry(value: unknown, index: number): BuiltinReferenceCatalogEntry {
  if (!isRecord(value)) {
    throw new Error(`Built-in reference catalog entries[${index}] must be an object`);
  }
  const directorId = readText(value.directorId, `entries[${index}].directorId`);
  if (!DIRECTOR_ID.test(directorId)) {
    throw new Error(`Built-in reference catalog director id is not path-safe: ${directorId}`);
  }
  const id = readText(value.id, `${directorId}.id`);
  if (id !== `builtin-ref-${directorId}`) {
    throw new Error(`Built-in reference catalog entry ${id} must use id builtin-ref-${directorId}`);
  }
  const thumbnail = readText(value.thumbnail, `${directorId}.thumbnail`);
  if (thumbnail !== `references/thumbs/${directorId}.jpg`) {
    throw new Error(
      `Built-in reference catalog ${directorId}.thumbnail must be references/thumbs/${directorId}.jpg`,
    );
  }
  const sourceHash = readText(value.sourceHash, `${directorId}.sourceHash`);
  if (!SOURCE_HASH.test(sourceHash)) {
    throw new Error(`Built-in reference catalog ${directorId}.sourceHash must be a sha256 digest`);
  }
  return {
    id,
    directorId,
    nameZh: readText(value.nameZh, `${directorId}.nameZh`),
    nameEn: readNullableText(value.nameEn, `${directorId}.nameEn`),
    category: readText(value.category, `${directorId}.category`),
    nationality: readNullableText(value.nationality, `${directorId}.nationality`),
    era: readNullableText(value.era, `${directorId}.era`),
    summary: readText(value.summary, `${directorId}.summary`),
    palette: parsePalette(value.palette, `${directorId}.palette`),
    style: parseStyle(value.style, `${directorId}.style`),
    thumbnail,
    sourceHash,
  };
}

function parseCatalog(value: unknown): BuiltinReferenceCatalog {
  if (!isRecord(value)) {
    throw new Error("Built-in reference catalog must be an object");
  }
  const version = readText(value.version, "version");
  if (!CONTENT_VERSION.test(version)) {
    throw new Error(`Built-in reference catalog version must be a sha256 content hash: ${version}`);
  }
  if (!Array.isArray(value.entries) || value.entries.length === 0) {
    throw new Error("Built-in reference catalog entries must be a non-empty array");
  }
  const seen = new Set<string>();
  const entries = value.entries.map((entry, index) => {
    const parsed = parseEntry(entry, index);
    if (seen.has(parsed.id)) {
      throw new Error(`Built-in reference catalog has duplicate id ${parsed.id}`);
    }
    seen.add(parsed.id);
    return parsed;
  });
  return { version, entries };
}

function readCatalog(resourcesPath: string): BuiltinReferenceCatalog {
  const file = path.join(resourcesPath, CATALOG_RELATIVE_PATH);
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Built-in reference catalog is unreadable at ${file}: ${message}`);
  }
  return parseCatalog(JSON.parse(raw) as unknown);
}

/** Resolves a write or read target and rejects anything outside its root. */
function resolveInside(root: string, target: string, label: string): string {
  const resolved = path.resolve(target);
  const relative = path.relative(path.resolve(root), resolved);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Built-in reference ${label} escapes its root: ${target}`);
  }
  return resolved;
}

function copyThumbnail(sourcePath: string, targetPath: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const temporary = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.copyFileSync(sourcePath, temporary);
    fs.renameSync(temporary, targetPath);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

function builtinItemId(directorId: string): string {
  return `builtin-ref-${directorId}`;
}

function builtinSourcePath(directorId: string): string {
  return `${BUILTIN_REFERENCE_SOURCE_PREFIX}${directorId}`;
}

function toItem(
  entry: BuiltinReferenceCatalogEntry,
  version: string,
  createdAt: number,
  updatedAt: number,
): PromptReferenceItem {
  return {
    id: builtinItemId(entry.directorId),
    nameZh: entry.nameZh,
    ...(entry.nameEn ? { nameEn: entry.nameEn } : {}),
    category: entry.category,
    ...(entry.nationality ? { nationality: entry.nationality } : {}),
    ...(entry.era ? { era: entry.era } : {}),
    summary: entry.summary,
    palette: entry.palette,
    style: entry.style,
    thumbnailPath: `${REFERENCE_IMAGE_DIR}/${entry.directorId}.jpg`,
    sourcePath: builtinSourcePath(entry.directorId),
    sourceHash: version,
    createdAt,
    updatedAt,
  };
}

interface AppliedCatalog {
  inserted: number;
  removed: number;
  /** Rows that no longer exist in the catalog; their files may be cleaned up. */
  stale: PromptReferenceItem[];
}

/**
 * Copies every catalog thumbnail and rewrites the built-in rows in one
 * transaction. Rows outside the built-in source prefix are never touched.
 */
function applyCatalog(
  db: Database.Database,
  catalog: BuiltinReferenceCatalog,
  options: SeedBuiltinReferencesOptions,
  installedAt: number,
): AppliedCatalog {
  const references = new PromptReferenceDB(db);
  const existing = references.list();
  const existingById = new Map(existing.map((row) => [row.id, row]));

  const items = catalog.entries.map((entry) => {
    const source = resolveInside(
      options.resourcesPath,
      path.join(options.resourcesPath, entry.thumbnail),
      `thumbnail for ${entry.directorId}`,
    );
    if (!fs.existsSync(source)) {
      throw new Error(`Built-in reference thumbnail is missing: ${source}`);
    }
    const target = resolveInside(
      options.imagesDir,
      path.join(options.imagesDir, REFERENCE_IMAGE_DIR, `${entry.directorId}.jpg`),
      `thumbnail target for ${entry.directorId}`,
    );
    copyThumbnail(source, target);
    const previous = existingById.get(builtinItemId(entry.directorId));
    return toItem(entry, catalog.version, previous?.createdAt ?? installedAt, installedAt);
  });

  const catalogIds = new Set(items.map((item) => item.id));
  const stale = existing.filter(
    (row) => row.sourcePath.startsWith(BUILTIN_REFERENCE_SOURCE_PREFIX) && !catalogIds.has(row.id),
  );
  // A user-created row may already own a built-in id; it cannot share the
  // primary key with the seeded row, so the current owner is replaced.
  const displaced: PromptReferenceItem[] = [];
  for (const item of items) {
    const previous = existingById.get(item.id);
    if (previous && previous.sourcePath !== item.sourcePath) displaced.push(previous);
  }

  db.transaction(() => {
    for (const row of displaced) references.remove(row.id);
    for (const row of stale) references.remove(row.id);
    references.saveItems(items);
  })();

  return { inserted: items.length, removed: stale.length, stale };
}

function removeStaleThumbnails(
  imagesDir: string,
  stale: PromptReferenceItem[],
  log: (message: string) => void,
): void {
  for (const row of stale) {
    const directorId = row.sourcePath.slice(BUILTIN_REFERENCE_SOURCE_PREFIX.length);
    if (!DIRECTOR_ID.test(directorId)) continue;
    const target = path.resolve(imagesDir, REFERENCE_IMAGE_DIR, `${directorId}.jpg`);
    try {
      fs.rmSync(target, { force: true });
    } catch (error) {
      log(`[builtin-reference] could not remove ${target}: ${String(error)}`);
    }
  }
}

/**
 * Idempotent first-run seed. A catalog whose version matches the install
 * record is skipped entirely; every failure is reported in `errors` and never
 * thrown, so startup can log it and continue.
 */
export function seedBuiltinReferences(
  db: Database.Database,
  options: SeedBuiltinReferencesOptions,
): SeedBuiltinReferencesResult {
  const log = options.log ?? (() => undefined);
  const installedAt = options.installedAt ?? Date.now();
  const result: SeedBuiltinReferencesResult = {
    inserted: 0,
    removed: 0,
    skipped: false,
    errors: [],
  };
  let catalog: BuiltinReferenceCatalog;
  try {
    catalog = readCatalog(options.resourcesPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result.skipped = true;
    result.errors.push(message);
    log(`[builtin-reference] skipped: ${message}`);
    return result;
  }
  try {
    const installs = new BuiltinContentDB(db);
    if (installs.get(BUILTIN_REFERENCE_INSTALL_KEY)?.version === catalog.version) {
      result.skipped = true;
      log(`[builtin-reference] catalog ${catalog.version} is already installed`);
      return result;
    }
    const applied = applyCatalog(db, catalog, options, installedAt);
    const record: BuiltinInstallRecord = {
      key: BUILTIN_REFERENCE_INSTALL_KEY,
      kind: "reference",
      version: catalog.version,
      sourceHash: catalog.version,
      targetPath: path.resolve(options.imagesDir, REFERENCE_IMAGE_DIR),
      targetHash: catalog.version,
      packId: null,
      installedAt,
    };
    // Only a complete write earns the install record, so a failed run retries.
    installs.upsert(record);
    removeStaleThumbnails(options.imagesDir, applied.stale, log);
    result.inserted = applied.inserted;
    result.removed = applied.removed;
    log(
      `[builtin-reference] catalog ${catalog.version}: ${applied.inserted} cards, ${applied.removed} removed`,
    );
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result.errors.push(message);
    log(`[builtin-reference] seed failed: ${message}`);
    return result;
  }
}