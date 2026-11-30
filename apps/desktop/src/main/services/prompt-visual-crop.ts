import path from "node:path";

export interface PromptCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Keeps a stored crop inside the decoded board. Values are already integers in
 * normal imports; clamping protects against stale or hand-edited rows.
 */
export function clampPromptCrop(
  crop: PromptCropRect,
  boardWidth: number,
  boardHeight: number,
): PromptCropRect | null {
  if (![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite)) return null;
  if (boardWidth <= 0 || boardHeight <= 0) return null;
  const left = Math.max(0, Math.floor(crop.x));
  const top = Math.max(0, Math.floor(crop.y));
  const right = Math.min(boardWidth, Math.ceil(crop.x + crop.width));
  const bottom = Math.min(boardHeight, Math.ceil(crop.y + crop.height));
  if (right - left < 1 || bottom - top < 1) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** True when `file` is a child of `root`, not the root itself or a sibling. */
export function isPathInside(root: string, file: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolvedFile = path.resolve(file);
  const relative = path.relative(resolvedRoot, resolvedFile);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}