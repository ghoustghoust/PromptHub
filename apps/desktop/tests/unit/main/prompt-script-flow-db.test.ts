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

  it("removes session flows whose session no longer exists", () => {
    migratePromptScriptFlow(db);
    db.exec("CREATE TABLE prompt_sessions (id TEXT PRIMARY KEY)");
    db.prepare("INSERT INTO prompt_sessions (id) VALUES (?)").run("session-live");
    const store = new PromptScriptFlowDB(db);
    store.save(flow("draft"), "draft");
    store.save(flow("session-draft"), "session-draft");
    store.save(flow("live"), "session-live");
    store.save(flow("orphan"), "session-orphan");
    expect(store.deleteOrphanSessionFlows()).toBe(1);
    expect(store.get("draft")).not.toBeNull();
    expect(store.get("session-draft")).not.toBeNull();
    expect(store.get("session-live")).not.toBeNull();
    expect(store.get("session-orphan")).toBeNull();
    expect(store.deleteOrphanSessionFlows()).toBe(0);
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

  it("returns false when the source row is missing", () => {
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    store.save(flow("session-a"), "session-a");
    expect(store.move("draft", "session-b")).toBe(false);
    expect(store.get("session-b")).toBeNull();
    expect(store.get("session-a")).toMatchObject({ versions: { outline: [{ text: "session-a" }] } });
  });

  it("returns false when a flow is moved onto its own id", () => {
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    store.save(flow("draft"), "draft");
    expect(store.move("draft", "draft")).toBe(false);
    expect(store.get("draft")).toMatchObject({ versions: { outline: [{ text: "draft" }] } });
    expect(db.all("SELECT id FROM prompt_script_flow")).toEqual([{ id: "draft" }]);
  });

  it("reports absent, corrupt and stored rows separately", () => {
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    expect(store.readStored("session-a")).toEqual({ state: "absent" });

    db.prepare(
      "INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES ('session-a', '{not json', 1)",
    ).run();
    expect(store.readStored("session-a")).toEqual({ state: "corrupt" });
    // The v1 read keeps treating an unparseable row as empty.
    expect(store.get("session-a")).toBeNull();

    store.save(flow("stored"), "session-b");
    expect(store.readStored("session-b")).toEqual({
      state: "stored",
      value: flow("stored"),
    });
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

  it("rejects non-string ids instead of coercing them", () => {
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    store.save(flow("draft"), "draft");
    // Every value below would pass SCRIPT_FLOW_ID_PATTERN after RegExp string coercion,
    // so the guard must check the type before testing the pattern.
    const coercible = [42, true, ["draft"], { toString: () => "draft" }, null];
    for (const bad of coercible) {
      const id = bad as unknown as string;
      expect(() => store.get(id)).toThrow(/flow id/i);
      expect(() => store.save(flow("x"), id)).toThrow(/flow id/i);
      expect(() => store.delete(id)).toThrow(/flow id/i);
      expect(() => store.move(id, "session-a")).toThrow(/flow id/i);
      expect(() => store.move("draft", id)).toThrow(/flow id/i);
    }
    expect(store.get("draft")).toMatchObject({ versions: { outline: [{ text: "draft" }] } });
    expect(db.all("SELECT id FROM prompt_script_flow")).toEqual([{ id: "draft" }]);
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
