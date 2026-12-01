import path from "node:path";
import { app } from "electron";
import type Database from "@prompthub/db/adapter";
import { getSkillsDir } from "../runtime-paths";
import { logStartupEvent } from "../startup-log";
import { isE2EEnabled } from "../testing/e2e";
import { seedBuiltinContent } from "./builtin-content-service";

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