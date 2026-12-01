import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  isReferenceThumbnailSource,
  referenceThumbnailKey,
  referenceThumbnailPath,
} from "../../../src/main/services/reference-thumbnail-path";

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-reference-thumbnail-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("reference thumbnail paths", () => {
  it("keys the managed JPEG by source path, size and mtime", () => {
    const source = path.join(root, "card.png");
    fs.writeFileSync(source, Buffer.alloc(16));
    const first = referenceThumbnailKey(source);
    expect(referenceThumbnailKey(source)).toBe(first);

    const later = new Date(Date.now() + 5_000);
    fs.utimesSync(source, later, later);
    expect(referenceThumbnailKey(source)).not.toBe(first);
    expect(referenceThumbnailPath(path.join(root, "thumbs"), source)).toBe(
      path.join(root, "thumbs", `${referenceThumbnailKey(source)}.jpg`),
    );
  });

  it("accepts only encodable image extensions", () => {
    expect(isReferenceThumbnailSource("card.png")).toBe(true);
    expect(isReferenceThumbnailSource("CARD.JPG")).toBe(true);
    expect(isReferenceThumbnailSource("card.webp")).toBe(true);
    expect(isReferenceThumbnailSource("card.svg")).toBe(false);
    expect(isReferenceThumbnailSource("card.txt")).toBe(false);
  });
});