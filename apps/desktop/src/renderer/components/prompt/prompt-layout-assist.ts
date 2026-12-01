import type { PromptMossLayoutBox, PromptMossLayoutDraft } from "@prompthub/shared/types";

/**
 * Maps positional captions back to the boxes that were actually requested.
 *
 * The refinement API answers with one caption per box in request order, so the
 * caller snapshots the ids before sending. A box that was added, removed or
 * reordered while the request was in flight can never receive another box's
 * caption: unknown ids are skipped and new boxes stay untouched.
 */
export function applyCaptionsToBoxes(
  boxes: PromptMossLayoutBox[],
  requestedIds: readonly string[],
  captions: readonly string[],
): PromptMossLayoutBox[] {
  if (requestedIds.length === 0 || captions.length === 0) return boxes;
  const captionsById = new Map<string, string>();
  requestedIds.forEach((id, index) => {
    const caption = captions[index]?.trim();
    if (caption) captionsById.set(id, caption);
  });
  if (captionsById.size === 0) return boxes;
  let changed = false;
  const next = boxes.map((box) => {
    const caption = captionsById.get(box.id);
    if (!caption || caption === box.caption) return box;
    changed = true;
    return { ...box, caption };
  });
  return changed ? next : boxes;
}

/**
 * Keeps a raw tool detail readable inside one diagnostic line.
 *
 * Structural checks report the failing field in English (for example
 * `layout.boxes[3].bbox ...`); the localized copy carries that detail, so it is
 * clipped instead of letting one long message push the panel around.
 */
export function truncateLayoutDetail(value: string, max = 120): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Freezes the exact draft a layout tool was called with.
 *
 * The editor keeps producing new draft objects while a tool runs, so the reply
 * must be compared against a copy rather than the live editor state.
 */
export function snapshotLayoutDraft(draft: PromptMossLayoutDraft): PromptMossLayoutDraft {
  // A JSON round trip is exactly the wire contract of the tool call; the cast
  // only restores the declared type of the payload that was just serialized.
  return JSON.parse(JSON.stringify(draft)) as PromptMossLayoutDraft;
}

function isSameBox(sent: PromptMossLayoutBox, current: PromptMossLayoutBox): boolean {
  return (
    sent.id === current.id &&
    sent.label === current.label &&
    sent.caption === current.caption &&
    (sent.text ?? "") === (current.text ?? "") &&
    (sent.character ?? false) === (current.character ?? false) &&
    (sent.needsReview ?? false) === (current.needsReview ?? false) &&
    sent.bbox[0] === current.bbox[0] &&
    sent.bbox[1] === current.bbox[1] &&
    sent.bbox[2] === current.bbox[2] &&
    sent.bbox[3] === current.bbox[3]
  );
}

/**
 * Whether the canvas a layout-tool reply was computed for is still the visible
 * canvas. Draw order is part of the answer, so reordering counts as a change;
 * a caption edit counts too, because align replies rewrite whole boxes.
 */
export function isSameLayoutDraft(
  sent: PromptMossLayoutDraft,
  current: PromptMossLayoutDraft,
): boolean {
  if (sent.version !== current.version) return false;
  if (sent.canvas.width !== current.canvas.width) return false;
  if (sent.canvas.height !== current.canvas.height) return false;
  if (sent.boxes.length !== current.boxes.length) return false;
  return sent.boxes.every((box, index) => isSameBox(box, current.boxes[index]));
}