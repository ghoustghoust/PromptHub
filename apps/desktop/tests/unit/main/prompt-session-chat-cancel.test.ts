import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCHEMA_TABLES } from "@prompthub/db";
import DatabaseAdapter from "../../../src/main/database/sqlite";

const handleMock = vi.fn();
const stubRuns: StubLlm[] = [];
/** Set to make the next provider call fail without any abort involved. */
let stubFailure: Error | undefined;

vi.mock("electron", () => ({ ipcMain: { handle: handleMock } }));

interface StubLlmConfig {
  signal?: AbortSignal;
}

/** Stands in for the provider client: replies only when released or aborted. */
class StubLlm {
  readonly config: StubLlmConfig;

  constructor(config: StubLlmConfig) {
    this.config = config;
    stubRuns.push(this);
  }

  complete(): Promise<string> {
    if (stubFailure) {
      const failure = stubFailure;
      return Promise.reject(failure);
    }
    return new Promise<string>((resolve, reject) => {
      const signal = this.config.signal;
      if (!signal) {
        resolve("plain reply");
        return;
      }
      if (signal.aborted) {
        reject(new Error("The request was aborted"));
        return;
      }
      signal.addEventListener(
        "abort",
        () => reject(new Error("The request was aborted")),
        { once: true },
      );
    });
  }
}

vi.mock("@prompthub/core", () => ({
  coreAIConfigService: {
    read: () => ({
      models: [
        {
          id: "chat",
          type: "chat",
          provider: "openai",
          apiProtocol: "openai",
          apiKey: "test-key",
          apiUrl: "https://example.com/v1",
          model: "stub-model",
          isDefault: true,
        },
      ],
      modelRouteDefaults: { mainText: "chat" },
    }),
  },
  OpenAiCompatiblePromptLlm: StubLlm,
}));

type Handler = (event: unknown, input: unknown) => Promise<unknown>;

const handlers = new Map<string, Handler>();
let rawDb: DatabaseAdapter.Database;
let channels: typeof import("@prompthub/shared/constants/ipc-channels").IPC_CHANNELS;

function fakeSender() {
  return {
    isDestroyed: () => false,
    send: vi.fn(),
    once: vi.fn(),
    removeListener: vi.fn(),
  };
}

async function invoke<T>(
  channel: string,
  input?: unknown,
  event: { sender: ReturnType<typeof fakeSender> } = { sender: fakeSender() },
): Promise<T> {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`No handler registered for ${channel}`);
  // The IPC module always resolves its reply envelope; a rejection would fail
  // this await and break the structured-error contract under test.
  // Test-only widening: the mocked handler resolves the real reply envelope.
  return (await handler(event, input)) as T;
}

function chat(runId?: string): Promise<unknown> {
  return invoke(channels.PROMPT_SESSION_CHAT, {
    system: "# Skill\nFollow the method.",
    messages: [{ role: "user", content: "Write the outline." }],
    ...(runId ? { runId } : {}),
  });
}

beforeEach(async () => {
  handleMock.mockReset();
  handlers.clear();
  stubRuns.length = 0;
  stubFailure = undefined;
  handleMock.mockImplementation((channel: string, handler: Handler) => {
    handlers.set(channel, handler);
  });
  rawDb = new DatabaseAdapter(":memory:");
  rawDb.pragma("foreign_keys = ON");
  rawDb.exec(SCHEMA_TABLES);
  const [{ registerPromptSessionIPC }, sharedChannels] = await Promise.all([
    import("../../../src/main/ipc/prompt-session.ipc"),
    import("@prompthub/shared/constants/ipc-channels"),
  ]);
  channels = sharedChannels.IPC_CHANNELS;
  registerPromptSessionIPC(rawDb);
});

afterEach(() => rawDb.close());

describe("session chat cancel", () => {
  it("returns a structured reply for a malformed chat payload", async () => {
    const reply = await invoke(channels.PROMPT_SESSION_CHAT, null);
    expect(reply).toMatchObject({ ok: false });
  });

  it("aborts the requested run and resolves a canceled reply", async () => {
    const pending = chat("run-1");
    await vi.waitFor(() => expect(stubRuns).toHaveLength(1));

    const canceled = await invoke(channels.PROMPT_SESSION_CHAT_CANCEL, "run-1");

    expect(canceled).toEqual({ ok: true, data: { canceled: true } });
    expect(stubRuns[0].config.signal?.aborted).toBe(true);
    expect(await pending).toEqual({ ok: true, data: { content: "", canceled: true } });
  });

  it("ignores an unknown run id and leaves other runs running", async () => {
    const first = chat("run-1");
    const second = chat("run-2");
    await vi.waitFor(() => expect(stubRuns).toHaveLength(2));

    expect(await invoke(channels.PROMPT_SESSION_CHAT_CANCEL, "missing-run")).toEqual({
      ok: true,
      data: { canceled: false },
    });
    expect(stubRuns[0].config.signal?.aborted).toBe(false);
    expect(stubRuns[1].config.signal?.aborted).toBe(false);

    await invoke(channels.PROMPT_SESSION_CHAT_CANCEL, "run-1");
    expect(stubRuns[0].config.signal?.aborted).toBe(true);
    expect(stubRuns[1].config.signal?.aborted).toBe(false);

    await invoke(channels.PROMPT_SESSION_CHAT_CANCEL, "run-2");
    expect(await first).toEqual({ ok: true, data: { content: "", canceled: true } });
    expect(await second).toEqual({ ok: true, data: { content: "", canceled: true } });
  });

  it("rejects a cancel without a run id", async () => {
    expect(await invoke(channels.PROMPT_SESSION_CHAT_CANCEL, "")).toMatchObject({
      ok: false,
      error: { message: /runId/ },
    });
    expect(await invoke(channels.PROMPT_SESSION_CHAT_CANCEL, 42)).toMatchObject({
      ok: false,
      error: { message: /runId/ },
    });
  });

  it("forgets a finished run so a new run with the same id starts fresh", async () => {
    const first = chat("run-1");
    await vi.waitFor(() => expect(stubRuns).toHaveLength(1));
    await invoke(channels.PROMPT_SESSION_CHAT_CANCEL, "run-1");
    await first;

    const second = chat("run-1");
    await vi.waitFor(() => expect(stubRuns).toHaveLength(2));
    expect(stubRuns[1].config.signal?.aborted).toBe(false);

    await invoke(channels.PROMPT_SESSION_CHAT_CANCEL, "run-1");
    expect(await second).toEqual({ ok: true, data: { content: "", canceled: true } });
  });

  it("settles a registered run failure as an error reply without a canceled flag", async () => {
    stubFailure = new Error("provider stream broke");
    const pending = chat("run-1");
    await vi.waitFor(() => expect(stubRuns).toHaveLength(1));

    const reply = await pending;

    expect(reply).toEqual({
      ok: false,
      error: { code: "PROMPT_SESSION_IPC_ERROR", message: "provider stream broke" },
    });
    expect(stubRuns[0].config.signal?.aborted).toBe(false);
    // The failed run deregistered itself, so a late cancel cannot claim it stopped anything.
    expect(await invoke(channels.PROMPT_SESSION_CHAT_CANCEL, "run-1")).toEqual({
      ok: true,
      data: { canceled: false },
    });
  });

  it("does not pass a signal for a run without an id", async () => {
    const reply = await chat();
    expect(stubRuns[0].config.signal).toBeUndefined();
    expect(reply).toEqual({ ok: true, data: { content: "plain reply" } });
  });
});
