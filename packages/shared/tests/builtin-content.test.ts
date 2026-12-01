import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBuiltinContentManifest } from "@prompthub/shared/utils/builtin-content";

const HASH = "a".repeat(64);

function entry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    key: "prompt-craft",
    kind: "skill",
    slug: "prompt-craft",
    version: "2026.12.1",
    source: "skills/prompt-craft",
    sourceHash: HASH,
    packName: "prompt-craft",
    tools: [
      {
        id: "lexicon.search",
        name: "Lexicon search",
        description: "Search the lexicon.",
        inputSchema: { type: "object" },
        permissions: ["db:read"],
        status: "planned",
      },
    ],
    ...overrides,
  };
}

function manifest(entries: Array<Record<string, unknown>>): Record<string, unknown> {
  return {
    manifestVersion: 1,
    generatedAt: "2026-12-01",
    entries,
  };
}

describe("built-in content manifest", () => {
  it("parses a valid manifest and keeps tool declarations", () => {
    const parsed = parseBuiltinContentManifest(manifest([entry()]));
    assert.equal(parsed.entries[0]?.tools?.[0]?.id, "lexicon.search");
    assert.equal(parsed.entries[0]?.tools?.[0]?.status, "planned");
  });

  it("rejects duplicate keys, duplicate tool ids and unsafe sources", () => {
    assert.throws(
      () => parseBuiltinContentManifest(manifest([entry(), entry()])),
      /duplicate key/,
    );

    const duplicateTool = {
      id: "same.tool",
      name: "Tool",
      description: "Tool.",
      inputSchema: { type: "object" },
      permissions: [],
      status: "planned",
    };
    assert.throws(
      () =>
        parseBuiltinContentManifest(
          manifest([entry({ tools: [duplicateTool, { ...duplicateTool }] })]),
        ),
      /duplicate tool id/,
    );

    assert.throws(
      () => parseBuiltinContentManifest(manifest([entry({ source: "../outside" })])),
      /stay inside/,
    );
  });

  it("rejects reference entries because the manifest only declares skills", () => {
    assert.throws(
      () => parseBuiltinContentManifest(manifest([entry({ kind: "reference" })])),
      /must declare kind "skill"/,
    );
  });

  it("rejects unsupported permissions and statuses", () => {
    const tool = {
      id: "image.probe",
      name: "Probe",
      description: "Probe.",
      inputSchema: { type: "object" },
      permissions: ["network:any"],
      status: "planned",
    };
    assert.throws(
      () => parseBuiltinContentManifest(manifest([entry({ tools: [tool] })])),
      /unsupported permission/,
    );
    assert.throws(
      () =>
        parseBuiltinContentManifest(
          manifest([entry({ tools: [{ ...tool, permissions: [], status: "on" }] })]),
        ),
      /status must be/,
    );
  });
});