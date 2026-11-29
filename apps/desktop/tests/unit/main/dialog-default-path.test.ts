import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { pickExistingDirectory } from "../../../src/main/services/dialog-default-path";

describe("pickExistingDirectory", () => {
  it("returns the first candidate that is a real directory", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dialog-default-"));
    const present = path.join(root, "present");
    fs.mkdirSync(present);
    const missing = path.join(root, "missing");
    expect(pickExistingDirectory([missing, undefined, present])).toBe(present);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("ignores files and returns undefined when nothing exists", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dialog-default-file-"));
    const file = path.join(root, "image.png");
    fs.writeFileSync(file, "x");
    expect(pickExistingDirectory([file])).toBeUndefined();
    expect(pickExistingDirectory([])).toBeUndefined();
    fs.rmSync(root, { recursive: true, force: true });
  });
});