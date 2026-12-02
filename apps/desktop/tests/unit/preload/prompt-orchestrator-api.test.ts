import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PromptScriptFlow } from "@prompthub/shared/types";

const invokeMock = vi.fn();

vi.mock("electron", () => ({
  ipcRenderer: {
    invoke: invokeMock,
    on: vi.fn(),
    removeListener: vi.fn(),
  },
}));

const flow: PromptScriptFlow = {
  versions: { outline: [], script: [], storyboard: [], unit: [] },
};

async function loadApi() {
  const [{ promptOrchestratorApi }, { IPC_CHANNELS }] = await Promise.all([
    import("../../../src/preload/api/prompt-orchestrator"),
    import("@prompthub/shared/constants/ipc-channels"),
  ]);
  return { promptOrchestratorApi, IPC_CHANNELS };
}

describe("Prompt orchestrator preload script flow API", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ ok: true, data: null });
  });

  it("omits flowId when none is supplied so the main process targets the draft", async () => {
    const { promptOrchestratorApi, IPC_CHANNELS } = await loadApi();

    await promptOrchestratorApi.saveScriptFlow(flow);

    expect(invokeMock).toHaveBeenCalledWith(
      IPC_CHANNELS.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_SAVE,
      { flow },
    );
  });

  it("forwards an explicit empty id so the main-process guard rejects it", async () => {
    const { promptOrchestratorApi, IPC_CHANNELS } = await loadApi();

    await promptOrchestratorApi.saveScriptFlow(flow, "");

    expect(invokeMock).toHaveBeenCalledWith(
      IPC_CHANNELS.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_SAVE,
      { flow, flowId: "" },
    );
  });

  it("forwards a saved session id", async () => {
    const { promptOrchestratorApi, IPC_CHANNELS } = await loadApi();

    await promptOrchestratorApi.saveScriptFlow(flow, "session-a");

    expect(invokeMock).toHaveBeenCalledWith(
      IPC_CHANNELS.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_SAVE,
      { flow, flowId: "session-a" },
    );
  });
});
