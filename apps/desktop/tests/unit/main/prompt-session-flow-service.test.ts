import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPromptFlow, parsePromptFlowTemplate } from "@prompthub/core";
import { SCHEMA_TABLES } from "@prompthub/db";
import type { PromptFlowTemplate } from "@prompthub/shared/types";
import DatabaseAdapter from "../../../src/main/database/sqlite";
import {
  SESSION_FLOW_DRAFT_ID,
  SessionFlowOwnerConflictError,
  bindSessionFlowOwner,
  deleteSessionFlow,
  getSessionFlow,
  moveSessionFlow,
  saveSessionFlow,
  transferSessionFlowOwner,
} from "../../../src/main/services/prompt-session-flow-service";

let db: DatabaseAdapter.Database;
beforeEach(() => {
  db = new DatabaseAdapter(":memory:");
  db.exec(SCHEMA_TABLES);
  const insert = db.prepare(
    `INSERT INTO prompt_sessions (
       id, title, skill_pack_id, llm_model_id, message_count,
       messages_json, materials_json, created_at, updated_at
     ) VALUES (?, 'Session', 'skill', 'model', 0, '[]', '{}', 1, 1)`,
  );
  for (const id of ["s1", "session-1", "session-2", "session-3"]) insert.run(id);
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

const template: PromptFlowTemplate = {
  id: "film",
  title: "影视",
  version: 1,
  steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }],
};

const paramTemplate = parsePromptFlowTemplate({
  id: "film-params",
  title: "影视参数",
  version: 1,
  steps: [
    { id: "a", title: "A", kind: "text", dependsOn: [] },
    {
      id: "unit",
      title: "单元",
      kind: "unit",
      dependsOn: ["a"],
      params: { dialogue: "required", imageMode: "first-frame", shotCount: 3 },
    },
  ],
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

  it("refuses to store a flow under a missing saved session", () => {
    expect(() => saveSessionFlow(db, "missing-session", v2)).toThrow(/does not exist/i);
    expect(getSessionFlow(db, "missing-session")).toBeNull();
  });

  it("keeps Skill-declared step params through save and read", () => {
    saveSessionFlow(db, null, createPromptFlow(paramTemplate, "skill-a"));

    const stored = getSessionFlow(db, null);

    expect(stored?.template.steps.find((step) => step.id === "unit")?.params).toEqual({
      dialogue: "required",
      imageMode: "first-frame",
      shotCount: 3,
    });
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
    expect(() => saveSessionFlow(db, "missing", v2)).toThrow(/does not exist/i);
    expect(getSessionFlow(db, "missing")).toBeNull();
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

describe("session flow ownership", () => {
  it("preserves the flow owner through save and read", () => {
    saveSessionFlow(db, null, createPromptFlow(template, "skill-a"));

    expect(getSessionFlow(db, null)?.ownerSkillId).toBe("skill-a");
    expect(storedJson(SESSION_FLOW_DRAFT_ID)).toMatchObject({ ownerSkillId: "skill-a" });
  });

  it("never stores a null owner and omits an absent one", () => {
    expect(() => saveSessionFlow(db, null, { ...v2, ownerSkillId: null })).toThrow(
      /ownerSkillId/,
    );
    expect(flowIds()).toEqual([]);

    saveSessionFlow(db, null, createPromptFlow(template));
    expect(storedJson(SESSION_FLOW_DRAFT_ID)).not.toHaveProperty("ownerSkillId");
  });

  it("refuses to move a draft owned by another skill", () => {
    saveSessionFlow(db, null, createPromptFlow(template, "skill-a"));

    expect(() => moveSessionFlow(db, "s1", "skill-b")).toThrow(/skill-a/);
    // The renderer names this failure from its typed code, not its message.
    expect(() => moveSessionFlow(db, "s1", "skill-b")).toThrow(
      SessionFlowOwnerConflictError,
    );

    // Neither row moves or changes: the draft stays owned by the other Skill.
    expect(getSessionFlow(db, "s1")).toBeNull();
    expect(getSessionFlow(db, null)?.ownerSkillId).toBe("skill-a");
    expect(flowIds()).toEqual([SESSION_FLOW_DRAFT_ID]);
  });

  it("moves a draft owned by the expected skill", () => {
    saveSessionFlow(db, null, createPromptFlow(template, "skill-a"));

    expect(moveSessionFlow(db, "s1", "skill-a")).toBe(true);

    expect(getSessionFlow(db, "s1")?.ownerSkillId).toBe("skill-a");
    expect(getSessionFlow(db, null)).toBeNull();
  });

  it("binds a legacy ownerless draft before attach", () => {
    saveSessionFlow(db, null, createPromptFlow(template));

    expect(moveSessionFlow(db, "s1", "skill-a")).toBe(true);

    expect(getSessionFlow(db, "s1")?.ownerSkillId).toBe("skill-a");
    expect(storedJson("s1")).toMatchObject({ ownerSkillId: "skill-a" });
  });

  it("leaves a legacy four-stage draft unbound when it moves", () => {
    saveSessionFlow(db, null, { versions: {} });
    expect(getSessionFlow(db, null)?.template.id).toBe("legacy-four-stage");

    expect(moveSessionFlow(db, "s1", "skill-a")).toBe(true);

    expect(getSessionFlow(db, "s1")?.ownerSkillId).toBeUndefined();
  });

  it("refuses to bind or move when the target already owns a flow", () => {
    saveSessionFlow(db, "s1", v2WithText("saved"));
    saveSessionFlow(db, null, createPromptFlow(template));

    expect(() => moveSessionFlow(db, "s1", "skill-a")).toThrow(/already has a flow/);

    // The failed attach must not leave a partial binding behind on the draft.
    expect(getSessionFlow(db, null)?.ownerSkillId).toBeUndefined();
    expect(getSessionFlow(db, "s1")).toMatchObject({ versions: { a: [{ text: "saved" }] } });
  });

  it("refuses to attach a draft it cannot read as a flow", () => {
    insertRaw(SESSION_FLOW_DRAFT_ID, "{not json");

    expect(() => moveSessionFlow(db, "s1", "skill-a")).toThrow(/valid JSON/);
    expect(storedRaw(SESSION_FLOW_DRAFT_ID)).toBe("{not json");
    expect(getSessionFlow(db, "s1")).toBeNull();
  });

  it("rejects a supplied blank expected owner instead of attaching bare", () => {
    saveSessionFlow(db, null, createPromptFlow(template));

    // A blank owner is a caller mistake, not "no expectation": the bare form
    // omits the argument, so this must not become an unowned attach.
    expect(() => moveSessionFlow(db, "s1", "   ")).toThrow(/ownerSkillId/);
    expect(getSessionFlow(db, "s1")).toBeNull();
    expect(getSessionFlow(db, null)?.ownerSkillId).toBeUndefined();
    expect(flowIds()).toEqual([SESSION_FLOW_DRAFT_ID]);
  });
});

describe("session flow owner binding", () => {
  it("binds an ownerless flow to the chosen skill", () => {
    saveSessionFlow(db, "s1", createPromptFlow(template));

    const bound = bindSessionFlowOwner(db, "s1", " skill-a ");

    expect(bound.ownerSkillId).toBe("skill-a");
    expect(getSessionFlow(db, "s1")?.ownerSkillId).toBe("skill-a");
    expect(storedJson("s1")).toMatchObject({ ownerSkillId: "skill-a" });
    expect(flowIds()).toEqual(["s1"]);
  });

  it("transfers an owned flow without dropping its history", () => {
    const flow = createPromptFlow(template, "skill-a");
    flow.versions[template.steps[0].id] = [{
      version: 1,
      text: "Step one",
      createdAt: new Date(0).toISOString(),
    }];
    saveSessionFlow(db, "s1", flow);

    const transferred = transferSessionFlowOwner(db, "s1", "skill-b", "skill-a");
    expect(transferred.ownerSkillId).toBe("skill-b");
    expect(transferred.versions[template.steps[0].id]?.[0]?.text).toBe("Step one");
    expect(getSessionFlow(db, "s1")?.ownerSkillId).toBe("skill-b");
  });

  it("refuses a transfer when the expected owner is stale", () => {
    saveSessionFlow(db, "s1", createPromptFlow(template, "skill-a"));
    expect(() =>
      transferSessionFlowOwner(db, "s1", "skill-b", "skill-old"),
    ).toThrow(/owner changed/i);
    expect(getSessionFlow(db, "s1")?.ownerSkillId).toBe("skill-a");
  });

  it("binds the unsaved-session draft when the id is null", () => {
    saveSessionFlow(db, null, createPromptFlow(template));

    expect(bindSessionFlowOwner(db, null, "skill-a").ownerSkillId).toBe("skill-a");
    expect(getSessionFlow(db, null)?.ownerSkillId).toBe("skill-a");
  });

  it("accepts rebinding to the same owner", () => {
    saveSessionFlow(db, "s1", createPromptFlow(template, "skill-a"));

    expect(bindSessionFlowOwner(db, "s1", "skill-a").ownerSkillId).toBe("skill-a");
    expect(getSessionFlow(db, "s1")?.ownerSkillId).toBe("skill-a");
  });

  it("refuses to rebind a flow owned by another skill", () => {
    saveSessionFlow(db, "s1", createPromptFlow(template, "skill-a"));

    expect(() => bindSessionFlowOwner(db, "s1", "skill-b")).toThrow(/skill-a/);
    expect(() => bindSessionFlowOwner(db, "s1", "skill-b")).toThrow(
      SessionFlowOwnerConflictError,
    );
    expect(getSessionFlow(db, "s1")?.ownerSkillId).toBe("skill-a");
  });

  it("binds a legacy four-stage flow on explicit request", () => {
    // The owner-required gate exempts legacy flows from prompts, but a user who
    // names a Skill for one makes a valid choice that is stored like any bind.
    saveSessionFlow(db, "s1", { versions: {} });
    expect(getSessionFlow(db, "s1")?.template.id).toBe("legacy-four-stage");

    const bound = bindSessionFlowOwner(db, "s1", "skill-a");

    expect(bound.template.id).toBe("legacy-four-stage");
    expect(bound.ownerSkillId).toBe("skill-a");
    expect(getSessionFlow(db, "s1")?.ownerSkillId).toBe("skill-a");
  });

  it("rejects a blank skill id and a missing flow", () => {
    expect(() => bindSessionFlowOwner(db, "missing", "skill-a")).toThrow(/not found/i);

    saveSessionFlow(db, "s1", createPromptFlow(template));
    expect(() => bindSessionFlowOwner(db, "s1", "   ")).toThrow(/Skill id/);
    expect(getSessionFlow(db, "s1")?.ownerSkillId).toBeUndefined();
  });

  it("refuses to bind a flow it cannot read", () => {
    insertRaw("s1", "{not json");

    expect(() => bindSessionFlowOwner(db, "s1", "skill-a")).toThrow(/valid JSON/);
    expect(storedRaw("s1")).toBe("{not json");
  });
});
