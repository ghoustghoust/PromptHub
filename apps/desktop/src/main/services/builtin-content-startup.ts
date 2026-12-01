import path from "node:path";
import { app } from "electron";
import type Database from "@prompthub/db/adapter";
import { getImagesDir, getSkillsDir } from "../runtime-paths";
import { logStartupEvent } from "../startup-log";
import { isE2EEnabled } from "../testing/e2e";
import { seedBuiltinContent } from "./builtin-content-service";
import { seedBuiltinReferences } from "./builtin-reference-service";

function builtinResourcesRoot(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "builtin")
    : path.resolve(__dirname, "../../resources/builtin");
}

/**
 * Seeds built-in skills after the canonical storage migration, so the write
 * targets the final user database. Failures are logged and never block startup.
 */
export function seedBuiltinForCurrentApp(database: Database.Database): void {
  if (isE2EEnabled() && process.env.PROMPTHUB_E2E_BUILTIN_SEED !== "1") return;
  try {
    const seeded = seedBuiltinContent(database, {
      resourcesPath: builtinResourcesRoot(),
      skillsPath: getSkillsDir(),
    });
    logStartupEvent({
      event: "startup:builtin_content",
      entries: seeded.entries.length,
      errors: seeded.errors.length,
    });
  } catch (error) {
    console.warn("[startup] built-in content seed failed, continuing:", error);
    logStartupEvent({
      event: "startup:builtin_content_failed",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Seeds the bundled reference catalog after the skill seed. The catalog is
 * independent of the editable source tree; failures are reported and never
 * block the window from opening.
 */
export function seedBuiltinReferencesForCurrentApp(
  database: Database.Database,
): void {
  if (isE2EEnabled() && process.env.PROMPTHUB_E2E_BUILTIN_SEED !== "1") return;
  try {
    const seeded = seedBuiltinReferences(database, {
      resourcesPath: builtinResourcesRoot(),
      imagesDir: getImagesDir(),
      log: (message: string) => console.info(message),
    });
    if (seeded.errors.length > 0) {
      console.warn(
        "[startup] built-in references partly skipped:",
        seeded.errors.join("; "),
      );
    }
    logStartupEvent({
      event: "startup:builtin_references",
      inserted: seeded.inserted,
      updated: seeded.updated,
      removed: seeded.removed,
      skippedEntries: seeded.skippedEntries,
      skipped: seeded.skipped,
      errors: seeded.errors.length,
    });
  } catch (error) {
    console.warn("[startup] built-in reference seed failed, continuing:", error);
    logStartupEvent({
      event: "startup:builtin_references_failed",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
