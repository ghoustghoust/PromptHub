import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PromptKnowledgeDB,
  SCHEMA_TABLES,
  migratePromptKnowledge,
} from "@prompthub/db";
import type {
  PromptKnowledgeModule,
  PromptKnowledgePack,
} from "@prompthub/shared/types";
import DatabaseAdapter from "../../../src/main/database/sqlite";
import { readSessionFlowTemplate } from "../../../src/main/services/session-flow-template-service";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function makeSkillRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompt-flow-skill-"));
  roots.push(root);
  fs.writeFileSync(path.join(root, "SKILL.md"), "---\nname: demo\n---\n");
  return root;
}

function pack(root: string): PromptKnowledgePack {
  return {
    id: "demo-pack",
    name: "Demo Skill",
    kind: "skill",
    sourcePath: root,
    sourceHash: "hash",
    version: "1.0.0",
    status: "ready",
    createdAt: 1,
    updatedAt: 1,
  };
}

function module(): PromptKnowledgeModule {
  return {
    id: "module-skill",
    packId: "demo-pack",
    moduleKey: "SKILL.md",
    title: "SKILL",
    category: "knowledge",
    priority: "P0",
    role: "knowledge",
    contractGroups: [],
    layer: "P",
    triggers: [],
    dependsOn: [],
    content: "demo",
    contentHash: "hash",
    tokens: 1,
    ord: 0,
  };
}

function createKnowledge(root: string): {
  db: DatabaseAdapter.Database;
  knowledge: PromptKnowledgeDB;
} {
  const db = new DatabaseAdapter(":memory:");
  db.exec(SCHEMA_TABLES);
  migratePromptKnowledge(db);
  const knowledge = new PromptKnowledgeDB(db);
  knowledge.createPack(pack(root), [module()]);
  return { db, knowledge };
}

describe("readSessionFlowTemplate", () => {
  it("reads and validates flow.json from the skill directory", () => {
    const root = makeSkillRoot();
    fs.writeFileSync(
      path.join(root, "flow.json"),
      JSON.stringify({
        id: "demo-flow",
        title: "Demo",
        version: 1,
        steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }],
      }),
    );
    const { db, knowledge } = createKnowledge(root);
    expect(readSessionFlowTemplate(knowledge, "demo-pack")).toMatchObject({
      id: "demo-flow",
    });
    db.close();
  });

  it("returns null when flow.json is absent and rejects invalid JSON", () => {
    const root = makeSkillRoot();
    const first = createKnowledge(root);
    expect(readSessionFlowTemplate(first.knowledge, "demo-pack")).toBeNull();
    first.db.close();

    fs.writeFileSync(path.join(root, "flow.json"), "{not json");
    const second = createKnowledge(root);
    expect(() => readSessionFlowTemplate(second.knowledge, "demo-pack")).toThrow(/JSON/i);
    second.db.close();
  });

  it("rejects an invalid template with the pack id and the offending field", () => {
    const root = makeSkillRoot();
    fs.writeFileSync(
      path.join(root, "flow.json"),
      JSON.stringify({ id: "demo-flow", title: "Demo", version: 1, steps: [] }),
    );
    const { db, knowledge } = createKnowledge(root);
    expect(() => readSessionFlowTemplate(knowledge, "demo-pack")).toThrow(/demo-pack/);
    expect(() => readSessionFlowTemplate(knowledge, "demo-pack")).toThrow(/step/i);
    db.close();
  });
});