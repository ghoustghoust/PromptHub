/**
 * @vitest-environment node
 */
import path from "path";
import { describe, expect, it } from "vitest";

import {
  resolveLocalMediaProtocolPath,
  resolveReferenceImagePath,
} from "../../../src/main/local-media-protocol";

describe("resolveReferenceImagePath", () => {
  const imagesDir = path.resolve(path.sep, "tmp", "images");
  const card = path.join(imagesDir, "references", "wong.jpg");
  const allowed = new Set([path.resolve(card).toLowerCase()]);

  it("resolves absolute and managed-relative paths recorded by the library", () => {
    expect(
      resolveReferenceImagePath(
        `local-reference-image://ref/${encodeURIComponent(card)}`,
        allowed,
        imagesDir,
      ),
    ).toBe(path.resolve(card));
    expect(
      resolveReferenceImagePath(
        `local-reference-image://ref/${encodeURIComponent(path.join("references", "wong.jpg"))}`,
        allowed,
        imagesDir,
      ),
    ).toBe(path.resolve(card));
    expect(
      resolveReferenceImagePath(
        `local-reference-image://ref/${encodeURIComponent(path.join(imagesDir, "references", "other.jpg"))}`,
        allowed,
        imagesDir,
      ),
    ).toBeNull();
    expect(
      resolveReferenceImagePath(
        `local-reference-image://ref/${encodeURIComponent(path.join("references", "wong.txt"))}`,
        allowed,
        imagesDir,
      ),
    ).toBeNull();
  });

  it("rejects a relative path that escapes the managed images folder", () => {
    const escaped = path.resolve(imagesDir, "..", "secret.jpg");
    const escapedAllowed = new Set([escaped.toLowerCase()]);
    expect(
      resolveReferenceImagePath(
        `local-reference-image://ref/${encodeURIComponent(path.join("..", "secret.jpg"))}`,
        escapedAllowed,
        imagesDir,
      ),
    ).toBeNull();
  });
});

describe("resolveLocalMediaProtocolPath", () => {
  const baseDir = path.resolve(path.sep, "tmp", "prompthub-images");

  it("resolves simple and nested protocol paths inside the media directory", () => {
    expect(
      resolveLocalMediaProtocolPath(
        "local-image://hero.png",
        "local-image",
        baseDir,
      ),
    ).toBe(path.join(baseDir, "hero.png"));
    expect(
      resolveLocalMediaProtocolPath(
        "local-image://albums/cover%20one.png",
        "local-image",
        baseDir,
      ),
    ).toBe(path.join(baseDir, "albums", "cover one.png"));
    expect(
      resolveLocalMediaProtocolPath(
        "local-generation-image://batch-id%2Foutput.webp",
        "local-generation-image",
        baseDir,
      ),
    ).toBe(path.join(baseDir, "batch-id", "output.webp"));
    expect(
      resolveLocalMediaProtocolPath(
        "local-generation-image://batch-id/output.webp",
        "local-generation-image",
        baseDir,
      ),
    ).toBe(path.join(baseDir, "batch-id", "output.webp"));
    expect(
      resolveLocalMediaProtocolPath(
        "local-video://clips/intro.mp4",
        "local-video",
        baseDir,
      ),
    ).toBe(path.join(baseDir, "clips", "intro.mp4"));
  });

  it("rejects traversal through slash, encoded slash, or backslash segments", () => {
    expect(
      resolveLocalMediaProtocolPath(
        "local-image://../secret.png",
        "local-image",
        baseDir,
      ),
    ).toBeNull();
    expect(
      resolveLocalMediaProtocolPath(
        "local-image://safe/%2e%2e/secret.png",
        "local-image",
        baseDir,
      ),
    ).toBeNull();
    expect(
      resolveLocalMediaProtocolPath(
        "local-image://safe%5C..%5Csecret.png",
        "local-image",
        baseDir,
      ),
    ).toBeNull();
  });

  it("rejects absolute and malformed protocol paths", () => {
    expect(
      resolveLocalMediaProtocolPath(
        "local-image:///etc/passwd",
        "local-image",
        baseDir,
      ),
    ).toBeNull();
    expect(
      resolveLocalMediaProtocolPath(
        "local-video://hero.mp4",
        "local-image",
        baseDir,
      ),
    ).toBeNull();
    expect(
      resolveLocalMediaProtocolPath(
        "local-image://bad%zz.png",
        "local-image",
        baseDir,
      ),
    ).toBeNull();
  });

  it("rejects paths with unsupported media extensions", () => {
    expect(
      resolveLocalMediaProtocolPath(
        "local-image://notes.txt",
        "local-image",
        baseDir,
      ),
    ).toBeNull();
    expect(
      resolveLocalMediaProtocolPath(
        "local-video://poster.png",
        "local-video",
        baseDir,
      ),
    ).toBeNull();
  });

  it("rejects path segments with control characters or stream separators", () => {
    expect(
      resolveLocalMediaProtocolPath(
        "local-image://safe%00.png",
        "local-image",
        baseDir,
      ),
    ).toBeNull();
    expect(
      resolveLocalMediaProtocolPath(
        "local-image://safe.png:ads",
        "local-image",
        baseDir,
      ),
    ).toBeNull();
  });
});
