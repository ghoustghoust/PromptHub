import { describe, expect, it } from "vitest";
import type {
  PromptMossLayoutAlignmentChange,
  PromptMossLayoutBox,
  PromptMossLayoutDraft,
  PromptMossNormalizedBBox,
} from "@prompthub/shared/types";
import { alignMossLayoutBoxes, diagnoseMossLayout, previewMossLayout } from "../src/prompt-moss-layout-tools";
import { compileMossLayout } from "../src/prompt-moss-layout";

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

/** Independent restatement of `maxShiftPx`: the largest edge move in pixels. */
function expectedMaxShiftPx(
  changes: PromptMossLayoutAlignmentChange[],
  canvas: PromptMossLayoutDraft["canvas"],
): number {
  const extents = [canvas.height, canvas.width, canvas.height, canvas.width];
  let max = 0;
  for (const change of changes) {
    change.from.forEach((from, index) => {
      const shift = Math.abs(((change.to[index] - from) / 1000) * extents[index]);
      max = Math.max(max, shift);
    });
  }
  return max;
}

function compiledEdges(result: PromptMossLayoutDraft): number[] {
  const compiled = compileMossLayout(result, "layout");
  return compiled.modelPrompt.items.flatMap((item) => item.bbox);
}

describe("alignMossLayoutBoxes", () => {
  it("snaps edges to 16px multiples in compiled space", () => {
    const source = draft([box("a", [3, 5, 203, 407])], 1024, 1024);
    const result = alignMossLayoutBoxes(source, 16);
    for (const value of compiledEdges(result.draft)) {
      expect(Math.abs(value % 16)).toBe(0);
    }
    expect(result.gridPx).toBe(16);
    expect(result.maxShiftPx).toBeGreaterThan(0);
    expect(result.maxShiftPx).toBeCloseTo(expectedMaxShiftPx(result.adjusted, source.canvas), 6);
  });

  it("snaps edges to the 16px grid of the 1344x768 canvas", () => {
    const result = alignMossLayoutBoxes(
      draft([box("a", [77, 13, 611, 923]), box("b", [613, 927, 998, 999])], 1344, 768),
      16,
    );
    const edges = compiledEdges(result.draft);
    expect(edges).toHaveLength(8);
    for (const value of edges) {
      expect(Math.abs(value % 16)).toBe(0);
    }
  });

  it("keeps compiled edges on the 16px grid for a 32px grid", () => {
    const result = alignMossLayoutBoxes(draft([box("a", [3, 5, 203, 407])], 1024, 1024), 32);
    for (const value of compiledEdges(result.draft)) {
      expect(Math.abs(value % 16)).toBe(0);
    }
  });

  it("defaults to the 16px grid and keeps captions, text and draw order", () => {
    const source = draft([
      box("bg", [0, 0, 1000, 1000], { label: "text", text: "base" }),
      box("hero", [3, 5, 203, 407], {
        label: "text",
        text: "HERO",
        character: true,
        needsReview: true,
      }),
      box("far", [503, 605, 903, 997]),
    ]);
    const result = alignMossLayoutBoxes(source);
    expect(result.gridPx).toBe(16);
    expect(result.draft.boxes.map((entry) => entry.id)).toEqual(["bg", "hero", "far"]);
    expect(result.draft.boxes[0].bbox).toEqual([0, 0, 1000, 1000]);
    expect(result.draft.boxes[1]).toMatchObject({
      label: "text",
      caption: "hero scene",
      text: "HERO",
      character: true,
      needsReview: true,
    });
    expect(result.draft.boxes[1].bbox).toEqual([0, 0, 203.125, 406.25]);
    expect(result.adjusted.map((entry) => entry.boxId)).toEqual(["hero", "far"]);
    expect(result.maxShiftPx).toBeCloseTo(expectedMaxShiftPx(result.adjusted, source.canvas), 6);
  });

  it("aligns a near edge with its neighbor on one shared seam", () => {
    // 311px and 313px are 2px apart but land in different 16px cells.
    const source = draft([
      box("a", [200, 0, 400, (311 / 1024) * 1000]),
      box("b", [500, 0, 700, (313 / 1024) * 1000]),
    ]);
    const result = alignMossLayoutBoxes(source, 16);
    expect(result.draft.boxes[0].bbox[3]).toBe(result.draft.boxes[1].bbox[3]);
    for (const value of compiledEdges(result.draft)) {
      expect(Math.abs(value % 16)).toBe(0);
    }
  });

  it("keeps at least 16px per axis for slivers inside the canvas", () => {
    const result = alignMossLayoutBoxes(draft([box("edge", [993, 994, 1000, 1000])]), 16);
    const compiled = compiledEdges(result.draft);
    expect(compiled[2] - compiled[0]).toBe(16);
    expect(compiled[3] - compiled[1]).toBe(16);
    expect(compiled.every((value) => Math.abs(value % 16) === 0)).toBe(true);
    expect(result.draft.boxes[0].bbox[2]).toBeLessThanOrEqual(1000);
    expect(result.draft.boxes[0].bbox[3]).toBeLessThanOrEqual(1000);
  });

  it("rejects invalid drafts and grids outside 16-256 pixels", () => {
    expect(() => alignMossLayoutBoxes(draft([]), 16)).toThrow(/at least one box/);
    const single = draft([box("a", [0, 0, 100, 100])]);
    expect(() => alignMossLayoutBoxes(single, 8)).toThrow(/gridPx/);
    expect(() => alignMossLayoutBoxes(single, 0)).toThrow(/gridPx/);
    expect(() => alignMossLayoutBoxes(single, 300)).toThrow(/gridPx/);
    expect(() => alignMossLayoutBoxes(single, 16.5)).toThrow(/gridPx/);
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