#!/usr/bin/env node
/**
 * Generates apps/desktop/resources/builtin from the organized prompt sources.
 * The generated tree is the only thing the app reads at runtime; prompt/ stays
 * the editable source of truth.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILTIN_ROOT = path.join(ROOT, "apps", "desktop", "resources", "builtin");
const EXCLUDED_TOP_LEVEL = new Set([
  ".git",
  ".gitignore",
  ".gitattributes",
  ".DS_Store",
  "node_modules",
  ".lexicon",
  "__pycache__",
]);

const TOOLS = [
  {
    id: "lexicon.search",
    name: "Lexicon search",
    description:
      "Search the bilingual prompt lexicon for a tag or concept and return ranked terms with notes and categories.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "Tag, phrase, or Chinese description." },
        limit: { type: "number", minimum: 1, maximum: 20 },
      },
      required: ["query"],
    },
    permissions: ["db:read"],
    status: "planned",
  },
  {
    id: "corpus.search",
    name: "Corpus search",
    description:
      "Search real community prompts by keywords, rating, source, or category. Returns full positive/negative prompts with parameters.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string" },
        rating: { type: "string" },
        sourceId: { type: "string" },
        categoryPath: { type: "string" },
        limit: { type: "number", minimum: 1, maximum: 50 },
      },
    },
    permissions: ["db:read"],
    status: "planned",
  },
  {
    id: "corpus.examples",
    name: "Corpus examples",
    description:
      "Return real prompt examples linked to one vocabulary term, including rating and source provenance.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        termId: { type: "string" },
        limit: { type: "number", minimum: 1, maximum: 20 },
      },
      required: ["termId"],
    },
    permissions: ["db:read"],
    status: "available",
  },
  {
    id: "moss.lint",
    name: "MOSS layout lint",
    description:
      "Validate a MOSS layout draft and return ERROR/WARN diagnostics with the sentence or box that should change.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        draft: { type: "object" },
        referenceMetrics: {
          type: "object",
          additionalProperties: false,
          properties: {
            width: { type: "number", minimum: 1 },
            height: { type: "number", minimum: 1 },
            aspectRatio: { type: "number", minimum: 0 },
          },
        },
      },
      required: ["draft"],
    },
    permissions: [],
    status: "available",
  },
  {
    id: "layout.align",
    name: "Layout align",
    description:
      "Snap layout boxes to the MOSS 16px pixel grid without changing captions, flags, or draw order.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        draft: { type: "object" },
        gridPx: { type: "integer", minimum: 16, maximum: 256 },
      },
      required: ["draft"],
    },
    permissions: [],
    status: "available",
  },
  {
    id: "layout.preview",
    name: "Layout preview",
    description: "Render a layout draft preview for human review; not a model-facing tool.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { draft: { type: "object" } },
      required: ["draft"],
    },
    permissions: [],
    status: "available",
  },
  {
    id: "image.probe",
    name: "Image probe",
    description:
      "Measure brightness, saturation, and near-white area of one image for post-generation review.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { imagePath: { type: "string" } },
      required: ["imagePath"],
    },
    permissions: ["image:read"],
    status: "planned",
  },
  {
    id: "image.verify",
    name: "Image verify",
    description:
      "Compare a reference image with an output image and return per-metric differences and a diff map.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        referencePath: { type: "string" },
        outputPath: { type: "string" },
      },
      required: ["referencePath", "outputPath"],
    },
    permissions: ["image:read"],
    status: "planned",
  },
  {
    id: "visual.scan",
    name: "Visual scan",
    description:
      "Preprocess a reference image into structured observations for reverse engineering; model call is explicit.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { imagePath: { type: "string" } },
      required: ["imagePath"],
    },
    permissions: ["image:read", "model:call"],
    status: "planned",
  },
];

const ENTRIES = [
  {
    key: "prompt-craft",
    kind: "skill",
    slug: "prompt-craft",
    version: "2026.12.1",
    source: "skills/prompt-craft",
    packName: "prompt-craft",
    tools: TOOLS,
  },
];

function isExcluded(relativePath) {
  const first = relativePath.split(/[\\/]/)[0];
  return EXCLUDED_TOP_LEVEL.has(first) || relativePath.includes("node_modules");
}

function hashDirectory(root) {
  const files = [];
  const walk = (dir, relative) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const next = relative ? `${relative}/${entry.name}` : entry.name;
      if (isExcluded(next)) continue;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(absolute, next);
      else if (entry.isFile()) files.push(next);
    }
  };
  walk(root, "");
  files.sort();
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(fs.readFileSync(path.join(root, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function copyDirectory(source, target) {
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, {
    recursive: true,
    filter: (from) => {
      const relative = path.relative(source, from);
      return relative === "" || !isExcluded(relative);
    },
  });
}

function main() {
  const entries = [];
  for (const entry of ENTRIES) {
    const source = path.join(ROOT, "prompt", entry.source);
    if (!fs.existsSync(path.join(source, "SKILL.md"))) {
      throw new Error(`Built-in source is missing SKILL.md: ${source}`);
    }
    const target = path.join(BUILTIN_ROOT, entry.source);
    copyDirectory(source, target);
    entries.push({
      ...entry,
      sourceHash: hashDirectory(source),
    });
    console.log(`[builtin] ${entry.key} -> ${path.relative(ROOT, target)}`);
  }
  const manifest = {
    manifestVersion: 1,
    generatedAt: new Date().toISOString().slice(0, 10),
    entries,
  };
  fs.writeFileSync(
    path.join(BUILTIN_ROOT, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  console.log(`[builtin] manifest written with ${entries.length} entry(ies)`);
}

main();