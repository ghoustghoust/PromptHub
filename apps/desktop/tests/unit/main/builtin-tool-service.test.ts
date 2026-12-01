import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { PromptCorpusDB } from "@prompthub/db";
import type {
  BuiltinContentManifest,
  PromptCorpusEntry,
  PromptMossLayoutAlignment,
  PromptMossLayoutBox,
  PromptMossLayoutDiagnosticsResult,
  PromptMossLayoutDraft,
  PromptMossLayoutPreview,
  PromptMossNormalizedBBox,
} from "@prompthub/shared/types";
import {
  createBuiltinToolRegistry,
  runBuiltinTool,
  validateToolInput,
  type BuiltinToolDeps,
} from "../../../src/main/services/builtin-tool-service";

const MANIFEST_PATH = path.resolve(
  __dirname,
  "../../../resources/builtin/manifest.json",
);

function box(id: string, bbox: PromptMossNormalizedBBox): PromptMossLayoutBox {
  return { id, label: "object", caption: `${id} scene`, bbox };
}

function validDraft(
  boxes: PromptMossLayoutBox[] = [box("a", [0, 0, 256, 256])],
  width = 1024,
  height = 1024,
): PromptMossLayoutDraft {
  return { version: 1, canvas: { width, height }, boxes };
}

function fakeCorpus(
  examples: PromptCorpusEntry[] = [],
): Pick<PromptCorpusDB, "examplesForTerm"> {
  return {
    examplesForTerm: vi.fn((_termId: string, limit = 5) => examples.slice(0, limit)),
  };
}

function deps(corpus: Pick<PromptCorpusDB, "examplesForTerm"> = fakeCorpus()): BuiltinToolDeps {
  return { corpus };
}

describe("builtin tool registry input validation", () => {
  it("rejects unknown tools and inputs outside the declared schema", () => {
    const registry = createBuiltinToolRegistry(deps());
    expect(registry.run("image.probe", {})).toMatchObject({
      ok: false,
      error: { code: "UNKNOWN_TOOL" },
    });
    expect(registry.run("corpus.examples", { limit: 5 })).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT" },
    });
    expect(registry.run("corpus.examples", { termId: "t1", limit: 99 })).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT" },
    });
    expect(registry.run("corpus.examples", { termId: "t1", limit: 5 })).toMatchObject({
      ok: true,
    });
  });

  it("rejects missing required fields, extra properties and wrong types", () => {
    const registry = createBuiltinToolRegistry(deps());
    const missing = registry.run("corpus.examples", {});
    expect(missing).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", message: expect.stringMatching(/termId is required/) },
    });

    const extra = registry.run("corpus.examples", { termId: "t1", offset: 1 });
    expect(extra).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", message: expect.stringMatching(/offset/) },
    });

    const wrongType = registry.run("corpus.examples", { termId: 7, limit: "5" });
    expect(wrongType.ok).toBe(false);

    const nullOnly = registry.run("corpus.examples", { termId: "\u0000" });
    expect(nullOnly).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", message: expect.stringMatching(/termId is required/) },
    });

    const lowRange = registry.run("corpus.examples", { termId: "t1", limit: 0 });
    expect(lowRange).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", message: expect.stringMatching(/limit/) },
    });
  });

  it("passes the default and cleans the term id before querying the corpus", () => {
    const corpus = fakeCorpus();
    const registry = createBuiltinToolRegistry({ corpus });
    expect(registry.run("corpus.examples", { termId: " t\u0000erm " }).ok).toBe(true);
    expect(corpus.examplesForTerm).toHaveBeenCalledWith("term", 5);
    expect(registry.run("corpus.examples", { termId: "t1", limit: 3 }).ok).toBe(true);
    expect(corpus.examplesForTerm).toHaveBeenLastCalledWith("t1", 3);
  });

  it("maps handler failures to TOOL_FAILED", () => {
    const corpus = fakeCorpus();
    corpus.examplesForTerm = vi.fn(() => {
      throw new Error("corpus unavailable");
    });
    const registry = createBuiltinToolRegistry({ corpus });
    expect(registry.run("corpus.examples", { termId: "t1" })).toMatchObject({
      ok: false,
      error: { code: "TOOL_FAILED", message: "corpus unavailable" },
    });
  });

  it("dispatches layout lint, align and preview through the same registry", () => {
    const registry = createBuiltinToolRegistry(deps());
    const draft = validDraft();
    const lint = registry.run("moss.lint", { draft });
    expect(lint.ok).toBe(true);
    if (lint.ok) {
      const result = lint.data as PromptMossLayoutDiagnosticsResult;
      expect(typeof result.errors).toBe("number");
      expect(Array.isArray(result.diagnostics)).toBe(true);
    }

    const align = registry.run("layout.align", { draft, gridPx: 16 });
    expect(align.ok).toBe(true);
    if (align.ok) {
      const alignment = align.data as PromptMossLayoutAlignment;
      expect(alignment.gridPx).toBe(16);
      expect(alignment.draft.canvas).toEqual({ width: 1024, height: 1024 });
    }

    const preview = registry.run("layout.preview", { draft });
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      const rendered = preview.data as PromptMossLayoutPreview;
      expect(rendered.svg.startsWith("<svg")).toBe(true);
      expect(rendered.boxes).toHaveLength(1);
    }
  });

  it("aligns on the 16px grid by default and rejects unsupported grid steps", () => {
    const registry = createBuiltinToolRegistry(deps());
    const draft = validDraft([box("a", [1, 1, 333, 333])]);
    const aligned = registry.run("layout.align", { draft });
    expect(aligned.ok).toBe(true);
    if (aligned.ok) {
      const alignment = aligned.data as PromptMossLayoutAlignment;
      expect(alignment.gridPx).toBe(16);
      expect(alignment.maxShiftPx).toBeGreaterThan(0);
      expect(alignment.adjusted.length).toBeGreaterThan(0);
    }
    for (const gridPx of [8, 512, 16.5]) {
      expect(registry.run("layout.align", { draft, gridPx })).toMatchObject({
        ok: false,
        error: { code: "INVALID_INPUT" },
      });
    }
  });

  it("rejects structurally invalid layout drafts before running a handler", () => {
    const registry = createBuiltinToolRegistry(deps());
    const invalidDraft = validDraft([box("a", [0, 0, 100, 100])], 1000, 1024);
    for (const id of ["moss.lint", "layout.align", "layout.preview"]) {
      const reply = registry.run(id, { draft: invalidDraft });
      expect(reply).toMatchObject({
        ok: false,
        error: { code: "INVALID_INPUT", message: expect.stringMatching(/multiples of 16/) },
      });
    }
  });

  it("forwards reference metrics to the lint diagnostics", () => {
    const registry = createBuiltinToolRegistry(deps());
    const reply = registry.run("moss.lint", {
      draft: validDraft(),
      referenceMetrics: { width: 1360, height: 768 },
    });
    expect(reply.ok).toBe(true);
    if (reply.ok) {
      const result = reply.data as PromptMossLayoutDiagnosticsResult;
      expect(result.diagnostics.some((entry) => entry.code === "aspect")).toBe(true);
    }
  });

  it("rejects reference metrics that are not a declared metric shape", () => {
    const registry = createBuiltinToolRegistry(deps());
    const invalidMetrics = [
      { width: "1360" },
      { width: 0 },
      { aspectRatio: Number.NaN },
      { width: 1360, extra: true },
    ];
    for (const referenceMetrics of invalidMetrics) {
      expect(registry.run("moss.lint", { draft: validDraft(), referenceMetrics })).toMatchObject({
        ok: false,
        error: { code: "INVALID_INPUT", message: expect.stringMatching(/referenceMetrics/) },
      });
    }
  });

  it("fails closed on schema types the validator does not implement", () => {
    expect(validateToolInput({ type: "string" }, "ok")).toBeNull();
    expect(
      validateToolInput(
        { type: "object", properties: { value: { type: "tuple" } }, required: ["value"] },
        { value: [1, 2] },
      ),
    ).toMatch(/unsupported schema type/);
    expect(validateToolInput({ type: "integer" }, 1.5)).toMatch(/must be an integer/);
  });

  it("dispatches through the standalone runner with explicit dependencies", () => {
    expect(runBuiltinTool("visual.scan", {}, deps())).toMatchObject({
      ok: false,
      error: { code: "UNKNOWN_TOOL" },
    });
    expect(runBuiltinTool("corpus.examples", { termId: "t1" }, deps()).ok).toBe(true);
  });
});

describe("builtin manifest status sync", () => {
  const manifest = JSON.parse(
    fs.readFileSync(MANIFEST_PATH, "utf8"),
  ) as BuiltinContentManifest;
  const tools = manifest.entries.flatMap((entry) => entry.tools ?? []);

  it("marks exactly the registry tools as available", () => {
    const available = tools
      .filter((tool) => tool.status === "available")
      .map((tool) => tool.id)
      .sort();
    const registry = createBuiltinToolRegistry(deps());
    expect(available).toEqual(registry.listIds());
    expect(available).toEqual([
      "corpus.examples",
      "layout.align",
      "layout.preview",
      "moss.lint",
    ]);
  });

  it("keeps planned tools out of the registry", () => {
    const registry = createBuiltinToolRegistry(deps());
    const planned = tools
      .filter((tool) => tool.status === "planned")
      .map((tool) => tool.id);
    expect(planned.length).toBeGreaterThan(0);
    expect(planned).toEqual(
      expect.arrayContaining([
        "lexicon.search",
        "corpus.search",
        "image.probe",
        "image.verify",
        "visual.scan",
      ]),
    );
    for (const id of planned) expect(registry.listIds()).not.toContain(id);
  });

  it("registers the manifest input schema of every available tool verbatim", () => {
    const registry = createBuiltinToolRegistry(deps());
    const registered = new Map(
      registry.listDefinitions().map((definition) => [definition.id, definition.schema]),
    );
    expect([...registered.keys()].sort()).toEqual(registry.listIds());
    const available = tools.filter((tool) => tool.status === "available");
    expect(available.length).toBeGreaterThan(0);
    for (const tool of available) {
      expect({ id: tool.id, schema: registered.get(tool.id) }).toEqual({
        id: tool.id,
        schema: tool.inputSchema,
      });
    }
  });
});