import fs from "node:fs";
import path from "node:path";
import { nativeImage } from "electron";
import { getImagesDir } from "@prompthub/core/runtime-paths";
import type { PromptReferenceItemPreview } from "@prompthub/shared/types";
import {
  isReferenceThumbnailSource,
  referenceThumbnailPath,
} from "./reference-thumbnail-path";

const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_QUALITY = 72;

export function getReferenceThumbnailDir(): string {
  return path.join(getImagesDir(), "references");
}

/**
 * Compresses the scanned thumbnail into the managed images folder and returns
 * its path relative to that folder, so moving user data keeps the library
 * displayable. Source images stay in their read-only library; returning
 * nothing falls back to the source image so a card is never lost because a
 * thumbnail cannot be encoded.
 */
export function materializeReferenceThumbnail(
  item: PromptReferenceItemPreview,
): string | undefined {
  const sourcePath = item.thumbnailPath;
  if (!sourcePath || !isReferenceThumbnailSource(sourcePath)) {
    return undefined;
  }
  try {
    const imagesDir = getImagesDir();
    const dir = getReferenceThumbnailDir();
    const target = referenceThumbnailPath(dir, sourcePath);
    if (!fs.existsSync(target)) {
      const image = nativeImage.createFromPath(sourcePath);
      if (image.isEmpty()) return undefined;
      const { width } = image.getSize();
      const resized =
        width > THUMBNAIL_WIDTH ? image.resize({ width: THUMBNAIL_WIDTH, quality: "good" }) : image;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(target, resized.toJPEG(THUMBNAIL_QUALITY));
    }
    return path.relative(imagesDir, target);
  } catch (error) {
    console.warn("Could not create a reference thumbnail", sourcePath, error);
    return undefined;
  }
}