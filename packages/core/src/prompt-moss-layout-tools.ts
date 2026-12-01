import type {
  PromptMossLayoutAlignment,
  PromptMossLayoutAlignmentChange,
  PromptMossLayoutDiagnostic,
  PromptMossLayoutDiagnosticsResult,
  PromptMossLayoutDraft,
  PromptMossLayoutPreview,
  PromptMossLayoutPreviewBox,
  PromptMossLayoutReferenceMetrics,
  PromptMossNormalizedBBox,
} from "@prompthub/shared/types";
import { mossLayoutValidationError, mossModelLabel } from "./prompt-moss-layout";

const CANVAS_AREA = 1_000_000;
const FULL_BLEED_RATIO = 0.98;
const HEAVY_OVERLAP_RATIO = 0.65;
const LOW_COVERAGE_RATIO = 0.1;
const HIGH_COVERAGE_RATIO = 0.98;
const MIN_VISIBLE_BOX = 20;
export const MIN_ALIGN_GRID_PX = 16;
export const MAX_ALIGN_GRID_PX = 256;
const MIN_ALIGN_SIZE_PX = 16;
const ASPECT_TOLERANCE = 0.05;

function area(bbox: PromptMossNormalizedBBox): number {
  return (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);
}

function intersectionArea(a: PromptMossNormalizedBBox, b: PromptMossNormalizedBBox): number {
  const top = Math.max(a[0], b[0]);
  const left = Math.max(a[1], b[1]);
  const bottom = Math.min(a[2], b[2]);
  const right = Math.min(a[3], b[3]);
  return Math.max(0, bottom - top) * Math.max(0, right - left);
}

function sameBBox(a: PromptMossNormalizedBBox, b: PromptMossNormalizedBBox): boolean {
  return a.every((value, index) => value === b[index]);
}

function isFullBleed(bbox: PromptMossNormalizedBBox): boolean {
  return area(bbox) >= CANVAS_AREA * FULL_BLEED_RATIO;
}

/** Only the literal whole-canvas box is exempt from alignment. */
function isExactFullBleed(bbox: PromptMossNormalizedBBox): boolean {
  return bbox[0] === 0 && bbox[1] === 0 && bbox[2] === 1000 && bbox[3] === 1000;
}

/** Union area by coordinate compression; box counts stay small. */
function unionArea(boxes: PromptMossNormalizedBBox[]): number {
  const xs = [...new Set(boxes.flatMap((box) => [box[1], box[3]]))].sort((a, b) => a - b);
  const ys = [...new Set(boxes.flatMap((box) => [box[0], box[2]]))].sort((a, b) => a - b);
  let total = 0;
  for (let xi = 0; xi < xs.length - 1; xi += 1) {
    for (let yi = 0; yi < ys.length - 1; yi += 1) {
      const width = xs[xi + 1] - xs[xi];
      const height = ys[yi + 1] - ys[yi];
      if (width <= 0 || height <= 0) continue;
      const covered = boxes.some(
        (box) =>
          box[1] <= xs[xi] &&
          box[3] >= xs[xi + 1] &&
          box[0] <= ys[yi] &&
          box[2] >= ys[yi + 1],
      );
      if (covered) total += width * height;
    }
  }
  return total;
}

function overlapDiagnostics(draft: PromptMossLayoutDraft): PromptMossLayoutDiagnostic[] {
  const out: PromptMossLayoutDiagnostic[] = [];
  for (let i = 0; i < draft.boxes.length; i += 1) {
    for (let j = i + 1; j < draft.boxes.length; j += 1) {
      const first = draft.boxes[i];
      const second = draft.boxes[j];
      if (isFullBleed(first.bbox) || isFullBleed(second.bbox)) continue;
      const shared = intersectionArea(first.bbox, second.bbox);
      if (shared <= 0) continue;
      const smaller = Math.min(area(first.bbox), area(second.bbox));
      if (smaller <= 0 || shared / smaller < HEAVY_OVERLAP_RATIO) continue;
      out.push({
        severity: "warn",
        code: sameBBox(first.bbox, second.bbox) ? "duplicate" : "overlap",
        message: `Box ${second.id} overlaps ${first.id}.`,
        boxId: second.id,
        details: { box: second.id, other: first.id },
      });
    }
  }
  return out;
}

function coverageDiagnostics(draft: PromptMossLayoutDraft): PromptMossLayoutDiagnostic[] {
  const partial = draft.boxes.filter((box) => !isFullBleed(box.bbox));
  if (partial.length === 0) return [];
  const ratio = unionArea(partial.map((box) => box.bbox)) / CANVAS_AREA;
  if (ratio < LOW_COVERAGE_RATIO) {
    return [
      {
        severity: "warn",
        code: "coverage",
        message: `Boxes cover only ${Math.round(ratio * 100)}% of the canvas.`,
        details: { percent: Math.round(ratio * 100), direction: "low" },
      },
    ];
  }
  if (ratio > HIGH_COVERAGE_RATIO) {
    return [
      {
        severity: "warn",
        code: "coverage",
        message: "Boxes cover nearly the whole canvas; leave breathing room.",
        details: { percent: Math.round(ratio * 100), direction: "high" },
      },
    ];
  }
  return [];
}

function textOverflow(boxId: string, draft: PromptMossLayoutDraft, text: string): PromptMossLayoutDiagnostic | null {
  const box = draft.boxes.find((entry) => entry.id === boxId);
  if (!box) return null;
  const widthPx = ((box.bbox[3] - box.bbox[1]) / 1000) * draft.canvas.width;
  const heightPx = ((box.bbox[2] - box.bbox[0]) / 1000) * draft.canvas.height;
  const fontPx = Math.min(64, Math.max(10, heightPx * 0.12));
  const charsPerLine = Math.max(1, Math.floor(widthPx / (fontPx * 0.6)));
  if (Math.ceil(text.length / charsPerLine) * fontPx * 1.25 <= heightPx) return null;
  return {
    severity: "warn",
    code: "text",
    message: `Box ${boxId} text may not fit inside the box.`,
    boxId,
    details: { box: boxId },
  };
}

function boxDiagnostics(draft: PromptMossLayoutDraft): PromptMossLayoutDiagnostic[] {
  const out: PromptMossLayoutDiagnostic[] = [];
  const captions = new Map<string, string>();
  for (const box of draft.boxes) {
    if (!box.caption.trim()) {
      out.push({
        severity: "warn",
        code: "caption",
        message: `Box ${box.id} has no visual description.`,
        boxId: box.id,
        details: { box: box.id },
      });
    } else {
      const key = box.caption.trim().toLowerCase();
      const other = captions.get(key);
      if (other) {
        out.push({
          severity: "warn",
          code: "duplicate",
          message: `Boxes ${other} and ${box.id} share one description.`,
          boxId: box.id,
          details: { box: box.id, other },
        });
      } else {
        captions.set(key, box.id);
      }
    }
    const width = box.bbox[3] - box.bbox[1];
    const height = box.bbox[2] - box.bbox[0];
    if (width < MIN_VISIBLE_BOX || height < MIN_VISIBLE_BOX) {
      out.push({
        severity: "warn",
        code: "size",
        message: `Box ${box.id} is too small to read.`,
        boxId: box.id,
        details: { box: box.id },
      });
    }
    if (box.needsReview) {
      out.push({
        severity: "warn",
        code: "review",
        message: `Box ${box.id} is still marked for review.`,
        boxId: box.id,
        details: { box: box.id },
      });
    }
    if (box.label === "text" && box.text) {
      const overflow = textOverflow(box.id, draft, box.text);
      if (overflow) out.push(overflow);
    }
  }
  return out;
}

function aspectDiagnostic(
  draft: PromptMossLayoutDraft,
  metrics?: PromptMossLayoutReferenceMetrics,
): PromptMossLayoutDiagnostic[] {
  const reference =
    metrics?.aspectRatio ??
    (metrics?.width && metrics?.height ? metrics.width / metrics.height : undefined);
  if (!reference) return [];
  const canvas = draft.canvas.width / draft.canvas.height;
  if (Math.abs(canvas - reference) / reference <= ASPECT_TOLERANCE) return [];
  return [
    {
      severity: "warn",
      code: "aspect",
      message: "Reference aspect ratio differs from the canvas.",
      details: { canvas: Number(canvas.toFixed(3)), reference: Number(reference.toFixed(3)) },
    },
  ];
}

/** Structural and semantic checks for one layout draft. */
export function diagnoseMossLayout(
  draft: unknown,
  metrics?: PromptMossLayoutReferenceMetrics,
): PromptMossLayoutDiagnosticsResult {
  const structural = mossLayoutValidationError(draft);
  if (structural) {
    return {
      valid: false,
      errors: 1,
      warnings: 0,
      diagnostics: [
        { severity: "error", code: "structure", message: structural, details: { detail: structural } },
      ],
    };
  }
  // Validation above proves the draft shape; the cast only restores the type.
  const validDraft = draft as PromptMossLayoutDraft;
  const fullBleedCount = validDraft.boxes.filter((box) => isFullBleed(box.bbox)).length;
  const diagnostics = [
    ...overlapDiagnostics(validDraft),
    ...coverageDiagnostics(validDraft),
    ...boxDiagnostics(validDraft),
    ...(fullBleedCount > 1
      ? [
          {
            severity: "warn" as const,
            code: "background" as const,
            message: "More than one box covers the whole canvas.",
            boxId: validDraft.boxes.filter((box) => isFullBleed(box.bbox))[1]?.id,
            details: { count: fullBleedCount },
          },
        ]
      : []),
    ...aspectDiagnostic(validDraft, metrics),
  ];
  const errors = diagnostics.filter((entry) => entry.severity === "error").length;
  return {
    valid: errors === 0,
    errors,
    warnings: diagnostics.length - errors,
    diagnostics,
  };
}

interface PixelEdges {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

interface EdgeCandidate {
  value: number;
  boxIndex: number;
}

function toPixelEdge(value: number, extent: number): number {
  return (value / 1000) * extent;
}

function fromPixelEdge(pixel: number, extent: number): number {
  return (pixel / extent) * 1000;
}

/** Snap one edge to the nearest canvas-pixel grid line, keeping it in bounds. */
function snapPixelEdge(pixel: number, extent: number, gridPx: number): number {
  const snapped = Math.round(pixel / gridPx) * gridPx;
  return Math.min(extent, Math.max(0, snapped));
}

function pixelEdges(
  bbox: PromptMossNormalizedBBox,
  canvas: PromptMossLayoutDraft["canvas"],
): PixelEdges {
  return {
    top: toPixelEdge(bbox[0], canvas.height),
    left: toPixelEdge(bbox[1], canvas.width),
    bottom: toPixelEdge(bbox[2], canvas.height),
    right: toPixelEdge(bbox[3], canvas.width),
  };
}

/**
 * Shared seam for one edge: the smallest pixel position within tolerance of
 * this edge. Both boxes pick the same anchor, so near edges do not cross.
 */
function seamAnchor(
  pixel: number,
  candidates: readonly EdgeCandidate[],
  tolerancePx: number,
  boxIndex: number,
): number {
  let anchor = pixel;
  for (const candidate of candidates) {
    if (candidate.boxIndex === boxIndex) continue;
    if (Math.abs(candidate.value - pixel) > tolerancePx) continue;
    if (candidate.value < anchor) anchor = candidate.value;
  }
  return anchor;
}

/** True when another box edge sits within the seam tolerance of this one. */
function sharesSeam(
  pixel: number,
  candidates: readonly EdgeCandidate[],
  tolerancePx: number,
  boxIndex: number,
): boolean {
  return candidates.some(
    (candidate) =>
      candidate.boxIndex !== boxIndex && Math.abs(candidate.value - pixel) <= tolerancePx,
  );
}

/**
 * MOSS drops boxes under one latent cell; widen slivers on the grid instead.
 * Widening keeps the end edge when that edge is a shared seam, so a sliver
 * never grows through the neighbor it was just aligned with.
 */
function ensureMinSpan(
  start: number,
  end: number,
  extent: number,
  keepEnd = false,
): [number, number] {
  if (end - start >= MIN_ALIGN_SIZE_PX) return [start, end];
  if (keepEnd && end - MIN_ALIGN_SIZE_PX >= 0) return [end - MIN_ALIGN_SIZE_PX, end];
  if (start + MIN_ALIGN_SIZE_PX <= extent) return [start, start + MIN_ALIGN_SIZE_PX];
  return [Math.max(0, extent - MIN_ALIGN_SIZE_PX), extent];
}

/** Snaps one axis: neighbor seams first, then the grid, then the minimum span. */
function snapAxis(
  start: number,
  end: number,
  candidates: readonly EdgeCandidate[],
  extent: number,
  gridPx: number,
  boxIndex: number,
): [number, number] {
  const tolerance = gridPx / 2;
  const snappedStart = snapPixelEdge(
    seamAnchor(start, candidates, tolerance, boxIndex),
    extent,
    gridPx,
  );
  const snappedEnd = snapPixelEdge(
    seamAnchor(end, candidates, tolerance, boxIndex),
    extent,
    gridPx,
  );
  const keepEnd = sharesSeam(end, candidates, tolerance, boxIndex) &&
    !sharesSeam(start, candidates, tolerance, boxIndex);
  return ensureMinSpan(snappedStart, snappedEnd, extent, keepEnd);
}

function pixelShift(from: PixelEdges, to: PixelEdges): number {
  return Math.max(
    Math.abs(to.top - from.top),
    Math.abs(to.left - from.left),
    Math.abs(to.bottom - from.bottom),
    Math.abs(to.right - from.right),
  );
}

/**
 * Snaps boxes to the MOSS 16px pixel grid in top-left image space, widening
 * slivers to one 16px cell and flushing edges that are within half a cell of a
 * neighbor. Captions, text, flags and draw order are preserved: backgrounds are
 * never reordered, and only the exact whole-canvas box is left untouched.
 */
export function alignMossLayoutBoxes(
  draft: PromptMossLayoutDraft,
  gridPx = MIN_ALIGN_GRID_PX,
): PromptMossLayoutAlignment {
  const structural = mossLayoutValidationError(draft);
  if (structural) throw new Error(structural);
  if (!Number.isInteger(gridPx) || gridPx < MIN_ALIGN_GRID_PX || gridPx > MAX_ALIGN_GRID_PX) {
    throw new Error(
      `Layout align gridPx must be an integer from ${MIN_ALIGN_GRID_PX} to ${MAX_ALIGN_GRID_PX}`,
    );
  }
  const canvas = draft.canvas;
  const rawEdges = draft.boxes.map((box) => pixelEdges(box.bbox, canvas));
  const vertical: EdgeCandidate[] = rawEdges.flatMap((edges, boxIndex) => [
    { value: edges.left, boxIndex },
    { value: edges.right, boxIndex },
  ]);
  const horizontal: EdgeCandidate[] = rawEdges.flatMap((edges, boxIndex) => [
    { value: edges.top, boxIndex },
    { value: edges.bottom, boxIndex },
  ]);
  const adjusted: PromptMossLayoutAlignmentChange[] = [];
  let maxShiftPx = 0;
  const boxes = draft.boxes.map((box, boxIndex) => {
    if (isExactFullBleed(box.bbox)) return box;
    const raw = rawEdges[boxIndex];
    const [top, bottom] = snapAxis(
      raw.top,
      raw.bottom,
      horizontal,
      canvas.height,
      gridPx,
      boxIndex,
    );
    const [left, right] = snapAxis(
      raw.left,
      raw.right,
      vertical,
      canvas.width,
      gridPx,
      boxIndex,
    );
    const bbox: PromptMossNormalizedBBox = [
      fromPixelEdge(top, canvas.height),
      fromPixelEdge(left, canvas.width),
      fromPixelEdge(bottom, canvas.height),
      fromPixelEdge(right, canvas.width),
    ];
    maxShiftPx = Math.max(maxShiftPx, pixelShift(raw, { top, left, bottom, right }));
    if (sameBBox(box.bbox, bbox)) return box;
    adjusted.push({ boxId: box.id, from: box.bbox, to: bbox });
    return { ...box, bbox };
  });
  return { draft: { ...draft, boxes }, gridPx, maxShiftPx, adjusted };
}

const PREVIEW_COLORS = { object: "#60a5fa", character: "#34d399", text: "#fbbf24" } as const;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncate(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Builds the human-review preview as an SVG plus per-box pixel rectangles. The
 * `boxes` array is the tool-output API (it carries the same `modelLabel`,
 * `character` and `needsReview` decisions the compiler makes), so consumers can
 * map boxes without parsing the SVG; nothing here is model-facing.
 */
export function previewMossLayout(draft: PromptMossLayoutDraft): PromptMossLayoutPreview {
  const structural = mossLayoutValidationError(draft);
  if (structural) throw new Error(structural);
  const { width, height } = draft.canvas;
  const boxes: PromptMossLayoutPreviewBox[] = draft.boxes.map((box) => {
    const modelLabel = mossModelLabel(box);
    return {
      id: box.id,
      label: box.label,
      modelLabel,
      caption: box.caption,
      ...(box.text !== undefined ? { text: box.text } : {}),
      character: box.character === true,
      needsReview: box.needsReview === true,
      bbox: box.bbox,
      rect: {
        left: (box.bbox[1] / 1000) * width,
        top: (box.bbox[0] / 1000) * height,
        width: ((box.bbox[3] - box.bbox[1]) / 1000) * width,
        height: ((box.bbox[2] - box.bbox[0]) / 1000) * height,
      },
    };
  });
  const shapes = boxes.map((box, index) => {
    const color = PREVIEW_COLORS[box.modelLabel];
    const label = `${index + 1} · ${box.modelLabel}`;
    const caption = escapeXml(truncate(box.caption, 80));
    const text = box.text ? escapeXml(truncate(box.text, 80)) : "";
    const lines = [
      `<text x="${box.rect.left + 8}" y="${box.rect.top + 20}" font-size="14" fill="${color}">${escapeXml(label)}</text>`,
      caption
        ? `<text x="${box.rect.left + 8}" y="${box.rect.top + 40}" font-size="12" fill="#e5e7eb">${caption}</text>`
        : "",
      text
        ? `<text x="${box.rect.left + 8}" y="${box.rect.top + 58}" font-size="12" fill="#f9fafb">${text}</text>`
        : "",
    ].join("");
    return `<g><rect x="${box.rect.left}" y="${box.rect.top}" width="${box.rect.width}" height="${box.rect.height}" fill="none" stroke="${color}" stroke-width="2" rx="4"/>${lines}</g>`;
  });
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="${width}" height="${height}" fill="#0f172a"/>`,
    ...shapes,
    "</svg>",
  ].join("");
  return { canvas: draft.canvas, boxes, svg };
}