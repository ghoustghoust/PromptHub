import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SCHEMA_TABLES } from "@prompthub/db";
import DatabaseAdapter from "../../../src/main/database/sqlite";
import {
  SESSION_FLOW_DRAFT_ID,
  deleteSessionFlow,
  getSessionFlow,
  moveSessionFlow,
  saveSessionFlow,
} from "../../../src/main/services/prompt-session-flow-service";

let db: DatabaseAdapter.Database;
beforeEach(() => {
  db = new DatabaseAdapter(":memory:");
  db.exec(SCHEMA_TABLES);
});
afterEach(() => db.close());

const v2 = {
  schemaVersion: 2,
  template: {
    id: "film",
    title: "影视",
    version: 1,
    steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }],
  },
  versions: { a: [{ version: 1, text: "A", createdAt: "2026-12-02T00:00:00.000Z" }] },
};

const v2WithText = (text: string) => ({
  ...v2,
  versions: { a: [{ version: 1, text, createdAt: "2026-12-02T00:00:00.000Z" }] },
});

function flowIds(): string[] {
  const rows = db.all("SELECT id FROM prompt_script_flow ORDER BY id") as Array<{
    id: string;
  }>;
  return rows.map((row) => row.id);
}

function storedRaw(id: string): string | null {
  const row = db.get("SELECT flow_json FROM prompt_script_flow WHERE id = ?", [id]) as
    | { flow_json: string }
    | undefined;
  return row ? row.flow_json : null;
}

function storedJson(id: string): unknown {
  const raw = storedRaw(id);
  return raw === null ? null : JSON.parse(raw);
}

function insertRaw(id: string, json: string): void {
  db.prepare(
    "INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES (?, ?, 1)",
  ).run(id, json);
}

describe("session flow service", () => {
  it("isolates the session draft from the orchestrator draft", () => {
    saveSessionFlow(db, null, v2);
    expect(getSessionFlow(db, null)).toMatchObject({ schemaVersion: 2 });
    expect(flowIds()).toEqual([SESSION_FLOW_DRAFT_ID]);
  });

  it("migrates a legacy four-stage row on read", () => {
    insertRaw(
      "s1",
      JSON.stringify({
        versions: {
          outline: [{ version: 1, text: "O", createdAt: "2026-12-02T00:00:00.000Z" }],
        },
      }),
    );
    expect(getSessionFlow(db, "s1")).toMatchObject({
      schemaVersion: 2,
      template: { id: "legacy-four-stage" },
      versions: { outline: [{ text: "O" }] },
    });
  });

  it("stores a saved session under its raw id, without a prefix", () => {
    saveSessionFlow(db, "session-1", v2);
    expect(flowIds()).toEqual(["session-1"]);
    expect(getSessionFlow(db, "session-1")).toMatchObject({ schemaVersion: 2 });
    expect(getSessionFlow(db, null)).toBeNull();
  });

  it("attaches the draft to a saved session and leaves the draft empty", () => {
    saveSessionFlow(db, null, v2);

    expect(moveSessionFlow(db, "session-2")).toBe(true);

    expect(flowIds()).toEqual(["session-2"]);
    expect(getSessionFlow(db, null)).toBeNull();
    expect(getSessionFlow(db, "session-2")).toMatchObject({ schemaVersion: 2 });
  });

  it("reports false when there is no draft to attach", () => {
    saveSessionFlow(db, "session-2", v2);

    expect(moveSessionFlow(db, "session-3")).toBe(false);
    expect(flowIds()).toEqual(["session-2"]);
  });

  it("refuses to replace a stored flow of an unsupported schema", () => {
    const unsupported = JSON.stringify({ schemaVersion: 3, versions: {} });
    insertRaw("s1", unsupported);

    expect(() => getSessionFlow(db, "s1")).toThrow(/unsupported/i);
    expect(() => saveSessionFlow(db, "s1", v2)).toThrow(/unsupported/i);
    expect(storedJson("s1")).toEqual({ schemaVersion: 3, versions: {} });
  });

  it("treats unparseable stored JSON as an error and never overwrites it", () => {
    insertRaw("s1", "{not json");

    expect(() => getSessionFlow(db, "s1")).toThrow(/valid JSON/i);
    expect(() => saveSessionFlow(db, "s1", v2)).toThrow(/valid JSON/i);
    expect(storedRaw("s1")).toBe("{not json");
  });

  it("distinguishes an absent row from an unreadable one", () => {
    expect(getSessionFlow(db, "missing")).toBeNull();
    expect(saveSessionFlow(db, "missing", v2)).toMatchObject({ schemaVersion: 2 });
  });

  it("refuses to attach when the target already owns a flow", () => {
    saveSessionFlow(db, null, v2WithText("draft"));
    saveSessionFlow(db, "session-3", v2WithText("saved"));

    expect(() => moveSessionFlow(db, "session-3")).toThrow(/already has a flow/i);

    // The conflict must not leave the draft orphaned behind the saved flow.
    expect(flowIds()).toEqual(["session-3", SESSION_FLOW_DRAFT_ID]);
    expect(getSessionFlow(db, null)).toMatchObject({
      versions: { a: [{ text: "draft" }] },
    });
    expect(getSessionFlow(db, "session-3")).toMatchObject({
      versions: { a: [{ text: "saved" }] },
    });
  });

  it("rejects a payload that is not a v2 flow and stores nothing", () => {
    expect(() => saveSessionFlow(db, null, { schemaVersion: 3, versions: {} })).toThrow(
      /v2/i,
    );
    expect(() => saveSessionFlow(db, null, "not a flow")).toThrow(/v2/i);
    expect(flowIds()).toEqual([]);
  });

  it("rejects reserved and malformed session ids", () => {
    for (const id of ["draft", "default", SESSION_FLOW_DRAFT_ID]) {
      expect(() => saveSessionFlow(db, id, v2)).toThrow(/reserved/i);
      expect(() => getSessionFlow(db, id)).toThrow(/reserved/i);
      expect(() => moveSessionFlow(db, id)).toThrow(/reserved/i);
      expect(() => deleteSessionFlow(db, id)).toThrow(/reserved/i);
    }
    expect(() => saveSessionFlow(db, "   ", v2)).toThrow(/session id/i);
    expect(() => saveSessionFlow(db, "bad id!", v2)).toThrow(/invalid/i);
    expect(() => deleteSessionFlow(db, "bad id!")).toThrow(/invalid/i);
    expect(flowIds()).toEqual([]);
  });

  it("deletes an unreadable stored row only through the explicit reset", () => {
    insertRaw("s1", "{not json");

    // Every normal path keeps refusing the row so no write destroys it.
    expect(() => getSessionFlow(db, "s1")).toThrow(/valid JSON/i);
    expect(() => saveSessionFlow(db, "s1", v2)).toThrow(/valid JSON/i);
    expect(storedRaw("s1")).toBe("{not json");

    expect(deleteSessionFlow(db, "s1")).toBe(true);
    expect(storedRaw("s1")).toBeNull();
    expect(getSessionFlow(db, "s1")).toBeNull();

    // A second reset finds nothing to remove and reports it.
    expect(deleteSessionFlow(db, "s1")).toBe(false);
  });

  it("deletes the unsaved-session draft row without touching other owners", () => {
    saveSessionFlow(db, null, v2);
    insertRaw("draft", JSON.stringify({ schemaVersion: 2 }));

    expect(deleteSessionFlow(db, null)).toBe(true);
    expect(flowIds()).toEqual(["draft"]);
  });
});
