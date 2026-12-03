import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  BuiltinContentDB,
  PromptKnowledgeDB,
} from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import type {
  BuiltinContentEntry,
  BuiltinInstallRecord,
} from "@prompthub/shared/types";
import { parseBuiltinContentManifest } from "@prompthub/shared/utils/builtin-content";
import {
  commitKnowledgeImport,
  previewKnowledgePack,
} from "./prompt-knowledge-service";

const EXCLUDED_NAMES = new Set([
  ".git",
  ".gitignore",
  ".gitattributes",
  ".DS_Store",
  "node_modules",
  ".lexicon",
  "__pycache__",
]);

/** Must match the build script so source and runtime hashes stay comparable. */
function isExcluded(relativePath: string): boolean {
  return relativePath.split(/[\\/]/).some((part) => EXCLUDED_NAMES.has(part));
}

/** Stable content hash for detecting user edits and built-in upgrades. */
export function hashDirectory(root: string): string {
  const files: string[] = [];
  const walk = (dir: string, relative: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const nextRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (isExcluded(nextRelative)) continue;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(absolute, nextRelative);
      } else if (entry.isFile()) {
        files.push(nextRelative);
      }
    }
  };
  walk(root, "");
  files.sort();
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(fs.readFileSync(path.join(root, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function copySkillPackage(source: string, target: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.cpSync(source, temporary, {
      recursive: true,
      filter: (from) => {
        const relative = path.relative(source, from);
        return relative === "" || !isExcluded(relative);
      },
    });
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(temporary, target);
  } catch (error) {
    fs.rmSync(temporary, { recursive: true, force: true });
    throw error;
  }
}

export interface SeedBuiltinContentOptions {
  /** Directory that contains manifest.json and the skills/ tree. */
  resourcesPath: string;
  /** User data skills directory; the built-in copy lives under builtin/<slug>. */
  skillsPath: string;
  log?: (message: string) => void;
}

export interface SeedBuiltinEntryResult {
  key: string;
  slug: string;
  version: string;
  packId: string | null;
  copied: boolean;
  skipped?: string;
}

export interface SeedBuiltinContentResult {
  entries: SeedBuiltinEntryResult[];
  errors: Array<{ key: string; message: string }>;
}

function pickPackId(
  entry: BuiltinContentEntry,
  knowledge: PromptKnowledgeDB,
  installs: BuiltinContentDB,
  targetPath: string,
): string {
  const installed = installs.get(entry.key);
  const packs = knowledge.listPacks();
  const installedPack = installed?.packId
    ? packs.find((pack) => pack.id === installed.packId)
    : undefined;
  if (installedPack) return installedPack.id;
  const legacy = packs.find(
    (pack) =>
      pack.sourcePath !== targetPath &&
      pack.name.trim().toLowerCase() === entry.packName.trim().toLowerCase(),
  );
  if (legacy) return legacy.id;
  return `builtin-${entry.key}`;
}

function removeConflictingPack(
  knowledge: PromptKnowledgeDB,
  packId: string,
  targetPath: string,
): void {
  const existing = knowledge.listPacks().find((pack) => pack.id === packId);
  if (existing && existing.sourcePath !== targetPath) {
    knowledge.deletePack(packId);
  }
}

function seedSkillEntry(
  entry: BuiltinContentEntry,
  options: SeedBuiltinContentOptions,
  knowledge: PromptKnowledgeDB,
  installs: BuiltinContentDB,
  log: (message: string) => void,
): SeedBuiltinEntryResult {
  const source = path.join(options.resourcesPath, entry.source);
  if (!fs.existsSync(path.join(source, "SKILL.md"))) {
    throw new Error(`Built-in skill source has no SKILL.md: ${source}`);
  }
  const target = path.join(options.skillsPath, "builtin", entry.slug);
  const installed = installs.get(entry.key);
  const targetExists = fs.existsSync(target) && fs.statSync(target).isDirectory();
  const targetHash = targetExists ? hashDirectory(target) : "";
  const sourceHash = hashDirectory(source);
  const targetMatchesSource = targetExists && targetHash === sourceHash;
  const userModified =
    targetExists && installed !== null && installed.targetHash !== targetHash;
  let copied = false;
  let skipped: string | undefined;

  if (targetExists && installed === null) {
    skipped = targetMatchesSource
      ? "adopted identical built-in copy"
      : "adopted existing user copy";
    log(`[builtin] ${entry.key}: ${skipped}`);
  } else if (!targetExists) {
    copySkillPackage(source, target);
    copied = true;
  } else if (!userModified && installed && installed.sourceHash !== entry.sourceHash) {
    copySkillPackage(source, target);
    copied = true;
  } else if (userModified) {
    skipped = "user-modified copy was kept";
    log(`[builtin] ${entry.key}: ${skipped}`);
  }

  const packId = pickPackId(entry, knowledge, installs, target);
  removeConflictingPack(knowledge, packId, target);
  const preview = previewKnowledgePack(target);
  if (preview.moduleCount === 0) {
    throw new Error(`Built-in skill ${entry.key} produced no knowledge modules`);
  }
  const committed = commitKnowledgeImport(knowledge, preview, {
    packId,
    packName: entry.packName,
  });
  const finalPackId = committed.packIds[0] ?? null;
  /**
   * An empty target hash marks a user-owned copy. Every later seed sees a
   * mismatch and keeps it; only app-written copies become eligible for updates.
   */
  const userOwned =
    targetExists &&
    ((installed === null && !targetMatchesSource) || userModified);
  const record: BuiltinInstallRecord = {
    key: entry.key,
    kind: entry.kind,
    version: entry.version,
    sourceHash: entry.sourceHash,
    targetPath: target,
    targetHash: userOwned ? "" : hashDirectory(target),
    packId: finalPackId,
    installedAt: Date.now(),
  };
  installs.upsert(record);
  return {
    key: entry.key,
    slug: entry.slug,
    version: entry.version,
    packId: finalPackId,
    copied,
    ...(skipped ? { skipped } : {}),
  };
}

/**
 * Installs declared built-in skills into user data and registers them as
 * session skills. A missing or invalid manifest is reported, never fatal.
 */
export function seedBuiltinContent(
  db: Database.Database,
  options: SeedBuiltinContentOptions,
): SeedBuiltinContentResult {
  const log = options.log ?? (() => undefined);
  const manifestPath = path.join(options.resourcesPath, "manifest.json");
  const manifest = parseBuiltinContentManifest(
    JSON.parse(fs.readFileSync(manifestPath, "utf8")) as unknown,
  );
  const knowledge = new PromptKnowledgeDB(db);
  const installs = new BuiltinContentDB(db);
  const result: SeedBuiltinContentResult = { entries: [], errors: [] };
  for (const entry of manifest.entries) {
    try {
      const seeded = seedSkillEntry(entry, options, knowledge, installs, log);
      result.entries.push(seeded);
      log(
        `[builtin] ${entry.key} ${entry.version}: pack ${seeded.packId}${seeded.copied ? " (copied)" : ""}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result.errors.push({ key: entry.key, message });
      console.error(`[builtin] ${entry.key} failed:`, error);
    }
  }
  return result;
}