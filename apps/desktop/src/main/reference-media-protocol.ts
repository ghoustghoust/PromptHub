import { session } from "electron";
import path from "node:path";
import { PromptReferenceDB } from "@prompthub/db";
import { getDatabase } from "./database";
import { resolveReferenceImagePath } from "./local-media-protocol";

/**
 * Serves only thumbnails recorded by the imported reference library. Source
 * images stay in their read-only folders; arbitrary filesystem paths are never
 * exposed to the renderer.
 */
export function registerReferenceImageProtocol(): void {
  session.defaultSession.protocol.registerFileProtocol(
    "local-reference-image",
    (request, callback) => {
      let allowed = new Set<string>();
      try {
        allowed = new Set(
          new PromptReferenceDB(getDatabase()).list().flatMap((item) =>
            item.thumbnailPath
              ? [path.resolve(item.thumbnailPath).toLowerCase()]
              : [],
          ),
        );
      } catch {
        // The database is not ready yet; the request resolves to the placeholder.
      }
      const imagePath = resolveReferenceImagePath(request.url, allowed);
      if (imagePath) {
        callback({ path: imagePath });
        return;
      }
      console.warn("Blocked local reference image path:", request.url);
      callback({ path: "" });
    },
  );
}