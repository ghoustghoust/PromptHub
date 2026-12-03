import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BuiltinContentDB,
  DatabaseAdapter,
  migrateBuiltinContent,
  migratePromptKnowledge,
  migratePromptSessions,
  PromptKnowledgeDB,
} from "@prompthub/db";
import type { PromptKnowledgePack } from "@prompthub/shared/types";
import {
  hashDirectory,
  seedBuiltinContent,
} from "../../../src/main/services/builtin-content-service";

let root: string;
let resources: string;
let skills: string;
let database: DatabaseAdapter.Database;

const skillBody = (section: string): string =>
  `---\nname: demo\ndescription: Demo skill\n---\n# Demo\n## ${section}\nBody for ${section}.\n## Second\nBody for second.\n`;

function writeSource(body = skillBody("First")): void {
  const source = path.join(resources, "skills", "demo");
  fs.mkdirSync(path.join(source, "references"), { recursive: true });
  fs.writeFileSync(path.join(source, "SKILL.md"), body, "utf8");
  fs.writeFileSync(path.join(source, "references", "notes.md"), "Notes.\n", "utf8");
}

function writeManifest(overrides: { version?: string; sourceHash?: string } = {}): void {
  const source = path.join(resources, "skills", "demo");
  fs.writeFileSync(
    path.join(resources, "manifest.json"),
    JSON.stringify({
      manifestVersion: 1,
      generatedAt: "2026-12-01",
      entries: [
        {
          key: "demo",
          kind: "skill",
          slug: "demo",
          version: overrides.version ?? "1.0.0",
          source: "skills/demo",
          sourceHash: overrides.sourceHash ?? hashDirectory(source),
          packName: "Demo Skill",
        },
      ],
    }),
    "utf8",
  );
}

function seed(): ReturnType<typeof seedBuiltinContent> {
  return seedBuiltinContent(database, { resourcesPath: resources, skillsPath: skills });
}

function packs(): PromptKnowledgePack[] {
  return new PromptKnowledgeDB(database).listPacks();
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-builtin-"));
  resources = path.join(root, "resources");
  skills = path.join(root, "profile", "skills");
  fs.mkdirSync(path.join(resources, "skills", "demo"), { recursive: true });
  writeSource();
  writeManifest();
  database = new DatabaseAdapter(":memory:");
  migratePromptKnowledge(database);
  migratePromptSessions(database);
  migrateBuiltinContent(database);
});

afterEach(() => {
  database.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("built-in content seeding", () => {
  it("copies the package and registers one stable skill pack", () => {
    const result = seed();
    expect(result.errors).toEqual([]);
    expect(result.entries[0]).toMatchObject({ key: "demo", copied: true, packId: "builtin-demo" });

    const target = path.join(skills, "builtin", "demo");
    expect(fs.existsSync(path.join(target, "SKILL.md"))).toBe(true);
    expect(packs()).toHaveLength(1);
    expect(packs()[0]).toMatchObject({ id: "builtin-demo", name: "Demo Skill", sourcePath: target });
    expect(new BuiltinContentDB(database).get("demo")?.targetHash).toBe(hashDirectory(target));
  });

  it("is idempotent across launches", () => {
    seed();
    const second = seed();
    expect(second.entries[0]?.copied).toBe(false);
    expect(packs()).toHaveLength(1);
    expect(new BuiltinContentDB(database).list()).toHaveLength(1);
  });

  it("treats an identical pre-copied package as app-owned", () => {
    const source = path.join(resources, "skills", "demo");
    const target = path.join(skills, "builtin", "demo");
    fs.cpSync(source, target, { recursive: true });

    const result = seed();
    expect(result.entries[0]?.copied).toBe(false);
    expect(result.entries[0]?.skipped).toMatch(/identical/);
    const install = new BuiltinContentDB(database).get("demo");
    expect(install?.targetHash).not.toBe("");

    writeSource(skillBody("Updated"));
    writeManifest({ version: "1.1.0" });
    const updated = seed();
    expect(updated.entries[0]?.copied).toBe(true);
    expect(fs.readFileSync(path.join(target, "SKILL.md"), "utf8")).toContain("Updated");
  });

  it("ignores cache directories at any depth when hashing and copying", () => {
    const source = path.join(resources, "skills", "demo");
    const baseline = hashDirectory(source);
    const scripts = path.join(source, "scripts");
    fs.mkdirSync(path.join(scripts, ".lexicon"), { recursive: true });
    fs.writeFileSync(path.join(scripts, ".lexicon", "corpus.json"), "{}", "utf8");
    fs.mkdirSync(path.join(scripts, "__pycache__"), { recursive: true });
    fs.writeFileSync(path.join(scripts, "__pycache__", "fetch.pyc"), "bytecode", "utf8");

    expect(hashDirectory(source)).toBe(baseline);

    seed();
    const target = path.join(skills, "builtin", "demo");
    expect(fs.existsSync(path.join(target, "scripts", ".lexicon"))).toBe(false);
    expect(fs.existsSync(path.join(target, "scripts", "__pycache__"))).toBe(false);
  });

  it("keeps a user-modified copy and marks it user-owned", () => {
    seed();
    const target = path.join(skills, "builtin", "demo", "SKILL.md");
    fs.writeFileSync(target, "user edit\n", "utf8");
    writeSource(skillBody("Updated"));
    writeManifest({ version: "1.1.0" });

    const result = seed();
    expect(result.entries[0]?.skipped).toMatch(/user-modified/);
    expect(fs.readFileSync(target, "utf8")).toBe("user edit\n");
    const install = new BuiltinContentDB(database).get("demo");
    expect(install?.targetHash).toBe("");
    expect(install?.version).toBe("1.1.0");
    expect(packs()).toHaveLength(1);
  });

  it("reuses a legacy pack id so saved sessions keep resolving", () => {
    const knowledge = new PromptKnowledgeDB(database);
    knowledge.createPack(
      {
        id: "legacy-demo",
        name: "Demo Skill",
        kind: "skill",
        sourcePath: path.join(root, "legacy", "demo"),
        sourceHash: "legacy",
        status: "ready",
        createdAt: 1,
        updatedAt: 1,
      },
      [],
    );
    database
      .prepare(
        `INSERT INTO prompt_sessions (
           id, title, skill_pack_id, llm_model_id, message_count,
           messages_json, materials_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("s1", "Session", "legacy-demo", "model", 0, "[]", "{}", 1, 1);

    const result = seed();
    expect(result.entries[0]?.packId).toBe("legacy-demo");
    expect(packs()).toHaveLength(1);
    expect(packs()[0]?.id).toBe("legacy-demo");
    const session = database
      .prepare("SELECT skill_pack_id FROM prompt_sessions WHERE id = ?")
      .get("s1") as { skill_pack_id: string };
    expect(session.skill_pack_id).toBe("legacy-demo");
  });
});