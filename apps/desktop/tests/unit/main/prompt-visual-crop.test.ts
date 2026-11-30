import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  clampPromptCrop,
  isPathInside,
} from "../../../src/main/services/prompt-visual-crop";

describe("prompt visual crop", () => {
  it("keeps a normal crop unchanged", () => {
    expect(clampPromptCrop({ x: 10, y: 20, width: 100, height: 80 }, 500, 400)).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 80,
    });
  });

  it("clamps negative and overflowing crops to the board", () => {
    expect(clampPromptCrop({ x: -5, y: -8, width: 60, height: 60 }, 50, 50)).toEqual({
      x: 0,
      y: 0,
      width: 50,
      height: 50,
    });
    expect(clampPromptCrop({ x: 40, y: 40, width: 30, height: 30 }, 50, 50)).toEqual({
      x: 40,
      y: 40,
      width: 10,
      height: 10,
    });
  });

  it("rejects crops with no remaining pixels", () => {
    expect(clampPromptCrop({ x: 60, y: 0, width: 10, height: 10 }, 50, 50)).toBeNull();
    expect(clampPromptCrop({ x: 0, y: 0, width: 0, height: 10 }, 50, 50)).toBeNull();
    expect(clampPromptCrop({ x: Number.NaN, y: 0, width: 10, height: 10 }, 50, 50)).toBeNull();
    expect(clampPromptCrop({ x: 0, y: 0, width: 10, height: 10 }, 0, 50)).toBeNull();
  });
});

describe("prompt visual path safety", () => {
  const root = path.join("C:", "library", "female-appearance-atlas", "images");

  it("accepts a direct child file", () => {
    expect(isPathInside(root, path.join(root, "faces.png"))).toBe(true);
  });

  it("rejects siblings, parent traversal and the root itself", () => {
    expect(isPathInside(root, path.join(root, "..", "faces.png"))).toBe(false);
    expect(isPathInside(root, path.join("C:", "library", "other", "faces.png"))).toBe(false);
    expect(isPathInside(root, root)).toBe(false);
  });
});