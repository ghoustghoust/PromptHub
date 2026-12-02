import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PromptKnowledgeDB,
  SCHEMA_TABLES,
  migratePromptKnowledge,
} from "@prompthub/db";
import { PromptFlowTemplateError } from "@prompthub/core";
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

/** Captures the thrown value so a test can assert on type, message, and cause. */
function thrownBy(operation: () => unknown): Error {
  try {
    operation();
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("Expected the operation to throw");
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

  it("returns null when flow.json is absent", () => {
    const root = makeSkillRoot();
    const { db, knowledge } = createKnowledge(root);
    expect(readSessionFlowTemplate(knowledge, "demo-pack")).toBeNull();
    db.close();
  });

  it("rejects invalid JSON and keeps the parser error as the cause", () => {
    const root = makeSkillRoot();
    fs.writeFileSync(path.join(root, "flow.json"), "{not json");
    const { db, knowledge } = createKnowledge(root);
    const error = thrownBy(() => readSessionFlowTemplate(knowledge, "demo-pack"));
    expect(error.message).toMatch(/JSON/i);
    expect(error.message).toContain("demo-pack");
    expect(error.cause).toBeInstanceOf(SyntaxError);
    db.close();
  });

  it("rejects an invalid template at field level and keeps the parser cause", () => {
    const root = makeSkillRoot();
    fs.writeFileSync(
      path.join(root, "flow.json"),
      JSON.stringify({
        id: "demo-flow",
        title: "Demo",
        version: 1,
        steps: [{ id: "a", title: "A", kind: "image", dependsOn: [] }],
      }),
    );
    const { db, knowledge } = createKnowledge(root);
    const error = thrownBy(() => readSessionFlowTemplate(knowledge, "demo-pack"));
    expect(error).toBeInstanceOf(PromptFlowTemplateError);
    expect(error.message).toContain("demo-pack");
    expect(error.message).toContain("Flow step a kind is invalid");
    expect(error.cause).toMatchObject({ message: "Flow step a kind is invalid" });
    db.close();
  });

  it("throws when the pack no longer exists instead of reporting no flow", () => {
    const root = makeSkillRoot();
    const { db, knowledge } = createKnowledge(root);
    expect(() => readSessionFlowTemplate(knowledge, "missing-pack")).toThrow(
      /Skill pack was not found: missing-pack/,
    );
    db.close();
  });

  it("throws when flow.json exists but is not a readable file", () => {
    const root = makeSkillRoot();
    fs.mkdirSync(path.join(root, "flow.json"));
    const { db, knowledge } = createKnowledge(root);
    const error = thrownBy(() => readSessionFlowTemplate(knowledge, "demo-pack"));
    expect(error.message).toMatch(/not a file: flow\.json/);
    db.close();
  });
});
