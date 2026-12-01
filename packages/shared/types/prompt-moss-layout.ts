export type PromptMossLayoutLabel = "object" | "text";

/**
 * The model-facing label. Character boxes stay `object` while editing and become
 * `character` here, matching the MOSS-Image Layout Prompt node output.
 */
export type PromptMossLayoutModelLabel = "object" | "text" | "character";

/** Normalized [top, left, bottom, right] coordinates in the 0-1000 editing space. */
export type PromptMossNormalizedBBox = [number, number, number, number];

export interface PromptMossLayoutBox {
  id: string;
  label: PromptMossLayoutLabel;
  /**
   * Visual description of this element, not a replacement for exact text.
   * May be empty: the orchestrator fills or polishes it before compiling.
   */
  caption: string;
  /** Exact visible text; required only when label is text. */
  text?: string;
  /** Object boxes marked as characters are reported as 1-based draw-order numbers. */
  character?: boolean;
  /** Marked when reverse-engineered text may be a misread and needs human review. */
  needsReview?: boolean;
  bbox: PromptMossNormalizedBBox;
}

/** Editable PromptHub layout. Coordinates stay resolution-independent. */
export interface PromptMossLayoutDraft {
  version: 1;
  canvas: { width: number; height: number };
  /** Draw order is significant: background first, foreground last. */
  boxes: PromptMossLayoutBox[];
}

export interface PromptMossLayoutModelItem {
  label: PromptMossLayoutModelLabel;
  caption: string;
  text?: string;
  /** Absolute center-origin pixels in [top, left, bottom, right] order. */
  bbox: [number, number, number, number];
}

export interface PromptMossLayoutModelPrompt {
  summary: {
    /** Optional medium/genre tags; omitted unless explicitly supplied. */
    meta?: string[];
    /** Documented in USERGUIDE_ZH; the ComfyUI node emits a caption-only summary. */
    canvas: "single";
    caption: string;
  };
  items: PromptMossLayoutModelItem[];
  bbox_coord_space: "abs_centralized";
  bbox_format: "yxyx";
}

export interface PromptMossLayoutResult {
  draft: PromptMossLayoutDraft;
  modelPrompt: PromptMossLayoutModelPrompt;
  /** 1-based object-box positions for the downstream character_boxes setting. */
  characterBoxes: number[];
  /** 0-based box indexes whose visual description is still empty. */
  pendingCaptions: number[];
}

/** Result of filling or polishing per-box visual descriptions. */
export interface PromptMossCaptionRefinement {
  captions: string[];
  status: "complete" | "degraded";
  warnings: string[];
}

/** Result of reversing a poster/reference image into an editable layout. */
export interface PromptMossLayoutReverse {
  draft: PromptMossLayoutDraft;
  summary: string;
  status: "complete" | "degraded";
  warnings: string[];
}

export type PromptMossLayoutDiagnosticSeverity = "error" | "warn";

/**
 * Stable diagnostic codes. Tool consumers read the code, while the UI may
 * translate it; `message` stays a readable English fallback.
 */
export type PromptMossLayoutDiagnosticCode =
  | "structure"
  | "overlap"
  | "coverage"
  | "caption"
  | "text"
  | "size"
  | "review"
  | "aspect"
  | "duplicate"
  | "background";

export interface PromptMossLayoutDiagnostic {
  severity: PromptMossLayoutDiagnosticSeverity;
  code: PromptMossLayoutDiagnosticCode;
  message: string;
  /** Box the finding refers to, when one box is responsible. */
  boxId?: string;
  /** Interpolation values for localized UI copy. */
  details?: Record<string, string | number>;
}

export interface PromptMossLayoutDiagnosticsResult {
  valid: boolean;
  errors: number;
  warnings: number;
  diagnostics: PromptMossLayoutDiagnostic[];
}

/**
 * Optional comparison target for the `moss.lint` aspect check: the caller passes
 * the reference or output image size, or a ready aspect ratio. No image probe
 * fills it automatically yet, so the tool keeps receiving it from its caller.
 */
export interface PromptMossLayoutReferenceMetrics {
  width?: number;
  height?: number;
  aspectRatio?: number;
}

export interface PromptMossLayoutAlignmentChange {
  boxId: string;
  from: PromptMossNormalizedBBox;
  to: PromptMossNormalizedBBox;
}

export interface PromptMossLayoutAlignment {
  draft: PromptMossLayoutDraft;
  /** Grid step in canvas pixels; MOSS requires edges on the 16px grid. */
  gridPx: number;
  /** Largest edge move of this alignment, in canvas pixels; 0 when nothing moved. */
  maxShiftPx: number;
  adjusted: PromptMossLayoutAlignmentChange[];
}

export interface PromptMossLayoutPreviewBox {
  id: string;
  label: PromptMossLayoutLabel;
  modelLabel: PromptMossLayoutModelLabel;
  caption: string;
  text?: string;
  character: boolean;
  needsReview: boolean;
  bbox: PromptMossNormalizedBBox;
  /** Pixel rectangle inside the preview canvas. */
  rect: { left: number; top: number; width: number; height: number };
}

export interface PromptMossLayoutPreview {
  canvas: { width: number; height: number };
  boxes: PromptMossLayoutPreviewBox[];
  /** Standalone SVG for human review; text is XML-escaped. */
  svg: string;
}
