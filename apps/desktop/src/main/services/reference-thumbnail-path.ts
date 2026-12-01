import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

export function isReferenceThumbnailSource(filePath: string): boolean {
  return IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

/** Keyed by source path, size and mtime so an unchanged card reuses its JPEG. */
export function referenceThumbnailKey(sourcePath: string): string {
  const stat = fs.statSync(sourcePath);
  return createHash("sha256")
    .update(`${path.resolve(sourcePath)}\n${stat.size}\n${stat.mtimeMs}`)
    .digest("hex")
    .slice(0, 32);
}

export function referenceThumbnailPath(directory: string, sourcePath: string): string {
  return path.join(directory, `${referenceThumbnailKey(sourcePath)}.jpg`);
}