#!/usr/bin/env node
/**
 * Generates apps/desktop/resources/builtin from the organized prompt sources.
 * The generated tree is the only thing the app reads at runtime; prompt/ stays
 * the editable source of truth.
 *
 * `--check` regenerates the manifest in memory and compares its `entries` with
 * the committed manifest, ignoring `generatedAt`. It never writes: on drift it
 * prints the differing paths and exits 1. Run `pnpm builtin:check` after editing
 * the bundle, the tool list, or the tool schemas. Builds keep using
 * `builtin:prepare`, so ordinary iterations are not blocked by this check.
 *
 * `--manifest <path>` points the check at another manifest and exists for the
 * script test that proves drift detection on a temporary copy.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILTIN_ROOT = path.join(ROOT, "apps", "desktop", "resources", "builtin");
const MANIFEST_PATH = path.join(BUILTIN_ROOT, "manifest.json");
const EXCLUDED_NAMES = new Set([
  ".git",
  ".gitignore",
  ".gitattributes",
  ".DS_Store",
  "node_modules",
  ".lexicon",
  "__pycache__",
]);

/** Caches and dependency trees are excluded at any depth, not only at the root. */
export function isExcluded(relativePath) {
  return relativePath.split(/[\\/]/).some((part) => EXCLUDED_NAMES.has(part));
}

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

function entrySource(entry) {
  return path.join(ROOT, "prompt", entry.source);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

/** Entries exactly as the manifest records them, without touching the built tree. */
export function buildEntries() {
  return ENTRIES.map((entry) => {
    const source = entrySource(entry);
    if (!fs.existsSync(path.join(source, "SKILL.md"))) {
      throw new Error(`Built-in source is missing SKILL.md: ${source}`);
    }
    return { ...entry, sourceHash: hashDirectory(source) };
  });
}

export function buildManifest(generatedAt = today()) {
  return { manifestVersion: 1, generatedAt, entries: buildEntries() };
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeValue(value) {
  if (value === undefined) return "absent";
  const text = JSON.stringify(value);
  return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

/** Walks both manifests and records every differing leaf as a readable path. */
function collectDifferences(committed, generated, at, out) {
  if (Array.isArray(committed) && Array.isArray(generated)) {
    if (committed.length !== generated.length) {
      out.push(`${at}: committed ${committed.length} item(s), generated ${generated.length}`);
    }
    const shared = Math.min(committed.length, generated.length);
    for (let index = 0; index < shared; index += 1) {
      collectDifferences(committed[index], generated[index], `${at}[${index}]`, out);
    }
    return;
  }
  if (isRecord(committed) && isRecord(generated)) {
    const keys = new Set([...Object.keys(committed), ...Object.keys(generated)]);
    for (const key of [...keys].sort()) {
      collectDifferences(committed[key], generated[key], `${at}.${key}`, out);
    }
    return;
  }
  if (JSON.stringify(committed) === JSON.stringify(generated)) return;
  out.push(`${at}: committed ${describeValue(committed)}, generated ${describeValue(generated)}`);
}

/**
 * Differences between the committed manifest and the freshly generated one.
 * `generatedAt` is intentionally not compared: it records when the bundle was
 * written, not what it contains.
 */
export function manifestDrift(committed, generated) {
  const drift = [];
  collectDifferences(committed?.manifestVersion, generated.manifestVersion, "manifestVersion", drift);
  collectDifferences(committed?.entries, generated.entries, "entries", drift);
  return drift;
}

/** Drift between the committed bundle bytes and each entry's sourceHash. */
export function bundleDrift(committed, builtinRoot = BUILTIN_ROOT) {
  const drift = [];
  const entries = Array.isArray(committed?.entries) ? committed.entries : [];
  entries.forEach((entry, index) => {
    if (typeof entry?.source !== "string" || !entry.source.trim()) {
      drift.push(`entries[${index}].source: absent in the committed bundle`);
      return;
    }
    const source = path.join(builtinRoot, entry.source);
    if (!fs.existsSync(source)) {
      drift.push(`entries[${index}].source: bundle directory is missing (${entry.source})`);
      return;
    }
    const actual = hashDirectory(source);
    if (actual !== entry.sourceHash) {
      drift.push(
        `entries[${index}].sourceHash: committed ${describeValue(entry.sourceHash)}, bundle ${actual}`,
      );
    }
  });
  return drift;
}

/** Drift of one committed manifest file against the current prompt/ sources. */
export function checkManifest(manifestPath = MANIFEST_PATH) {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Committed built-in manifest is missing: ${manifestPath}`);
  }
  let committed;
  try {
    committed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    // The parser message quotes file content; the path is enough to act on.
    throw new Error(`Committed built-in manifest is not valid JSON: ${manifestPath}`);
  }
  return [...manifestDrift(committed, buildManifest()), ...bundleDrift(committed)];
}

function parseArgs(argv) {
  const options = { check: false, manifestPath: MANIFEST_PATH };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--check") {
      options.check = true;
      continue;
    }
    if (arg === "--manifest") {
      const value = argv[index + 1];
      if (!value) throw new Error("--manifest requires a path");
      options.manifestPath = path.resolve(value);
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function writeBundle() {
  const entries = buildEntries();
  for (const entry of ENTRIES) {
    const target = path.join(BUILTIN_ROOT, entry.source);
    copyDirectory(entrySource(entry), target);
    console.log(`[builtin] ${entry.key} -> ${path.relative(ROOT, target)}`);
  }
  const manifest = { manifestVersion: 1, generatedAt: today(), entries };
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`[builtin] manifest written with ${entries.length} entry(ies)`);
}

function reportDrift(manifestPath, drift) {
  const label = path.relative(ROOT, manifestPath);
  if (drift.length === 0) {
    console.log(`[builtin] manifest matches generated entries: ${label}`);
    return;
  }
  console.error(`[builtin] manifest drift in ${drift.length} place(s): ${label}`);
  for (const line of drift) console.error(`  - ${line}`);
  console.error("[builtin] run `pnpm builtin:prepare` to regenerate the committed bundle");
  process.exitCode = 1;
}

function main(argv) {
  const options = parseArgs(argv);
  if (!options.check) {
    writeBundle();
    return;
  }
  reportDrift(options.manifestPath, checkManifest(options.manifestPath));
}

function isDirectRun() {
  const entry = process.argv[1];
  return typeof entry === "string" && import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isDirectRun()) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`[builtin] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}