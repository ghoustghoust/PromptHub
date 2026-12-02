import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PromptScriptFlow } from "@prompthub/core/prompt-script-flow";
import type { PromptOrchestratorIPCReply } from "@prompthub/shared/types/prompt-orchestrator";
import { useSessionFlow } from "../../../src/renderer/components/prompt/useSessionFlow";
import { previousStageText } from "../../../src/renderer/components/prompt/script-flow-view";
import { installWindowMocks } from "../../helpers/window";

/** A stored session flow with one outline version. */
function storedFlow(text: string): PromptScriptFlow {
  return {
    versions: {
      outline: [{ version: 1, text, createdAt: "2026-12-02T00:00:00.000Z" }],
      script: [],
      storyboard: [],
      unit: [],
    },
  };
}

/** A stored row that holds settings only: no version was ever saved. */
const SETTINGS_ONLY_FLOW: PromptScriptFlow = {
  versions: { outline: [], script: [], storyboard: [], unit: [] },
  settings: { shotCount: 4 },
};

type FlowReply = PromptOrchestratorIPCReply<PromptScriptFlow | null>;

const getScriptFlow = vi.fn<(flowId?: string) => Promise<FlowReply>>();
const saveScriptFlow =
  vi.fn<(flow: PromptScriptFlow, flowId?: string) => Promise<PromptOrchestratorIPCReply<PromptScriptFlow>>>();
const attachScriptFlow = vi.fn<(sessionId: string) => Promise<FlowReply>>();
const deleteScriptFlow = vi.fn<(flowId: string) => Promise<PromptOrchestratorIPCReply<boolean>>>();

beforeEach(() => {
  vi.clearAllMocks();
  // Every id starts empty; individual cases add the row they need.
  getScriptFlow.mockImplementation(async () => ({ ok: true, data: null }));
  saveScriptFlow.mockImplementation(async (flow: PromptScriptFlow) => ({ ok: true, data: flow }));
  attachScriptFlow.mockImplementation(async (sessionId: string) => ({
    ok: true,
    data: storedFlow(`moved into ${sessionId}`),
  }));
  deleteScriptFlow.mockImplementation(async () => ({ ok: true, data: true }));
  installWindowMocks({
    api: {
      promptOrchestrator: { getScriptFlow, saveScriptFlow, attachScriptFlow, deleteScriptFlow },
    },
  });
});

describe("useSessionFlow attach", () => {
  it("attaches the draft once a session id exists", async () => {
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    let outcome = "";
    await act(async () => {
      outcome = await result.current.attachToSession("session-a");
    });

    expect(outcome).toBe("attached");
    expect(attachScriptFlow).toHaveBeenCalledWith("session-a");
    // The move is followed by a read of the session it attached, not the empty draft.
    expect(getScriptFlow).toHaveBeenLastCalledWith("session-a");
    expect(result.current.error).toBe("");
  });

  it("keeps a session flow that already has content and does not move the draft", async () => {
    getScriptFlow.mockImplementation(async (flowId?: string) => ({
      ok: true as const,
      data: flowId === "session-b" ? storedFlow("session B outline") : null,
    }));
    const { result } = renderHook(() => useSessionFlow("session-b"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    getScriptFlow.mockClear();

    let outcome = "";
    await act(async () => {
      outcome = await result.current.attachToSession("session-b");
    });

    expect(outcome).toBe("existing");
    expect(attachScriptFlow).not.toHaveBeenCalled();
    expect(deleteScriptFlow).not.toHaveBeenCalled();
    // The existing target is read again, not the draft.
    expect(getScriptFlow).toHaveBeenCalledWith("session-b");
    expect(result.current.flow?.versions.outline[0].text).toBe("session B outline");
  });

  it("moves the draft into a session row that holds settings only", async () => {
    getScriptFlow.mockImplementation(async (flowId?: string) => ({
      ok: true as const,
      data: flowId === "session-c" ? SETTINGS_ONLY_FLOW : null,
    }));
    const { result } = renderHook(() => useSessionFlow("session-c"));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("session-c"));
    attachScriptFlow.mockImplementation(async (sessionId: string) => ({
      ok: true as const,
      data: storedFlow(`moved into ${sessionId}`),
    }));

    let outcome = "";
    await act(async () => {
      outcome = await result.current.attachToSession("session-c");
    });

    expect(outcome).toBe("attached");
    // The empty row would block the move at the db layer, so it is removed first.
    expect(deleteScriptFlow).toHaveBeenCalledWith("session-c");
    expect(attachScriptFlow).toHaveBeenCalledWith("session-c");
  });

  it("writes a pending debounced edit before the draft row moves", async () => {
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    // The shot count edit is still inside its debounce window.
    act(() => result.current.setShotCount(4));
    await act(async () => {
      await result.current.attachToSession("session-a");
    });

    // The write is flushed to the draft first, so the timer cannot recreate it later.
    expect(saveScriptFlow).toHaveBeenCalledTimes(1);
    expect(saveScriptFlow.mock.calls[0]?.[1]).toBe("draft");
    const flushed = saveScriptFlow.mock.invocationCallOrder[0] ?? 0;
    const moved = attachScriptFlow.mock.invocationCallOrder[0] ?? 0;
    expect(flushed).toBeLessThan(moved);
  });

  it("trims the session id before reading, moving and deleting", async () => {
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    await act(async () => {
      await result.current.attachToSession("  session-a\t");
    });
    expect(getScriptFlow).toHaveBeenCalledWith("session-a");
    expect(attachScriptFlow).toHaveBeenCalledWith("session-a");

    await act(async () => {
      await result.current.deleteFlow(" session-a ");
    });
    expect(deleteScriptFlow).toHaveBeenCalledWith("session-a");
  });

  it("reports an empty draft instead of claiming the flow was attached", async () => {
    attachScriptFlow.mockImplementation(async () => ({ ok: true as const, data: null }));
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    let outcome = "";
    await act(async () => {
      outcome = await result.current.attachToSession("session-a");
    });

    expect(outcome).toBe("empty");
    expect(result.current.error).toBe("");
  });

  it("leaves the draft alone when the target flow cannot be read", async () => {
    getScriptFlow.mockImplementation(async (flowId?: string) => {
      if (flowId === "session-broken") {
        return {
          ok: false as const,
          error: { code: "SCRIPT_FLOW_READ_FAILED", message: "Script flow row is corrupt" },
        };
      }
      return { ok: true as const, data: null };
    });
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    let outcome = "";
    await act(async () => {
      outcome = await result.current.attachToSession("session-broken");
    });

    expect(outcome).toBe("failed");
    expect(attachScriptFlow).not.toHaveBeenCalled();
    expect(result.current.error).toBe("Script flow row is corrupt");
  });

  it("refuses a blank session id without touching the stored flows", async () => {
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));
    getScriptFlow.mockClear();

    let outcome = "";
    await act(async () => {
      outcome = await result.current.attachToSession("   ");
    });

    expect(outcome).toBe("failed");
    expect(getScriptFlow).not.toHaveBeenCalled();
    expect(attachScriptFlow).not.toHaveBeenCalled();
    expect(result.current.error).toMatch(/session id/i);
  });

  it("refuses the literal draft id, which belongs to resetDraft", async () => {
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));
    getScriptFlow.mockClear();

    let outcome = "";
    await act(async () => {
      outcome = await result.current.attachToSession("draft");
    });

    expect(outcome).toBe("failed");
    expect(getScriptFlow).not.toHaveBeenCalled();
    expect(attachScriptFlow).not.toHaveBeenCalled();
    expect(result.current.error).toMatch(/session id/i);
  });

  it("reloads the session flow it just attached, not the stale draft", async () => {
    let moved = false;
    getScriptFlow.mockImplementation(async (flowId?: string) => ({
      ok: true as const,
      data: flowId === "session-a" && moved ? storedFlow("session A outline") : null,
    }));
    attachScriptFlow.mockImplementation(async () => {
      moved = true;
      return { ok: true as const, data: storedFlow("moved into session-a") };
    });
    // The hook still shows the draft: the workbench has not re-rendered yet.
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(result.current.flowId).toBe("draft"));

    let outcome = "";
    await act(async () => {
      outcome = await result.current.attachToSession("session-a");
    });

    expect(outcome).toBe("attached");
    // The reload targets the session, so the workbench shows the session's row.
    expect(getScriptFlow).toHaveBeenLastCalledWith("session-a");
    expect(result.current.flow?.versions.outline[0].text).toBe("session A outline");
  });

  it("reports the session's own flow as existing when the target fills during the move", async () => {
    // The target reads as absent, but another writer takes it before the move.
    // The draft row survives and the session keeps the flow it just got.
    getScriptFlow.mockImplementation(async (flowId?: string) => ({
      ok: true as const,
      data: flowId === "session-race" ? null : storedFlow("draft outline"),
    }));
    attachScriptFlow.mockImplementation(async () => ({
      ok: true as const,
      data: storedFlow("session-race outline"),
    }));
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    let outcome = "";
    await act(async () => {
      outcome = await result.current.attachToSession("session-race");
    });

    expect(outcome).toBe("existing");
    expect(result.current.error).toBe("");
  });

  it("reports a failed move without claiming the flow was attached", async () => {
    attachScriptFlow.mockImplementation(async () => ({
      ok: false as const,
      error: { code: "SCRIPT_FLOW_MOVE_FAILED", message: "Script flow move failed" },
    }));
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    let outcome = "";
    await act(async () => {
      outcome = await result.current.attachToSession("session-a");
    });

    expect(outcome).toBe("failed");
    expect(attachScriptFlow).toHaveBeenCalledWith("session-a");
    expect(result.current.error).toBe("Script flow move failed");
  });

  it("does not move when the settings-only row cannot be cleared", async () => {
    getScriptFlow.mockImplementation(async (flowId?: string) => ({
      ok: true as const,
      data: flowId === "session-c" ? SETTINGS_ONLY_FLOW : null,
    }));
    deleteScriptFlow.mockImplementation(async () => ({
      ok: false as const,
      error: { code: "SCRIPT_FLOW_DELETE_FAILED", message: "Script flow delete failed" },
    }));
    const { result } = renderHook(() => useSessionFlow("session-c"));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("session-c"));

    let outcome = "";
    await act(async () => {
      outcome = await result.current.attachToSession("session-c");
    });

    expect(outcome).toBe("failed");
    expect(attachScriptFlow).not.toHaveBeenCalled();
    expect(result.current.error).toBe("Script flow delete failed");
  });

  it("clears a stale lifecycle error once a reload succeeds", async () => {
    getScriptFlow.mockImplementation(async (flowId?: string) => {
      if (flowId === "session-broken") {
        return {
          ok: false as const,
          error: { code: "SCRIPT_FLOW_READ_FAILED", message: "Script flow row is corrupt" },
        };
      }
      return { ok: true as const, data: null };
    });
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    await act(async () => {
      await result.current.attachToSession("session-broken");
    });
    expect(result.current.error).toBe("Script flow row is corrupt");

    // A later clean read must replace the previous session's notice.
    getScriptFlow.mockImplementation(async () => ({ ok: true as const, data: null }));
    await act(async () => {
      await result.current.reload();
    });

    expect(result.current.error).toBe("");
  });
});

describe("session flow stage upstream", () => {
  it("reads the upstream from the outline an existing session stored", async () => {
    getScriptFlow.mockImplementation(async (flowId?: string) => ({
      ok: true as const,
      data: flowId === "session-b" ? storedFlow("session B outline") : null,
    }));
    const { result } = renderHook(() => useSessionFlow("session-b"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    expect(previousStageText(result.current.flow, "script")).toBe("session B outline");
  });

  it("reads the upstream from the draft after it moved into a session", async () => {
    // The moved row is what the workbench reads back after the handover.
    getScriptFlow.mockImplementation(async (flowId?: string) => ({
      ok: true as const,
      data: flowId === "session-a" ? storedFlow("moved into session-a") : null,
    }));
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    await act(async () => {
      await result.current.attachToSession("session-a");
    });

    expect(previousStageText(result.current.flow, "script")).toBe("moved into session-a");
  });
});

describe("useSessionFlow delete and reset", () => {
  it("deletes the shown session flow without reading the removed id back", async () => {
    const stored: PromptScriptFlow | null = storedFlow("session D outline");
    getScriptFlow.mockImplementation(async () => ({ ok: true as const, data: stored }));
    deleteScriptFlow.mockImplementation(async () => ({ ok: true as const, data: true }));
    const { result } = renderHook(() => useSessionFlow("session-d"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    getScriptFlow.mockClear();

    await act(async () => {
      await result.current.deleteFlow("session-d");
    });

    expect(deleteScriptFlow).toHaveBeenCalledWith("session-d");
    // Reading the deleted id back would re-adopt it, and the next version would
    // be written to that removed row. The scope change reloads the draft instead.
    expect(getScriptFlow).not.toHaveBeenCalled();
  });

  it("deletes another session flow without reloading the current one", async () => {
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));
    getScriptFlow.mockClear();

    await act(async () => {
      await result.current.deleteFlow("session-other");
    });

    expect(deleteScriptFlow).toHaveBeenCalledWith("session-other");
    expect(getScriptFlow).not.toHaveBeenCalled();
  });

  it("resets the draft row and reads it back", async () => {
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));
    getScriptFlow.mockClear();

    await act(async () => {
      await result.current.resetDraft();
    });

    expect(deleteScriptFlow).toHaveBeenCalledWith("draft");
    expect(getScriptFlow).toHaveBeenCalledWith("draft");
  });

  it("reports a failed delete instead of pretending the flow is gone", async () => {
    deleteScriptFlow.mockImplementation(async () => ({
      ok: false as const,
      error: { code: "SCRIPT_FLOW_ID_INVALID", message: "Script flow id is invalid" },
    }));
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    await act(async () => {
      await result.current.deleteFlow("session-a");
    });

    expect(result.current.error).toBe("Script flow id is invalid");
  });

  it("rejects a blank flow id without deleting anything", async () => {
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    await act(async () => {
      await result.current.deleteFlow("   ");
    });

    expect(deleteScriptFlow).not.toHaveBeenCalled();
    expect(result.current.error).toMatch(/id/i);
  });

  it("rejects the draft id so the draft is only removed through resetDraft", async () => {
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    await act(async () => {
      await result.current.deleteFlow("draft");
    });

    expect(deleteScriptFlow).not.toHaveBeenCalled();
    expect(result.current.error).toMatch(/draft/i);
  });
});
