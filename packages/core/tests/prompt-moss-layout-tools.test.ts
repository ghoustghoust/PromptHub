import { describe, expect, it } from "vitest";
import type {
  PromptMossLayoutBox,
  PromptMossLayoutDraft,
  PromptMossNormalizedBBox,
} from "@prompthub/shared/types";
import {
  alignMossLayoutBoxes,
  diagnoseMossLayout,
  previewMossLayout,
} from "../src/prompt-moss-layout-tools";

function box(
  id: string,
  bbox: PromptMossNormalizedBBox,
  extra: Partial<PromptMossLayoutBox> = {},
): PromptMossLayoutBox {
  return { id, label: "object", caption: `${id} scene`, bbox, ...extra };
}

function draft(
  boxes: PromptMossLayoutBox[],
  width = 1024,
  height = 1024,
): PromptMossLayoutDraft {
  return { version: 1, canvas: { width, height }, boxes };
}

describe("diagnoseMossLayout", () => {
  it("reports structural problems before semantic checks", () => {
    const result = diagnoseMossLayout({
      version: 1,
      canvas: { width: 1000, height: 1024 },
      boxes: [box("a", [0, 0, 100, 100])],
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toBe(1);
    expect(result.diagnostics[0]).toMatchObject({ severity: "error", code: "structure" });
    expect(result.diagnostics[0].message).toMatch(/multiples of 16/);
  });

  it("flags heavy overlaps and duplicate areas but ignores backgrounds", () => {
    const overlap = diagnoseMossLayout(
      draft([
        box("a", [100, 100, 500, 500]),
        box("b", [100, 100, 480, 480]),
        box("bg", [0, 0, 1000, 1000], { label: "text", text: "base" }),
      ]),
    );
    expect(overlap.diagnostics.some((entry) => entry.code === "overlap")).toBe(true);
    expect(overlap.diagnostics.find((entry) => entry.code === "overlap")?.boxId).toBe("b");

    const duplicate = diagnoseMossLayout(
      draft([box("a", [100, 100, 500, 500]), box("b", [100, 100, 500, 500])]),
    );
    expect(duplicate.diagnostics.some((entry) => entry.code === "duplicate")).toBe(true);
  });

  it("checks coverage in both directions", () => {
    const low = diagnoseMossLayout(draft([box("a", [100, 100, 300, 300])]));
    expect(low.diagnostics.find((entry) => entry.code === "coverage")?.details).toMatchObject({
      direction: "low",
    });

    const high = diagnoseMossLayout(
      draft([
        box("a", [0, 0, 500, 500]),
        box("b", [0, 500, 500, 1000]),
        box("c", [500, 0, 1000, 500]),
        box("d", [500, 500, 1000, 1000]),
      ]),
    );
    expect(high.diagnostics.find((entry) => entry.code === "coverage")?.details).toMatchObject({
      direction: "high",
    });
  });

  it("warns about captions, text fit, size and review flags", () => {
    const result = diagnoseMossLayout(
      draft([
        box("empty", [100, 100, 300, 300], { caption: "" }),
        box("tiny", [400, 400, 410, 410]),
        box("long", [100, 500, 120, 900], {
          label: "text",
          text: "x".repeat(400),
        }),
        box("review", [600, 600, 800, 800], { needsReview: true }),
      ]),
    );
    const codes = result.diagnostics.map((entry) => entry.code);
    expect(codes).toContain("caption");
    expect(codes).toContain("size");
    expect(codes).toContain("text");
    expect(codes).toContain("review");
  });

  it("warns about repeated descriptions and aspect mismatch", () => {
    const result = diagnoseMossLayout(
      draft([
        box("a", [100, 100, 300, 300], { caption: "same scene" }),
        box("b", [400, 400, 600, 600], { caption: "Same Scene" }),
      ]),
      { width: 1920, height: 1080 },
    );
    expect(result.diagnostics.some((entry) => entry.code === "duplicate")).toBe(true);
    expect(result.diagnostics.some((entry) => entry.code === "aspect")).toBe(true);
  });
});

describe("alignMossLayoutBoxes", () => {
  it("snaps edges to the grid and keeps captions", () => {
    const result = alignMossLayoutBoxes(draft([box("a", [3, 5, 203, 407])]), 8);
    expect(result.draft.boxes[0].bbox).toEqual([0, 0, 200, 408]);
    expect(result.draft.boxes[0].caption).toBe("a scene");
    expect(result.adjusted).toEqual([
      { boxId: "a", from: [3, 5, 203, 407], to: [0, 0, 200, 408] },
    ]);
  });

  it("keeps a minimal size for slivers and leaves backgrounds untouched", () => {
    const result = alignMossLayoutBoxes(
      draft([
        box("bg", [0, 0, 1000, 1000]),
        box("edge", [993, 994, 1000, 1000]),
      ]),
      8,
    );
    expect(result.draft.boxes[0].bbox).toEqual([0, 0, 1000, 1000]);
    expect(result.draft.boxes[1].bbox).toEqual([990, 990, 1000, 1000]);
    expect(result.adjusted).toHaveLength(1);
  });

  it("rejects invalid drafts and grid values", () => {
    expect(() => alignMossLayoutBoxes(draft([]), 8)).toThrow(/at least one box/);
    expect(() => alignMossLayoutBoxes(draft([box("a", [0, 0, 100, 100])]), 0)).toThrow(
      /grid/,
    );
  });
});

describe("previewMossLayout", () => {
  it("maps normalized boxes to pixels and escapes SVG text", () => {
    const preview = previewMossLayout(
      draft(
        [
          box("char", [0, 0, 500, 500], {
            character: true,
            caption: "<script>alert(1)</script>",
            text: "A&B",
          }),
        ],
        1024,
        512,
      ),
    );
    expect(preview.boxes[0]).toMatchObject({
      modelLabel: "character",
      rect: { left: 0, top: 0, width: 512, height: 256 },
    });
    expect(preview.svg).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(preview.svg).toContain("A&amp;B");
    expect(preview.svg).toContain('viewBox="0 0 1024 512"');
  });

  it("rejects invalid drafts", () => {
    expect(() => previewMossLayout(draft([], 1024, 1024))).toThrow(/at least one box/);
  });
});