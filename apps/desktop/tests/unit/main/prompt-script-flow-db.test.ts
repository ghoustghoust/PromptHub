import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  closeDatabase,
  initDatabase,
  migratePromptScriptFlow,
  PromptScriptFlowDB,
} from "@prompthub/db";
import DatabaseAdapter from "../../../src/main/database/sqlite";

let db: DatabaseAdapter.Database;

beforeEach(() => {
  db = new DatabaseAdapter(":memory:");
});
afterEach(() => db.close());

const flow = (text: string) => ({
  versions: { outline: [{ version: 1, text, createdAt: "2026-12-02T00:00:00.000Z" }] },
});

describe("PromptScriptFlowDB ownership", () => {
  it("migrates the legacy default row to draft once", () => {
    migratePromptScriptFlow(db);
    db.prepare(
      "INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES ('default', ?, 1)",
    ).run(JSON.stringify(flow("legacy")));
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    expect(store.get()).toMatchObject({ versions: { outline: [{ text: "legacy" }] } });
    const rows = db.all("SELECT id FROM prompt_script_flow ORDER BY id") as Array<{ id: string }>;
    expect(rows).toEqual([{ id: "draft" }]);
  });

  it("keeps flows isolated per session id", () => {
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    store.save(flow("draft"), "draft");
    store.save(flow("session-a"), "session-a");
    expect(store.get("draft")).toMatchObject({ versions: { outline: [{ text: "draft" }] } });
    expect(store.get("session-a")).toMatchObject({
      versions: { outline: [{ text: "session-a" }] },
    });
  });

  it("moves draft into a session and refuses to overwrite an existing target", () => {
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    store.save(flow("draft"), "draft");
    expect(store.move("draft", "session-a")).toBe(true);
    expect(store.get("draft")).toBeNull();
    expect(store.get("session-a")).toMatchObject({ versions: { outline: [{ text: "draft" }] } });

    store.save(flow("new-draft"), "draft");
    expect(store.move("draft", "session-a")).toBe(false);
    expect(store.get("draft")).toMatchObject({ versions: { outline: [{ text: "new-draft" }] } });
    expect(store.get("session-a")).toMatchObject({ versions: { outline: [{ text: "draft" }] } });
  });

  it("deletes one flow and rejects unsafe ids", () => {
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    store.save(flow("draft"), "draft");
    expect(store.delete("draft")).toBe(true);
    expect(store.get("draft")).toBeNull();
    expect(() => store.get("bad\0id")).toThrow(/flow id/i);
    expect(() => store.save(flow("x"), "../escape")).toThrow(/flow id/i);
  });
});

describe("legacy flow upgrade through database initialization", () => {
  let root: string;

  afterEach(() => {
    closeDatabase();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  it("renames the legacy default row to draft on startup", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-script-flow-"));
    const file = path.join(root, "prompthub.db");
    let database = initDatabase(file);
    database
      .prepare("INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES ('default', ?, 1)")
      .run(JSON.stringify(flow("legacy")));
    closeDatabase();

    database = initDatabase(file);
    expect(new PromptScriptFlowDB(database).get()).toMatchObject({
      versions: { outline: [{ text: "legacy" }] },
    });
    expect(database.all("SELECT id FROM prompt_script_flow")).toEqual([{ id: "draft" }]);
  });

  it("keeps both rows when a draft row already exists", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-script-flow-"));
    const file = path.join(root, "prompthub.db");
    let database = initDatabase(file);
    database
      .prepare("INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES ('default', ?, 1)")
      .run(JSON.stringify(flow("legacy")));
    database
      .prepare("INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES ('draft', ?, 2)")
      .run(JSON.stringify(flow("current")));
    closeDatabase();

    database = initDatabase(file);
    const store = new PromptScriptFlowDB(database);
    expect(store.get()).toMatchObject({ versions: { outline: [{ text: "current" }] } });
    expect(store.get("default")).toMatchObject({ versions: { outline: [{ text: "legacy" }] } });
  });
});