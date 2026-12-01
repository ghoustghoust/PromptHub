import { session } from "electron";
import { PromptReferenceDB } from "@prompthub/db";
import { getImagesDir } from "@prompthub/core/runtime-paths";
import { getDatabase } from "./database";
import {
  resolveReferenceImagePath,
  resolveReferenceThumbnailAbsolute,
} from "./local-media-protocol";

/**
 * Serves only thumbnails recorded by the imported reference library. Source
 * images stay in their read-only folders; arbitrary filesystem paths are never
 * exposed to the renderer. Stored relative paths follow the managed images
 * directory, so moving the user data folder keeps the library displayable.
 */
export function registerReferenceImageProtocol(): void {
  session.defaultSession.protocol.registerFileProtocol(
    "local-reference-image",
    (request, callback) => {
      const imagesDir = getImagesDir();
      let allowed = new Set<string>();
      try {
        allowed = new Set(
          new PromptReferenceDB(getDatabase()).list().flatMap((item) =>
            item.thumbnailPath
              ? [resolveReferenceThumbnailAbsolute(item.thumbnailPath, imagesDir).toLowerCase()]
              : [],
          ),
        );
      } catch {
        // The database is not ready yet; the request resolves to the placeholder.
      }
      const imagePath = resolveReferenceImagePath(request.url, allowed, imagesDir);
      if (imagePath) {
        callback({ path: imagePath });
        return;
      }
      console.warn("Blocked local reference image path:", request.url);
      callback({ path: "" });
    },
  );
}