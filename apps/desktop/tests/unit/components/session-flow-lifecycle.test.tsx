import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PromptScriptFlow } from "@prompthub/core/prompt-script-flow";
import { SCRIPT_FLOW_DRAFT_ID } from "@prompthub/shared/constants/prompt-script-flow";
import {
  deleteSessionWithFlow,
  draftNeedsDiscardConfirmation,
  startNewSessionWithGuard,
} from "../../../src/renderer/components/prompt/session-flow-lifecycle";
import { useSessionFlow } from "../../../src/renderer/components/prompt/useSessionFlow";
import { installWindowMocks } from "../../helpers/window";

/** A draft flow that already stores one outline version. */
function flowWithOutline(): PromptScriptFlow {
  return {
    versions: {
      outline: [{ version: 1, text: "A courier crosses a wet market.", createdAt: "2026-12-02T00:00:00.000Z" }],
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

describe("session flow cleanup", () => {
  it("deletes a session's flow only after the session row is gone", async () => {
    const calls: string[] = [];
    await deleteSessionWithFlow({
      sessionId: "session-a",
      deleteSession: async (id) => {
        calls.push(`session:${id}`);
        return true;
      },
      deleteFlow: async (id) => {
        calls.push(`flow:${id}`);
      },
    });

    expect(calls).toEqual(["session:session-a", "flow:session-a"]);
  });

  it("keeps the stored flow when the session could not be removed", async () => {
    const deleteFlow = vi.fn(async () => undefined);
    await deleteSessionWithFlow({
      sessionId: "session-a",
      deleteSession: async () => false,
      deleteFlow,
    });

    expect(deleteFlow).not.toHaveBeenCalled();
  });

  it("removes the flow through the session flow hook it is wired to", async () => {
    const deleteScriptFlow = vi.fn(async () => ({ ok: true as const, data: true }));
    installWindowMocks({
      api: {
        promptOrchestrator: {
          getScriptFlow: vi.fn(async () => ({ ok: true as const, data: null })),
          deleteScriptFlow,
        },
      },
    });
    const { result } = renderHook(() => useSessionFlow(null));
    await waitFor(() => expect(result.current.flow).toBeNull());

    await act(async () => {
      await deleteSessionWithFlow({
        sessionId: "session-a",
        deleteSession: async () => true,
        deleteFlow: result.current.deleteFlow,
      });
    });

    expect(deleteScriptFlow).toHaveBeenCalledWith("session-a");
  });
});

describe("session flow scope after deletion", () => {
  type DeleteReply = { ok: true; data: boolean };

  /** Serves stored rows by id and records the writes the hook makes. */
  function mockOrchestrator(
    rows: Map<string, PromptScriptFlow>,
    removeRow: (id: string) => Promise<DeleteReply> = async (id) => {
      rows.delete(id);
      return { ok: true, data: true };
    },
  ) {
    const getScriptFlow = vi.fn(async (id?: string) => ({
      ok: true as const,
      data: rows.get(id ?? SCRIPT_FLOW_DRAFT_ID) ?? null,
    }));
    const saveScriptFlow = vi.fn(async (flow: PromptScriptFlow, _flowId?: string) => ({
      ok: true as const,
      data: flow,
    }));
    const deleteScriptFlow = vi.fn(removeRow);
    installWindowMocks({
      api: {
        promptOrchestrator: { getScriptFlow, saveScriptFlow, deleteScriptFlow },
      },
    });
    return { getScriptFlow, saveScriptFlow, deleteScriptFlow };
  }

  it("saves the next version to the draft after the active session's flow is deleted", async () => {
    const rows = new Map<string, PromptScriptFlow>([["session-a", flowWithOutline()]]);
    // The delete call is held open so the session prop can re-scope the hook
    // while the captured deleteFlow closure is still in flight.
    let releaseDelete = (): void => {};
    const gate = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });
    const { getScriptFlow, saveScriptFlow } = mockOrchestrator(rows, async (id) => {
      await gate;
      rows.delete(id);
      return { ok: true, data: true };
    });

    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string | null }) => useSessionFlow(sessionId),
      { initialProps: { sessionId: "session-a" as string | null } },
    );
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    // The session row is gone, so the workbench drops the id while the captured
    // deleteFlow closure for session-a is still waiting on the delete reply.
    let pending = Promise.resolve();
    act(() => {
      pending = result.current.deleteFlow("session-a");
    });
    rerender({ sessionId: null });
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith(SCRIPT_FLOW_DRAFT_ID));
    releaseDelete();
    await act(async () => {
      await pending;
    });

    await act(async () => {
      await result.current.saveVersion("A new beat.");
    });

    // The deleted row must not be re-adopted: its next write belongs to the draft.
    expect(saveScriptFlow).toHaveBeenLastCalledWith(expect.anything(), SCRIPT_FLOW_DRAFT_ID);
    expect(saveScriptFlow.mock.calls.map((call) => call[1])).not.toContain("session-a");
  });

  it("keeps the displayed flow when another session's flow is deleted", async () => {
    const rows = new Map<string, PromptScriptFlow>([["session-a", flowWithOutline()]]);
    const { getScriptFlow, saveScriptFlow, deleteScriptFlow } = mockOrchestrator(rows);

    const { result } = renderHook(() => useSessionFlow("session-a"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    getScriptFlow.mockClear();

    await act(async () => {
      await result.current.deleteFlow("session-b");
    });

    expect(deleteScriptFlow).toHaveBeenCalledWith("session-b");
    // No read of another owner: the flow on screen still belongs to session-a.
    expect(getScriptFlow).not.toHaveBeenCalled();
    expect(result.current.flowId).toBe("session-a");
    expect(result.current.flow?.versions.outline[0].text).toBe(
      "A courier crosses a wet market.",
    );

    await act(async () => {
      await result.current.saveVersion("A second beat.");
    });
    expect(saveScriptFlow).toHaveBeenLastCalledWith(expect.anything(), "session-a");
  });
});

describe("new session draft guard", () => {
  it("asks before clearing a draft that is not attached to a session", () => {
    expect(draftNeedsDiscardConfirmation(flowWithOutline(), null)).toBe(true);
    // An id padded with whitespace is still no saved session.
    expect(draftNeedsDiscardConfirmation(flowWithOutline(), "  ")).toBe(true);
  });

  it("does not ask when the current session keeps its own flow", () => {
    expect(draftNeedsDiscardConfirmation(flowWithOutline(), "session-a")).toBe(false);
  });

  it("treats the draft row id as no saved session", () => {
    // The flow hook maps this id to the draft row, so its versions are a draft.
    expect(draftNeedsDiscardConfirmation(flowWithOutline(), "draft")).toBe(true);
  });

  it("does not ask for a flow without versions or a missing flow", () => {
    expect(draftNeedsDiscardConfirmation(SETTINGS_ONLY_FLOW, null)).toBe(false);
    expect(draftNeedsDiscardConfirmation(null, null)).toBe(false);
  });

  it("keeps the draft and starts nothing when the user cancels", async () => {
    const resetDraft = vi.fn(async () => undefined);
    const startNewSession = vi.fn();
    await startNewSessionWithGuard({
      flow: flowWithOutline(),
      activeSessionId: null,
      confirmDiscard: async () => false,
      resetDraft,
      startNewSession,
    });

    expect(resetDraft).not.toHaveBeenCalled();
    expect(startNewSession).not.toHaveBeenCalled();
  });

  it("clears the draft before the new session starts once confirmed", async () => {
    const calls: string[] = [];
    await startNewSessionWithGuard({
      flow: flowWithOutline(),
      activeSessionId: null,
      confirmDiscard: async () => {
        calls.push("confirm");
        return true;
      },
      resetDraft: async () => {
        calls.push("reset");
      },
      startNewSession: () => {
        calls.push("start");
      },
    });

    expect(calls).toEqual(["confirm", "reset", "start"]);
  });

  it("starts a new session without asking when a session is saved", async () => {
    const confirmDiscard = vi.fn(async () => true);
    const resetDraft = vi.fn(async () => undefined);
    const startNewSession = vi.fn();

    await startNewSessionWithGuard({
      flow: flowWithOutline(),
      activeSessionId: "session-a",
      confirmDiscard,
      resetDraft,
      startNewSession,
    });

    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(resetDraft).not.toHaveBeenCalled();
    expect(startNewSession).toHaveBeenCalledTimes(1);
  });

  it("starts a new session without asking when the draft holds no version", async () => {
    const confirmDiscard = vi.fn(async () => true);
    const startNewSession = vi.fn();

    await startNewSessionWithGuard({
      flow: null,
      activeSessionId: null,
      confirmDiscard,
      resetDraft: async () => undefined,
      startNewSession,
    });

    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(startNewSession).toHaveBeenCalledTimes(1);
  });
});
