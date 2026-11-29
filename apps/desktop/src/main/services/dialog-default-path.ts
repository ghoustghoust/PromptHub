import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

function existingDirectory(candidate: string | undefined): string | null {
  if (!candidate) return null;
  try {
    return fs.statSync(candidate).isDirectory() ? candidate : null;
  } catch {
    return null;
  }
}

/** First candidate that exists on disk; exported for a dependency-free test. */
export function pickExistingDirectory(
  candidates: Array<string | undefined>,
): string | undefined {
  return candidates.map(existingDirectory).find((value): value is string => Boolean(value));
}

/**
 * Windows refuses to open a file dialog whose starting folder is missing and
 * reports "location unavailable". An isolated test home has no Desktop or
 * Documents, so every picker starts from the first directory that exists.
 */
export function safeDialogDefaultPath(): string | undefined {
  return pickExistingDirectory([
    app.getPath("pictures"),
    app.getPath("documents"),
    app.getPath("downloads"),
    app.getPath("home"),
    path.dirname(app.getPath("exe")),
  ]);
}