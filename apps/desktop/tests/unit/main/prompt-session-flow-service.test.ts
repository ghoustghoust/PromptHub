import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SCHEMA_TABLES } from "@prompthub/db";
import DatabaseAdapter from "../../../src/main/database/sqlite";
import {
  SESSION_FLOW_DRAFT_ID,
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

function flowIds(): string[] {
  const rows = db.all("SELECT id FROM prompt_script_flow ORDER BY id") as Array<{
    id: string;
  }>;
  return rows.map((row) => row.id);
}

function storedJson(id: string): unknown {
  const row = db.get("SELECT flow_json FROM prompt_script_flow WHERE id = ?", [id]) as
    | { flow_json: string }
    | undefined;
  return row ? JSON.parse(row.flow_json) : null;
}

describe("session flow service", () => {
  it("isolates the session draft from the orchestrator draft", () => {
    saveSessionFlow(db, null, v2);
    expect(getSessionFlow(db, null)).toMatchObject({ schemaVersion: 2 });
    expect(flowIds()).toEqual([SESSION_FLOW_DRAFT_ID]);
  });

  it("migrates a legacy four-stage row on read", () => {
    db.prepare(
      "INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES (?, ?, 1)",
    ).run(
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

    moveSessionFlow(db, "session-2");

    expect(flowIds()).toEqual(["session-2"]);
    expect(getSessionFlow(db, null)).toBeNull();
    expect(getSessionFlow(db, "session-2")).toMatchObject({ schemaVersion: 2 });
  });

  it("refuses to replace a stored flow of an unsupported schema", () => {
    const unsupported = JSON.stringify({ schemaVersion: 3, versions: {} });
    db.prepare(
      "INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES (?, ?, 1)",
    ).run("s1", unsupported);

    expect(() => getSessionFlow(db, "s1")).toThrow(/unsupported/i);
    // The row is still there, so a later save cannot silently destroy it.
    expect(storedJson("s1")).toEqual({ schemaVersion: 3, versions: {} });
  });

  it("rejects a payload that is not a v2 flow and stores nothing", () => {
    expect(() => saveSessionFlow(db, null, { schemaVersion: 3, versions: {} })).toThrow(
      /v2/i,
    );
    expect(() => saveSessionFlow(db, null, "not a flow")).toThrow(/v2/i);
    expect(flowIds()).toEqual([]);
  });
});