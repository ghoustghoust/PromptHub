import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCHEMA_TABLES } from "@prompthub/db";
import { FLOW_OWNER_CONFLICT_CODE } from "@prompthub/shared/constants/prompt-script-flow";
import DatabaseAdapter from "../../../src/main/database/sqlite";

const handleMock = vi.fn();

vi.mock("electron", () => ({ ipcMain: { handle: handleMock } }));
vi.mock("@prompthub/core", () => ({
  coreAIConfigService: { read: () => ({ models: [], modelRouteDefaults: {} }) },
  OpenAiCompatiblePromptLlm: class {
    complete(): Promise<string> {
      return Promise.resolve("");
    }
  },
  // Migration rules are covered by the core and service tests; this stub keeps
  // only the v2 shape check the handlers rely on.
  migrateLegacyScriptFlow: (value: unknown) => {
    if (!value || typeof value !== "object" || !("schemaVersion" in value)) {
      return null;
    }
    return value.schemaVersion === 2 ? value : null;
  },
  // Ownership rules are covered by the core and service tests; these stubs keep
  // only the wire behavior the handlers and storage exercise.
  bindPromptFlowOwner: (flow: Record<string, unknown>, skillId: string) => ({
    ...flow,
    ownerSkillId: skillId.trim(),
  }),
  flowNeedsOwnerBinding: (flow: { template?: { id?: string }; ownerSkillId?: string }) =>
    flow.template?.id !== "legacy-four-stage" &&
    (flow.ownerSkillId === undefined || flow.ownerSkillId.trim().length === 0),
}));

type Handler = (event: unknown, input: unknown) => Promise<unknown>;

const handlers = new Map<string, Handler>();
let db: DatabaseAdapter.Database;
let channels: typeof import("@prompthub/shared/constants/ipc-channels").IPC_CHANNELS;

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

async function invoke<T>(channel: string, input?: unknown): Promise<T> {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`No handler registered for ${channel}`);
  // Test-only widening: the mocked handler resolves the real reply envelope.
  return (await handler({}, input)) as T;
}

function flowIds(): string[] {
  const rows = db.all("SELECT id FROM prompt_script_flow ORDER BY id") as Array<{
    id: string;
  }>;
  return rows.map((row) => row.id);
}

beforeEach(async () => {
  handleMock.mockReset();
  handlers.clear();
  handleMock.mockImplementation((channel: string, handler: Handler) => {
    handlers.set(channel, handler);
  });
  db = new DatabaseAdapter(":memory:");
  db.exec(SCHEMA_TABLES);
  const [{ registerPromptSessionIPC }, sharedChannels] = await Promise.all([
    import("../../../src/main/ipc/prompt-session.ipc"),
    import("@prompthub/shared/constants/ipc-channels"),
  ]);
  channels = sharedChannels.IPC_CHANNELS;
  registerPromptSessionIPC(db);
});

afterEach(() => db.close());

describe("session flow IPC", () => {
  it("saves and reads the draft flow through the reply envelope", async () => {
    const saved = await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: v2 });
    expect(saved).toMatchObject({ ok: true, data: { schemaVersion: 2 } });

    const read = await invoke(channels.PROMPT_SESSION_FLOW_GET, null);
    expect(read).toMatchObject({ ok: true, data: { schemaVersion: 2 } });
    expect(flowIds()).toEqual(["session-draft"]);
  });

  it("returns structured errors for malformed flow requests", async () => {
    expect(await invoke(channels.PROMPT_SESSION_FLOW_SAVE, {})).toMatchObject({
      ok: false,
      error: { message: /payload is required/ },
    });
    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: "not a flow" }),
    ).toMatchObject({ ok: false, error: { message: /v2/ } });
    expect(await invoke(channels.PROMPT_SESSION_FLOW_GET, 42)).toMatchObject({
      ok: false,
      error: { message: /string or null/ },
    });
    expect(flowIds()).toEqual([]);
  });

  it("attaches the draft to a saved session and rejects a blank id", async () => {
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: v2 });

    expect(await invoke(channels.PROMPT_SESSION_FLOW_ATTACH, "   ")).toMatchObject({
      ok: false,
      error: { message: /session id/ },
    });
    expect(await invoke(channels.PROMPT_SESSION_FLOW_ATTACH, "session-9")).toMatchObject({
      ok: true,
      data: { schemaVersion: 2 },
    });
    expect(flowIds()).toEqual(["session-9"]);
  });

  it("rejects a blank save id instead of treating it as the draft", async () => {
    expect(await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: v2, id: "  " })).toMatchObject(
      {
        ok: false,
        error: { message: /blank/ },
      },
    );
    expect(await invoke(channels.PROMPT_SESSION_FLOW_GET, "")).toMatchObject({
      ok: false,
      error: { message: /blank/ },
    });
    expect(flowIds()).toEqual([]);
  });

  it("rejects a reserved session id", async () => {
    expect(await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: v2, id: "draft" })).toMatchObject(
      {
        ok: false,
        error: { message: /reserved/ },
      },
    );
    expect(flowIds()).toEqual([]);
  });

  it("reports a conflict when the target already owns a flow", async () => {
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: v2 });
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: v2, id: "session-9" });

    expect(await invoke(channels.PROMPT_SESSION_FLOW_ATTACH, "session-9")).toMatchObject({
      ok: false,
      error: { message: /already has a flow/ },
    });
    expect(flowIds()).toEqual(["session-9", "session-draft"]);
  });

  it("keeps the owner through attach when it matches the expected skill", async () => {
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: { ...v2, ownerSkillId: "skill-a" } });

    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_ATTACH, {
        id: "session-9",
        ownerSkillId: "skill-a",
      }),
    ).toMatchObject({ ok: true, data: { ownerSkillId: "skill-a" } });
    expect(flowIds()).toEqual(["session-9"]);
  });

  it("refuses to attach a draft owned by another skill", async () => {
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: { ...v2, ownerSkillId: "skill-a" } });

    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_ATTACH, {
        id: "session-9",
        ownerSkillId: "skill-b",
      }),
    ).toMatchObject({ ok: false, error: { message: /skill-a/ } });
    expect(flowIds()).toEqual(["session-draft"]);
  });

  it("types a cross-Skill attach as an owner conflict", async () => {
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: { ...v2, ownerSkillId: "skill-a" } });

    // The renderer shows dedicated conflict copy for this code, not the generic
    // stage-flow failure.
    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_ATTACH, {
        id: "session-9",
        ownerSkillId: "skill-b",
      }),
    ).toMatchObject({
      ok: false,
      error: { code: FLOW_OWNER_CONFLICT_CODE, message: /skill-a/ },
    });
  });

  it("types a refused rebind as an owner conflict", async () => {
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, {
      flow: { ...v2, ownerSkillId: "skill-a" },
      id: "session-9",
    });

    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_BIND, {
        id: "session-9",
        skillId: "skill-b",
      }),
    ).toMatchObject({
      ok: false,
      error: { code: FLOW_OWNER_CONFLICT_CODE, message: /skill-a/ },
    });
    expect(flowIds()).toEqual(["session-9"]);
  });

  it("binds an ownerless draft to the expected skill while attaching", async () => {
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: v2 });

    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_ATTACH, {
        id: "session-9",
        ownerSkillId: "skill-a",
      }),
    ).toMatchObject({ ok: true, data: { ownerSkillId: "skill-a" } });
    expect(flowIds()).toEqual(["session-9"]);
  });

  it("rejects a malformed attach owner", async () => {
    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_ATTACH, { id: "session-9", ownerSkillId: 7 }),
    ).toMatchObject({ ok: false, error: { message: /ownerSkillId/ } });
    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_ATTACH, { id: "session-9", ownerSkillId: "  " }),
    ).toMatchObject({ ok: false, error: { message: /ownerSkillId/ } });
    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_ATTACH, { ownerSkillId: "skill-a" }),
    ).toMatchObject({ ok: false, error: { message: /session id/ } });
    expect(flowIds()).toEqual([]);
  });

  it("binds an ownerless stored flow through the bind channel", async () => {
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: v2, id: "session-9" });

    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_BIND, { id: "session-9", skillId: " skill-a " }),
    ).toMatchObject({ ok: true, data: { ownerSkillId: "skill-a" } });
    expect(await invoke(channels.PROMPT_SESSION_FLOW_GET, "session-9")).toMatchObject({
      ok: true,
      data: { ownerSkillId: "skill-a" },
    });
    expect(flowIds()).toEqual(["session-9"]);
  });

  it("binds the unsaved draft when the bind id is null", async () => {
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: v2 });

    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_BIND, { id: null, skillId: "skill-a" }),
    ).toMatchObject({ ok: true, data: { ownerSkillId: "skill-a" } });
    expect(flowIds()).toEqual(["session-draft"]);
  });

  it("rejects malformed bind requests", async () => {
    expect(await invoke(channels.PROMPT_SESSION_FLOW_BIND, {})).toMatchObject({
      ok: false,
      error: { message: /skillId/ },
    });
    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_BIND, { id: "session-9", skillId: "  " }),
    ).toMatchObject({ ok: false, error: { message: /skillId/ } });
    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_BIND, { id: "session-9", skillId: 7 }),
    ).toMatchObject({ ok: false, error: { message: /skillId/ } });
    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_BIND, { id: "bad id!", skillId: "skill-a" }),
    ).toMatchObject({ ok: false, error: { message: /invalid/ } });
    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_BIND, { id: "session-9", skillId: "skill-a" }),
    ).toMatchObject({ ok: false, error: { message: /not found/i } });
    expect(flowIds()).toEqual([]);
  });

  it("deletes one stored flow through the reset channel", async () => {
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: v2, id: "session-9" });

    expect(await invoke(channels.PROMPT_SESSION_FLOW_DELETE, "session-9")).toMatchObject({
      ok: true,
      data: { removed: true },
    });
    expect(flowIds()).toEqual([]);
    expect(await invoke(channels.PROMPT_SESSION_FLOW_DELETE, "session-9")).toMatchObject({
      ok: true,
      data: { removed: false },
    });
    expect(await invoke(channels.PROMPT_SESSION_FLOW_DELETE, "")).toMatchObject({
      ok: false,
      error: { message: /blank/ },
    });
  });

  it("deletes the unsaved draft flow through the reset channel", async () => {
    await invoke(channels.PROMPT_SESSION_FLOW_SAVE, { flow: v2 });

    expect(await invoke(channels.PROMPT_SESSION_FLOW_DELETE, null)).toMatchObject({
      ok: true,
      data: { removed: true },
    });
    expect(flowIds()).toEqual([]);
  });
});
