import { describe, expect, it, vi } from "vitest";

const handleMock = vi.fn();

vi.mock("electron", () => ({
  ipcMain: { handle: handleMock },
}));

type Handler = (
  event: unknown,
  input?: unknown,
) => { ok: boolean; data?: unknown; error?: { code: string; message: string } };

async function setup() {
  vi.resetModules();
  handleMock.mockReset();
  const [{ registerBuiltinToolIPC }, { IPC_CHANNELS }, sqliteModule] = await Promise.all([
    import("../../../src/main/ipc/builtin-tool.ipc"),
    import("@prompthub/shared/constants/ipc-channels"),
    import("../../../src/main/database/sqlite"),
  ]);
  const DatabaseAdapter = sqliteModule.default;
  const db = new DatabaseAdapter(":memory:");
  registerBuiltinToolIPC(db);
  const handlers = Object.fromEntries(
    handleMock.mock.calls.map(([channel, handler]) => [channel, handler]),
  ) as Record<string, Handler>;
  return { db, handlers, IPC_CHANNELS };
}

describe("builtin tool IPC", () => {
  it("rejects requests that are not an object with a non-empty id", async () => {
    const { db, handlers, IPC_CHANNELS } = await setup();
    const run = handlers[IPC_CHANNELS.BUILTIN_TOOL_RUN];
    for (const input of [null, undefined, "moss.lint", [1], 7, {}, { id: 7 }, { id: "   " }]) {
      expect(run(null, input)).toMatchObject({
        ok: false,
        error: { code: "INVALID_INPUT" },
      });
    }
    db.close();
  });

  it("trims the id before dispatch and keeps unknown tools unknown", async () => {
    const { db, handlers, IPC_CHANNELS } = await setup();
    const reply = handlers[IPC_CHANNELS.BUILTIN_TOOL_RUN](null, {
      id: "  moss.unknown  ",
      input: {},
    });
    expect(reply).toMatchObject({
      ok: false,
      error: { code: "UNKNOWN_TOOL", message: "Unknown built-in tool: moss.unknown" },
    });
    db.close();
  });

  it("validates the tool input before any handler or database work", async () => {
    const { db, handlers, IPC_CHANNELS } = await setup();
    const reply = handlers[IPC_CHANNELS.BUILTIN_TOOL_RUN](null, {
      id: "corpus.examples",
      input: { limit: 5 },
    });
    expect(reply).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", message: expect.stringMatching(/termId is required/) },
    });
    db.close();
  });
});