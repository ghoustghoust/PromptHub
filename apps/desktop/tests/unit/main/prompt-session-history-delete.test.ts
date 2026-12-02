import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PromptScriptFlowDB, PromptSessionDB, SCHEMA_TABLES } from "@prompthub/db";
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
}));

type Handler = (event: unknown, input: unknown) => Promise<unknown>;

const handlers = new Map<string, Handler>();
let db: DatabaseAdapter.Database;
let channels: typeof import("@prompthub/shared/constants/ipc-channels").IPC_CHANNELS;

/** One stored flow with a single outline version. */
const STORED_FLOW = {
  versions: {
    outline: [{ version: 1, text: "A courier crosses a wet market.", createdAt: "2026-12-02T00:00:00.000Z" }],
    script: [],
    storyboard: [],
    unit: [],
  },
};

async function invoke<T>(channel: string, input?: unknown): Promise<T> {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`No handler registered for ${channel}`);
  // The IPC module always resolves its reply envelope; a rejection would fail
  // this await and break the structured-error contract under test.
  // Test-only widening: the mocked handler resolves the real reply envelope.
  return (await handler({}, input)) as T;
}

function seedSession(id: string): void {
  new PromptSessionDB(db).save({
    id,
    title: `Session ${id}`,
    skillPackId: "skill-1",
    llmModelId: "chat",
    messages: [],
    materials: { terms: [], referenceIds: [] },
  });
}

function sessions(): PromptSessionDB {
  return new PromptSessionDB(db);
}

function flows(): PromptScriptFlowDB {
  return new PromptScriptFlowDB(db);
}

beforeEach(async () => {
  handleMock.mockReset();
  handlers.clear();
  handleMock.mockImplementation((channel: string, handler: Handler) => {
    handlers.set(channel, handler);
  });
  db = new DatabaseAdapter(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA_TABLES);
  const [{ registerPromptSessionIPC }, sharedChannels] = await Promise.all([
    import("../../../src/main/ipc/prompt-session.ipc"),
    import("@prompthub/shared/constants/ipc-channels"),
  ]);
  channels = sharedChannels.IPC_CHANNELS;
  registerPromptSessionIPC(db);
});

afterEach(() => db.close());

describe("session history delete", () => {
  it("removes the session row and the flow stored under the same id", async () => {
    seedSession("session-a");
    flows().save(STORED_FLOW, "session-a");

    const reply = await invoke(channels.PROMPT_SESSION_HISTORY_DELETE, "session-a");

    expect(reply).toEqual({ ok: true, data: { removed: true } });
    expect(sessions().get("session-a")).toBeNull();
    expect(flows().get("session-a")).toBeNull();
  });

  it("leaves the stored flow when no session row was removed", async () => {
    // A flow can outlive its session (for example a row written by an older
    // build); deleting an unknown session must not take the flow with it.
    flows().save(STORED_FLOW, "session-orphan");

    const reply = await invoke(channels.PROMPT_SESSION_HISTORY_DELETE, "session-orphan");

    expect(reply).toEqual({ ok: true, data: { removed: false } });
    expect(flows().get("session-orphan")).not.toBeNull();
  });

  it("keeps the session when the flow removal fails inside the transaction", async () => {
    seedSession("session-a");
    flows().save(STORED_FLOW, "session-a");
    db.exec(`CREATE TRIGGER block_flow_delete BEFORE DELETE ON prompt_script_flow
             BEGIN SELECT RAISE(ABORT, 'flow delete blocked'); END;`);

    const reply = await invoke(channels.PROMPT_SESSION_HISTORY_DELETE, "session-a");

    expect(reply).toMatchObject({ ok: false });
    // Both statements share one transaction, so the failed flow delete also
    // restores the session row it followed.
    expect(sessions().get("session-a")).not.toBeNull();
    expect(flows().get("session-a")).not.toBeNull();
  });

  it("rejects a blank id and keeps stored rows", async () => {
    seedSession("session-a");
    flows().save(STORED_FLOW, "session-a");

    expect(await invoke(channels.PROMPT_SESSION_HISTORY_DELETE, "   ")).toMatchObject({
      ok: false,
      error: { message: /session id/ },
    });

    expect(sessions().get("session-a")).not.toBeNull();
    expect(flows().get("session-a")).not.toBeNull();
  });
});