import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();

vi.mock("electron", () => ({
  ipcRenderer: {
    invoke: invokeMock,
    on: vi.fn(),
    removeListener: vi.fn(),
  },
}));

async function loadApi() {
  const [{ promptSessionApi }, { IPC_CHANNELS }] = await Promise.all([
    import("../../../src/preload/api/prompt-session"),
    import("@prompthub/shared/constants/ipc-channels"),
  ]);
  return { promptSessionApi, IPC_CHANNELS };
}

describe("Prompt session preload flow API", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ ok: true, data: null });
  });

  it("sends the bare id when no owner is expected", async () => {
    const { promptSessionApi, IPC_CHANNELS } = await loadApi();

    await promptSessionApi.attachFlow("session-a");

    expect(invokeMock).toHaveBeenCalledWith(
      IPC_CHANNELS.PROMPT_SESSION_FLOW_ATTACH,
      "session-a",
    );
  });

  it("sends the trimmed owner when one is supplied", async () => {
    const { promptSessionApi, IPC_CHANNELS } = await loadApi();

    await promptSessionApi.attachFlow("session-a", " skill-a ");

    expect(invokeMock).toHaveBeenCalledWith(
      IPC_CHANNELS.PROMPT_SESSION_FLOW_ATTACH,
      { id: "session-a", ownerSkillId: "skill-a" },
    );
  });

  it("rejects a supplied blank owner instead of attaching bare", async () => {
    const { promptSessionApi } = await loadApi();

    expect(() => promptSessionApi.attachFlow("session-a", "   ")).toThrow(
      /ownerSkillId/,
    );
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("binds the unsaved draft when the id is null", async () => {
    const { promptSessionApi, IPC_CHANNELS } = await loadApi();

    await promptSessionApi.bindFlowOwner(null, "skill-a");

    expect(invokeMock).toHaveBeenCalledWith(
      IPC_CHANNELS.PROMPT_SESSION_FLOW_BIND,
      { id: null, skillId: "skill-a" },
    );
  });
});
