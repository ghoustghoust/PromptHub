import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCHEMA_TABLES } from "@prompthub/db";
import type { PromptOrchestratorIPCReply, PromptScriptFlow } from "@prompthub/shared/types";
import DatabaseAdapter from "../../../src/main/database/sqlite";

const handleMock = vi.fn();

vi.mock("electron", () => ({ ipcMain: { handle: handleMock } }));

type Handler = (event: unknown, input: unknown) => Promise<unknown>;

const handlers = new Map<string, Handler>();
let rawDb: DatabaseAdapter.Database;
let channels: typeof import("@prompthub/shared/constants/ipc-channels").IPC_CHANNELS;

const outline = {
  version: 1,
  text: "A courier crosses the wet market street.",
  createdAt: "2026-11-27T08:00:00.000Z",
};

async function invoke<T>(channel: string, input?: unknown): Promise<PromptOrchestratorIPCReply<T>> {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`No handler registered for ${channel}`);
  // The IPC module always resolves its reply envelope; a rejection would fail
  // this await and break the structured-error contract under test.
  // Test-only widening: the mocked handler resolves the real reply envelope.
  return (await handler({}, input)) as PromptOrchestratorIPCReply<T>;
}

beforeEach(async () => {
  handleMock.mockReset();
  handlers.clear();
  handleMock.mockImplementation((channel: string, handler: Handler) => {
    handlers.set(channel, handler);
  });
  rawDb = new DatabaseAdapter(":memory:");
  rawDb.pragma("foreign_keys = ON");
  rawDb.exec(SCHEMA_TABLES);
  const [{ registerPromptOrchestratorIPC }, sharedChannels] = await Promise.all([
    import("../../../src/main/ipc/prompt-orchestrator.ipc"),
    import("@prompthub/shared/constants/ipc-channels"),
  ]);
  channels = sharedChannels.IPC_CHANNELS;
  registerPromptOrchestratorIPC(rawDb);
});

afterEach(() => rawDb.close());

describe("script flow IPC", () => {
  it("stores a session flow from the preload payload shape", async () => {
    const saved = await invoke<PromptScriptFlow>(channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_SAVE, {
      flow: { versions: { outline: [outline] } },
      flowId: "session-a",
    });
    expect(saved.ok).toBe(true);

    const read = await invoke<PromptScriptFlow | null>(
      channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_GET,
      "session-a",
    );
    expect(read).toMatchObject({
      ok: true,
      data: { versions: { outline: [{ text: outline.text }] } },
    });

    const draft = await invoke<PromptScriptFlow | null>(
      channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_GET,
    );
    expect(draft).toEqual({ ok: true, data: null });
  });

  it("reports malformed payloads as structured errors instead of rejected promises", async () => {
    const notAnObject = await invoke<PromptScriptFlow>(
      channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_SAVE,
      "flow",
    );
    expect(notAnObject).toMatchObject({ ok: false, error: { message: /payload/i } });

    const missingFlow = await invoke<PromptScriptFlow>(
      channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_SAVE,
      { flowId: "session-a" },
    );
    expect(missingFlow).toMatchObject({ ok: false, error: { message: /script flow/i } });

    const emptyAttach = await invoke<PromptScriptFlow | null>(
      channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_ATTACH,
      "",
    );
    expect(emptyAttach).toMatchObject({ ok: false, error: { message: /session/i } });

    const arrayPayload = await invoke<PromptScriptFlow>(
      channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_SAVE,
      [{ flow: { versions: { outline: [outline] } } }],
    );
    expect(arrayPayload).toMatchObject({ ok: false, error: { message: /payload/i } });

    const emptySaveId = await invoke<PromptScriptFlow>(
      channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_SAVE,
      { flow: { versions: { outline: [outline] } }, flowId: "" },
    );
    expect(emptySaveId).toMatchObject({ ok: false, error: { message: /flow id/i } });
  });

  it("moves the draft to the session and deletes it", async () => {
    const draftSave = await invoke<PromptScriptFlow>(
      channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_SAVE,
      { flow: { versions: { outline: [outline] } } },
    );
    expect(draftSave.ok).toBe(true);

    const attached = await invoke<PromptScriptFlow | null>(
      channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_ATTACH,
      "session-a",
    );
    expect(attached).toMatchObject({
      ok: true,
      data: { versions: { outline: [{ text: outline.text }] } },
    });

    const emptyDraft = await invoke<PromptScriptFlow | null>(
      channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_GET,
    );
    expect(emptyDraft).toEqual({ ok: true, data: null });

    const removed = await invoke<boolean>(
      channels.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_DELETE,
      "session-a",
    );
    expect(removed).toEqual({ ok: true, data: true });
  });
});
