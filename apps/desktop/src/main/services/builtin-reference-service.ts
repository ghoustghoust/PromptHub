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
  /** Built-in rows created by this run. */
  inserted: number;
  /** Built-in rows refreshed in place by this run. */
  updated: number;
  /** Built-in rows removed because the catalog dropped them. */
  removed: number;
  /** Catalog entries left untouched because another source owns their id. */
  skippedEntries: number;
  /** True when the run wrote no reference rows at all. */
  skipped: boolean;
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Startup logs may only carry aggregate counts and error classes. Filesystem
 * errors embed absolute paths, so only the errno code (or error name) is kept.
 */
function classifyError(error: unknown): string {
  if (isRecord(error)) {
    const code = error.code;
    if (typeof code === "string" && /^[A-Z][A-Z0-9_]*$/.test(code)) return code;
    if (error instanceof Error && error.name && error.name !== "Error") {
      return error.name;
    }
  }
  return "unknown error";
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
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
  // Diagnostics identify entries by position: director ids are card names and
  // must not reach startup logs.
  const label = `entries[${index}]`;
  const directorId = readText(value.directorId, `${label}.directorId`);
  if (!DIRECTOR_ID.test(directorId)) {
    throw new Error(`Built-in reference catalog ${label}.directorId is not path-safe`);
  }
  const id = readText(value.id, `${label}.id`);
  if (id !== `builtin-ref-${directorId}`) {
    throw new Error(
      `Built-in reference catalog ${label}.id must use id builtin-ref-<directorId>`,
    );
  }
  const thumbnail = readText(value.thumbnail, `${label}.thumbnail`);
  if (thumbnail !== `references/thumbs/${directorId}.jpg`) {
    throw new Error(
      `Built-in reference catalog ${label}.thumbnail must use references/thumbs/<directorId>.jpg`,
    );
  }
  const sourceHash = readText(value.sourceHash, `${label}.sourceHash`);
  if (!SOURCE_HASH.test(sourceHash)) {
    throw new Error(`Built-in reference catalog ${label}.sourceHash must be a sha256 digest`);
  }
  return {
    id,
    directorId,
    nameZh: readText(value.nameZh, `${label}.nameZh`),
    nameEn: readNullableText(value.nameEn, `${label}.nameEn`),
    category: readText(value.category, `${label}.category`),
    nationality: readNullableText(value.nationality, `${label}.nationality`),
    era: readNullableText(value.era, `${label}.era`),
    summary: readText(value.summary, `${label}.summary`),
    palette: parsePalette(value.palette, `${label}.palette`),
    style: parseStyle(value.style, `${label}.style`),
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
  const sourceDigest = readText(value.sourceDigest, "sourceDigest");
  if (!CONTENT_VERSION.test(sourceDigest)) {
    throw new Error(
      `Built-in reference catalog sourceDigest must be a sha256 content hash: ${sourceDigest}`,
    );
  }
  if (!Array.isArray(value.entries) || value.entries.length === 0) {
    throw new Error("Built-in reference catalog entries must be a non-empty array");
  }
  const seen = new Set<string>();
  const entries = value.entries.map((entry, index) => {
    const parsed = parseEntry(entry, index);
    if (seen.has(parsed.id)) {
      throw new Error(`Built-in reference catalog has a duplicate id at entries[${index}]`);
    }
    seen.add(parsed.id);
    return parsed;
  });
  return { version, sourceDigest, entries };
}

function readCatalog(resourcesPath: string): BuiltinReferenceCatalog {
  const file = path.join(resourcesPath, CATALOG_RELATIVE_PATH);
  // Logs stay path-free: the catalog location is implied by the bundle, and
  // parser messages can quote card content.
  const label = "references/catalog.json";
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new Error(`Built-in reference catalog ${label} is unreadable: ${classifyError(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new Error(`Built-in reference catalog ${label} is not valid JSON`);
  }
  return parseCatalog(parsed);
}

/** Resolves a write or read target and rejects anything outside its root. */
function resolveInside(root: string, target: string, label: string): string {
  const resolved = path.resolve(target);
  const relative = path.relative(path.resolve(root), resolved);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    // The target may be a user-data path, so the label alone names the failure.
    throw new Error(`Built-in reference ${label} escapes its root`);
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

/** Copies one catalog thumbnail into the images directory, keeping its name. */
function copyCatalogThumbnail(
  entry: BuiltinReferenceCatalogEntry,
  index: number,
  options: SeedBuiltinReferencesOptions,
): void {
  const label = `catalog thumbnail #${index}`;
  const source = resolveInside(
    options.resourcesPath,
    path.join(options.resourcesPath, entry.thumbnail),
    label,
  );
  if (!fs.existsSync(source)) {
    throw new Error(`Built-in reference ${label} is missing`);
  }
  const target = resolveInside(
    options.imagesDir,
    path.join(options.imagesDir, REFERENCE_IMAGE_DIR, `${entry.directorId}.jpg`),
    `${label} target`,
  );
  try {
    copyThumbnail(source, target);
  } catch (error) {
    throw new Error(`Built-in reference ${label} could not be copied: ${classifyError(error)}`);
  }
}

interface AppliedCatalog {
  inserted: number;
  updated: number;
  removed: number;
  skippedEntries: number;
  /** Rows that no longer exist in the catalog; their files may be cleaned up. */
  stale: PromptReferenceItem[];
}

/**
 * Copies every catalog thumbnail and rewrites the built-in rows in one
 * transaction. Rows outside the built-in source prefix are never touched, and a
 * catalog entry whose id is already owned by another source is skipped.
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

  let inserted = 0;
  let updated = 0;
  let skippedEntries = 0;
  const items = catalog.entries.flatMap((entry, index) => {
    const id = builtinItemId(entry.directorId);
    const sourcePath = builtinSourcePath(entry.directorId);
    const previous = existingById.get(id);
    // A user-owned row may already use a built-in id. Replacing it would
    // destroy user data, so leave both the row and the entry alone.
    if (previous && previous.sourcePath !== sourcePath) {
      skippedEntries += 1;
      return [];
    }
    copyCatalogThumbnail(entry, index, options);
    if (previous) updated += 1;
    else inserted += 1;
    return [toItem(entry, catalog.version, previous?.createdAt ?? installedAt, installedAt)];
  });

  const entryIds = new Set(catalog.entries.map((entry) => builtinItemId(entry.directorId)));
  const stale = existing.filter(
    (row) => row.sourcePath.startsWith(BUILTIN_REFERENCE_SOURCE_PREFIX) && !entryIds.has(row.id),
  );

  db.transaction(() => {
    for (const row of stale) references.remove(row.id);
    references.saveItems(items);
  })();

  return { inserted, updated, removed: stale.length, skippedEntries, stale };
}

/** Case-normalized comparison key for a stored or resolved thumbnail path. */
function thumbnailKey(imagesDir: string, thumbnailPath: string): string {
  const resolved = path.resolve(imagesDir, thumbnailPath);
  return process.platform === "win32" || process.platform === "darwin"
    ? resolved.toLowerCase()
    : resolved;
}

/**
 * Removes thumbnails of rows that left the catalog. Files still referenced by
 * any remaining row survive, so a user-replaced or reused thumbnail is never
 * deleted by name alone. Logs stay aggregate: counts plus error classes only.
 */
function removeStaleThumbnails(
  imagesDir: string,
  stale: PromptReferenceItem[],
  remaining: PromptReferenceItem[],
  log: (message: string) => void,
): void {
  const referenced = new Set(
    remaining.flatMap((row) =>
      row.thumbnailPath ? [thumbnailKey(imagesDir, row.thumbnailPath)] : [],
    ),
  );
  let kept = 0;
  let removed = 0;
  const failures = new Map<string, number>();
  for (const row of stale) {
    const directorId = row.sourcePath.slice(BUILTIN_REFERENCE_SOURCE_PREFIX.length);
    if (!DIRECTOR_ID.test(directorId)) continue;
    const target = path.resolve(imagesDir, REFERENCE_IMAGE_DIR, `${directorId}.jpg`);
    if (referenced.has(thumbnailKey(imagesDir, target))) {
      kept += 1;
      continue;
    }
    try {
      fs.rmSync(target, { force: true });
      removed += 1;
    } catch (error) {
      const code = classifyError(error);
      failures.set(code, (failures.get(code) ?? 0) + 1);
    }
  }
  if (kept > 0) {
    log(`[builtin-reference] kept ${pluralize(kept, "still-referenced thumbnail")}`);
  }
  if (removed > 0) {
    log(`[builtin-reference] removed ${pluralize(removed, "stale thumbnail")}`);
  }
  const failed = [...failures.values()].reduce((total, count) => total + count, 0);
  if (failed > 0) {
    const reasons = [...failures]
      .map(([code, count]) => (count === 1 ? code : `${code} (${count})`))
      .join(", ");
    log(`[builtin-reference] failed to remove ${pluralize(failed, "stale thumbnail")}: ${reasons}`);
  }
}

function installRecord(
  catalog: BuiltinReferenceCatalog,
  options: SeedBuiltinReferencesOptions,
  installedAt: number,
): BuiltinInstallRecord {
  return {
    key: BUILTIN_REFERENCE_INSTALL_KEY,
    kind: "reference",
    version: catalog.version,
    sourceHash: catalog.version,
    targetPath: path.resolve(options.imagesDir, REFERENCE_IMAGE_DIR),
    targetHash: catalog.version,
    packId: null,
    installedAt,
  };
}

/**
 * True when the profile already has reference cards but none of them came from
 * the built-in seed. Those rows predate this feature (an imported catalog) and
 * must never be duplicated or rewritten by seeding.
 */
function userOwnsLibrary(rows: PromptReferenceItem[]): boolean {
  return (
    rows.length > 0 &&
    !rows.some((row) => row.sourcePath.startsWith(BUILTIN_REFERENCE_SOURCE_PREFIX))
  );
}

function runSeed(
  db: Database.Database,
  catalog: BuiltinReferenceCatalog,
  options: SeedBuiltinReferencesOptions,
  installedAt: number,
  log: (message: string) => void,
): SeedBuiltinReferencesResult {
  const empty: SeedBuiltinReferencesResult = {
    inserted: 0,
    updated: 0,
    removed: 0,
    skippedEntries: 0,
    skipped: false,
    errors: [],
  };
  const installs = new BuiltinContentDB(db);
  const references = new PromptReferenceDB(db);
  const existing = references.list();
  if (userOwnsLibrary(existing)) {
    // Record the version and touch no row: seeding here would duplicate the
    // user's own catalog, and later version changes change nothing.
    installs.upsert(installRecord(catalog, options, installedAt));
    log(
      `[builtin-reference] skipped: ${existing.length} existing cards, 0 built-in rows; ` +
        `catalog ${catalog.version} (${catalog.entries.length} cards) recorded`,
    );
    return { ...empty, skipped: true };
  }
  if (installs.get(BUILTIN_REFERENCE_INSTALL_KEY)?.version === catalog.version) {
    log(`[builtin-reference] catalog ${catalog.version} is already installed`);
    return { ...empty, skipped: true };
  }
  const applied = applyCatalog(db, catalog, options, installedAt);
  // Only a complete write earns the install record, so a failed run retries.
  installs.upsert(installRecord(catalog, options, installedAt));
  removeStaleThumbnails(options.imagesDir, applied.stale, references.list(), log);
  log(
    `[builtin-reference] catalog ${catalog.version}: ${applied.inserted} added, ` +
      `${applied.updated} updated, ${applied.removed} removed, ${applied.skippedEntries} skipped`,
  );
  return {
    inserted: applied.inserted,
    updated: applied.updated,
    removed: applied.removed,
    skippedEntries: applied.skippedEntries,
    skipped: false,
    errors: [],
  };
}

/**
 * Idempotent first-run seed. A matching install version or a user-owned library
 * is skipped; every failure is reported in `errors` and never thrown, so
 * startup can log it and continue.
 */
export function seedBuiltinReferences(
  db: Database.Database,
  options: SeedBuiltinReferencesOptions,
): SeedBuiltinReferencesResult {
  const log = options.log ?? (() => undefined);
  const installedAt = options.installedAt ?? Date.now();
  let catalog: BuiltinReferenceCatalog;
  try {
    catalog = readCatalog(options.resourcesPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`[builtin-reference] skipped: ${message}`);
    return {
      inserted: 0,
      updated: 0,
      removed: 0,
      skippedEntries: 0,
      skipped: true,
      errors: [message],
    };
  }
  try {
    return runSeed(db, catalog, options, installedAt, log);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`[builtin-reference] seed failed: ${message}`);
    return {
      inserted: 0,
      updated: 0,
      removed: 0,
      skippedEntries: 0,
      skipped: false,
      errors: [message],
    };
  }
}
