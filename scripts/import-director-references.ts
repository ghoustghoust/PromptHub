import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {
  DatabaseAdapter,
  PromptReferenceDB,
  SCHEMA_TABLES,
  migratePromptReference,
} from "@prompthub/db";
import { getImagesDir } from "@prompthub/core/runtime-paths";
import {
  commitReferenceImport,
  previewReferenceLibrary,
} from "../apps/desktop/src/main/services/prompt-reference-service";
import {
  isReferenceThumbnailSource,
  referenceThumbnailPath,
} from "../apps/desktop/src/main/services/reference-thumbnail-path";

const ROOT = path.resolve(__dirname, "..");

async function main(): Promise<void> {
  const rootArg = process.argv[2] ?? path.join(ROOT, "prompt", "references", "director-style");
  const dbPath =
    process.argv[3] ??
    (process.env.APPDATA
      ? path.join(process.env.APPDATA, "PromptHub", "data", "prompthub.db")
      : "");

  if (!dbPath) {
    console.error("Usage: tsx scripts/import-director-references.ts [root] [db-path]");
    process.exit(1);
  }
  const root = path.resolve(rootArg);
  if (!fs.existsSync(root)) {
    console.error(`Reference root is missing: ${root}`);
    process.exit(1);
  }
  const imagesDir = getImagesDir();
  const thumbnailDir = path.join(imagesDir, "references");
  fs.mkdirSync(thumbnailDir, { recursive: true });

  const preview = previewReferenceLibrary(root);
  const managed = new Map<string, string>();
  let generated = 0;
  let reused = 0;
  let failed = 0;

  for (const item of preview.items) {
    const sourcePath = item.thumbnailPath;
    if (!sourcePath || !isReferenceThumbnailSource(sourcePath)) {
      failed += 1;
      continue;
    }
    const target = referenceThumbnailPath(thumbnailDir, sourcePath);
    if (fs.existsSync(target)) {
      managed.set(sourcePath, target);
      reused += 1;
      continue;
    }
    try {
      await sharp(sourcePath)
        .rotate()
        .resize({ width: 320, withoutEnlargement: true })
        .jpeg({ quality: 72 })
        .toFile(target);
      managed.set(sourcePath, target);
      generated += 1;
    } catch (error) {
      failed += 1;
      console.warn("Thumbnail failed", sourcePath, error);
    }
  }

  const db = new DatabaseAdapter(path.resolve(dbPath));
  try {
    db.exec(SCHEMA_TABLES);
    migratePromptReference(db);
    const references = new PromptReferenceDB(db);
    const before = new Set(references.list().map((item) => item.id));
    const result = commitReferenceImport(references, preview, {
      materializeThumbnail: (item) => {
        const target = item.thumbnailPath ? managed.get(item.thumbnailPath) : undefined;
        return target ? path.relative(imagesDir, target) : undefined;
      },
    });
    const rows = references.list();
    const preserved = rows.filter((item) => before.has(item.id)).length;
    const missingThumbnails = rows.filter((item) => {
      if (!item.thumbnailPath) return true;
      const absolute = path.isAbsolute(item.thumbnailPath)
        ? item.thumbnailPath
        : path.join(imagesDir, item.thumbnailPath);
      return !fs.existsSync(absolute);
    }).length;
    console.log(
      "REFERENCE_IMPORT",
      JSON.stringify({
        items: preview.items.length,
        skipped: preview.skipped.length,
        conflicts: preview.conflicts.length,
        thumbnailsGenerated: generated,
        thumbnailsReused: reused,
        thumbnailFailures: failed,
        rowsBefore: before.size,
        rowsAfter: rows.length,
        preservedIds: preserved,
        newIds: rows.length - preserved,
        missingThumbnails,
        committed: result.itemIds.length,
      }),
    );
  } finally {
    db.close();
  }
}

void main().catch((error: unknown) => {
  console.error("Reference import failed", error);
  process.exit(1);
});