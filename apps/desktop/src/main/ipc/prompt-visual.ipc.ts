import fs from "node:fs";
import path from "node:path";
import { app, ipcMain, nativeImage, type NativeImage } from "electron";
import { PromptVocabDB, SettingsDB } from "@prompthub/db";
import type Database from "@prompthub/db/adapter";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type { PromptAssetIPCReply } from "@prompthub/shared/types";
import { clampPromptCrop, isPathInside } from "../services/prompt-visual-crop";

const THUMBNAIL_WIDTH = 96;
const THUMBNAIL_CACHE_LIMIT = 600;
const BOARD_CACHE_LIMIT = 8;
const ROOT_SETTING = "promptAppearanceAtlasRoot";
const LIBRARY_FOLDER = path.join("prompt", "library", "female-appearance-atlas", "images");
const LEGACY_FOLDER = path.join(
  "prompt",
  "new",
  "female-appearance-atlas-images",
  "female-appearance-atlas",
  "images",
);

async function reply<T>(
  operation: () => T | Promise<T>,
): Promise<PromptAssetIPCReply<T>> {
  try {
    return { ok: true, data: await operation() };
  } catch (error) {
    console.error("Prompt visual IPC operation failed", error);
    return {
      ok: false,
      error: {
        code: "PROMPT_VISUAL_ERROR",
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export function registerPromptVisualIPC(db: Database.Database): void {
  const vocab = new PromptVocabDB(db);
  const settings = new SettingsDB(db);
  const thumbnails = new Map<string, string>();
  const boards = new Map<string, NativeImage | null>();
  let cachedRoot: string | null = null;

  const isImagesRoot = (folder: string): boolean => {
    try {
      return fs.statSync(folder).isDirectory();
    } catch {
      return false;
    }
  };

  /** A checkout can be launched from `out/main`, `apps/desktop` or the root. */
  const findInCheckout = (start: string): string | null => {
    let current = path.resolve(start);
    for (let depth = 0; depth < 6; depth += 1) {
      for (const folder of [LIBRARY_FOLDER, LEGACY_FOLDER]) {
        const candidate = path.join(current, folder);
        if (isImagesRoot(candidate)) return candidate;
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    return null;
  };

  const resolveRoot = (): string | null => {
    const saved = settings.get(ROOT_SETTING);
    const candidates = [
      ...(typeof saved === "string" && saved.trim() ? [saved.trim()] : []),
      path.join(app.getPath("userData"), LIBRARY_FOLDER),
      findInCheckout(app.getAppPath()),
      findInCheckout(process.cwd()),
    ].filter((folder): folder is string => Boolean(folder));
    return candidates.find((folder) => isImagesRoot(folder)) ?? null;
  };

  const remember = <T>(cache: Map<string, T>, key: string, value: T, limit: number): void => {
    if (cache.size >= limit) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, value);
  };

  const loadBoard = (root: string, imageFile: string): NativeImage | null => {
    const key = `${root}\0${imageFile}`;
    if (boards.has(key)) {
      const cached = boards.get(key) ?? null;
      boards.delete(key);
      boards.set(key, cached);
      return cached;
    }
    const filePath = path.join(root, imageFile);
    if (path.basename(imageFile) !== imageFile || !isPathInside(root, filePath)) {
      throw new Error("Visual image file escapes the library root");
    }
    try {
      if (!fs.statSync(filePath).isFile()) return null;
    } catch {
      return null;
    }
    const image = nativeImage.createFromPath(filePath);
    const value = image.isEmpty() ? null : image;
    remember(boards, key, value, BOARD_CACHE_LIMIT);
    return value;
  };

  const renderThumbnail = (termId: string): string | null => {
    const visual = vocab.getTermVisual(termId);
    if (!visual) return null;
    const root = resolveRoot();
    if (!root) return null;
    if (cachedRoot !== root) {
      cachedRoot = root;
      thumbnails.clear();
      boards.clear();
    }
    const cached = thumbnails.get(termId);
    if (cached) return cached;
    const board = loadBoard(root, visual.imageFile);
    if (!board) return null;
    const crop = clampPromptCrop(
      {
        x: visual.cropX,
        y: visual.cropY,
        width: visual.cropWidth,
        height: visual.cropHeight,
      },
      visual.boardWidth,
      visual.boardHeight,
    );
    if (!crop) return null;
    const thumbnail = board.crop(crop).resize({ width: THUMBNAIL_WIDTH, quality: "good" });
    if (thumbnail.isEmpty()) return null;
    const dataUrl = `data:image/jpeg;base64,${thumbnail.toJPEG(72).toString("base64")}`;
    remember(thumbnails, termId, dataUrl, THUMBNAIL_CACHE_LIMIT);
    return dataUrl;
  };

  ipcMain.handle(IPC_CHANNELS.PROMPT_VISUAL_THUMBNAIL, (_, input: unknown) =>
    reply<string | null>(() => {
      if (typeof input !== "string" || !input.trim()) {
        throw new Error("term id is required");
      }
      return renderThumbnail(input.trim());
    }),
  );
}