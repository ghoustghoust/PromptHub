import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildManifest,
  bundleDrift,
  checkManifest,
  isExcluded,
  manifestDrift,
} from "./prepare-builtin-resources.mjs";

/**
 * Guards the committed built-in bundle. The manifest ships inside the app, so a
 * stale status or schema is a runtime contract break, not a build detail; these
 * tests keep `--check` honest instead of trusting its exit code.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "scripts", "prepare-builtin-resources.mjs");
const MANIFEST = path.join(ROOT, "apps", "desktop", "resources", "builtin", "manifest.json");

const committed = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
const generated = buildManifest(committed.generatedAt);

function toolIndexOf(manifest, id) {
  const index = manifest.entries[0].tools.findIndex((entry) => entry.id === id);
  assert.notEqual(index, -1, `manifest is missing tool ${id}`);
  return index;
}

test("the committed manifest matches the entries generated from prompt/", () => {
  assert.deepEqual(manifestDrift(committed, generated), []);
  assert.deepEqual(bundleDrift(committed), []);
  assert.deepEqual(checkManifest(), []);
});

test("reports a committed bundle whose bytes drifted from its sourceHash", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-builtin-bundle-"));
  try {
    fs.mkdirSync(path.join(dir, "skills", "demo"), { recursive: true });
    fs.writeFileSync(path.join(dir, "skills", "demo", "SKILL.md"), "edited\n", "utf8");
    const drift = bundleDrift(
      { entries: [{ source: "skills/demo", sourceHash: "0".repeat(64) }] },
      dir,
    );
    assert.equal(drift.length, 1);
    assert.match(drift[0], /sourceHash/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("reports a drifted tool status with its manifest path", () => {
  const mutated = structuredClone(committed);
  const index = toolIndexOf(mutated, "moss.lint");
  mutated.entries[0].tools[index].status = "planned";

  const drift = manifestDrift(mutated, generated);
  assert.equal(drift.length, 1);
  assert.match(drift[0], new RegExp(`entries\\[0\\]\\.tools\\[${index}\\]\\.status`));
  assert.match(drift[0], /planned/);
  assert.match(drift[0], /available/);
});

test("reports drifted schema fields and entry hashes", () => {
  const mutated = structuredClone(committed);
  const index = toolIndexOf(mutated, "layout.align");
  delete mutated.entries[0].tools[index].inputSchema.properties.gridPx;
  mutated.entries[0].tools[index].inputSchema.properties.step = { type: "integer" };
  mutated.entries[0].sourceHash = "0".repeat(64);

  const drift = manifestDrift(mutated, generated);
  assert.ok(
    drift.some((line) => line.includes(`tools[${index}].inputSchema.properties.gridPx`)),
    drift.join("\n"),
  );
  assert.ok(
    drift.some((line) => line.includes(`tools[${index}].inputSchema.properties.step`)),
    drift.join("\n"),
  );
  assert.ok(drift.some((line) => line.includes("entries[0].sourceHash")), drift.join("\n"));
});

test("--check exits 0 for the committed manifest", () => {
  const result = spawnSync(process.execPath, [SCRIPT, "--check"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /manifest matches/);
});

test("excludes cache directories at any depth", () => {
  assert.equal(isExcluded("scripts/.lexicon/corpus.json"), true);
  assert.equal(isExcluded("scripts/__pycache__/fetch.cpython-312.pyc"), true);
  assert.equal(isExcluded("scripts/vendor/node_modules/pkg/index.js"), true);
  assert.equal(isExcluded("skills/demo/SKILL.md"), false);
  assert.equal(isExcluded("references/action-and-motion.md"), false);
});

test("keeps reference regeneration out of the build chain", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  // Committed thumbnail bytes are the release artifact; builds must not
  // re-encode them or require the editable prompt/ source tree.
  assert.doesNotMatch(pkg.scripts["builtin:prepare"], /prepare-builtin-references/);
  assert.match(pkg.scripts["builtin:references"], /prepare-builtin-references/);
});

test("--check exits 1 with a diff summary and leaves the manifest untouched", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-builtin-check-"));
  try {
    const target = path.join(dir, "manifest.json");
    const mutated = structuredClone(committed);
    const index = toolIndexOf(mutated, "moss.lint");
    mutated.entries[0].tools[index].status = "planned";
    fs.writeFileSync(target, `${JSON.stringify(mutated, null, 2)}\n`, "utf8");
    const before = fs.readFileSync(target, "utf8");

    const result = spawnSync(
      process.execPath,
      [SCRIPT, "--check", "--manifest", target],
      { encoding: "utf8" },
    );

    assert.equal(result.status, 1);
    assert.match(result.stderr, /drift/);
    assert.match(result.stderr, new RegExp(`entries\\[0\\]\\.tools\\[${index}\\]\\.status`));
    assert.equal(fs.readFileSync(target, "utf8"), before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
