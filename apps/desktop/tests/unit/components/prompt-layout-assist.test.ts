import { describe, expect, it } from "vitest";
import type { PromptMossLayoutBox, PromptMossLayoutDraft } from "@prompthub/shared/types";
import {
  applyCaptionsToBoxes,
  isSameLayoutDraft,
  snapshotLayoutDraft,
  truncateLayoutDetail,
} from "../../../src/renderer/components/prompt/prompt-layout-assist";

function box(id: string, caption = "", label: PromptMossLayoutBox["label"] = "object"): PromptMossLayoutBox {
  return {
    id,
    label,
    caption,
    bbox: [100, 100, 300, 300],
    ...(label === "text" ? { text: "TEXT" } : {}),
  };
}

describe("applyCaptionsToBoxes", () => {
  it("keeps captions attached to the requested box ids after a reorder", () => {
    const requestedIds = ["a", "b", "c"];
    const current = [box("c"), box("a"), box("b")];
    const next = applyCaptionsToBoxes(current, requestedIds, ["A", "B", "C"]);
    expect(next.map((entry) => [entry.id, entry.caption])).toEqual([
      ["c", "C"],
      ["a", "A"],
      ["b", "B"],
    ]);
  });

  it("skips boxes deleted during the request and leaves new boxes untouched", () => {
    const requestedIds = ["a", "b"];
    const current = [box("b"), box("new")];
    const next = applyCaptionsToBoxes(current, requestedIds, ["A", "B"]);
    expect(next.find((entry) => entry.id === "b")?.caption).toBe("B");
    expect(next.find((entry) => entry.id === "new")?.caption).toBe("");
    expect(next.some((entry) => entry.id === "a")).toBe(false);
  });

  it("does not erase an existing caption with an empty response slot", () => {
    const next = applyCaptionsToBoxes([box("a", "kept")], ["a"], ["   "]);
    expect(next[0].caption).toBe("kept");
  });

  it("returns the same array when nothing changes", () => {
    const current = [box("a", "kept")];
    expect(applyCaptionsToBoxes(current, ["a"], ["kept"])).toBe(current);
  });
});

function draft(
  boxes: PromptMossLayoutBox[] = [box("a", "kept"), box("b", "kept")],
  width = 1024,
  height = 1024,
): PromptMossLayoutDraft {
  return { version: 1, canvas: { width, height }, boxes };
}

describe("snapshotLayoutDraft", () => {
  it("detaches the snapshot from later editor mutations", () => {
    const source = draft();
    const snapshot = snapshotLayoutDraft(source);
    source.boxes[0].bbox[0] = 900;
    source.boxes[0].caption = "changed";
    source.canvas.width = 2048;
    expect(snapshot.boxes[0].bbox[0]).toBe(100);
    expect(snapshot.boxes[0].caption).toBe("kept");
    expect(snapshot.canvas.width).toBe(1024);
  });
});

describe("truncateLayoutDetail", () => {
  it("keeps a short diagnostic detail intact", () => {
    expect(truncateLayoutDetail("Layout canvas dimensions must be positive multiples of 16")).toBe(
      "Layout canvas dimensions must be positive multiples of 16",
    );
  });

  it("clips a long detail so one line stays readable", () => {
    const long = "layout.boxes[3].bbox must be normalized yxyx coordinates from 0 to 1000 ".repeat(3);
    const clipped = truncateLayoutDetail(long);
    expect(clipped.length).toBeLessThanOrEqual(120);
    expect(clipped.endsWith("…")).toBe(true);
    expect(clipped.startsWith("layout.boxes[3].bbox")).toBe(true);
  });
});

describe("isSameLayoutDraft", () => {
  it("treats structurally identical drafts as the same", () => {
    expect(isSameLayoutDraft(draft(), draft())).toBe(true);
  });

  it("detects a coordinate change", () => {
    const current = draft();
    current.boxes[1].bbox = [100, 100, 300, 320];
    expect(isSameLayoutDraft(draft(), current)).toBe(false);
  });

  it("detects an added box", () => {
    const current = draft([box("a", "kept"), box("b", "kept"), box("c", "kept")]);
    expect(isSameLayoutDraft(draft(), current)).toBe(false);
  });

  it("detects a removed box", () => {
    const current = draft([box("a", "kept")]);
    expect(isSameLayoutDraft(draft(), current)).toBe(false);
  });

  it("detects a canvas size change", () => {
    expect(isSameLayoutDraft(draft(), draft(undefined, 1360, 768))).toBe(false);
  });

  it("detects a caption edit, because align replies rewrite every box", () => {
    const current = draft();
    current.boxes[1].caption = "edited while the tool ran";
    expect(isSameLayoutDraft(draft(), current)).toBe(false);
  });

  it("detects a draw-order change with the same boxes", () => {
    const current = draft([box("b", "kept"), box("a", "kept")]);
    expect(isSameLayoutDraft(draft(), current)).toBe(false);
  });
});