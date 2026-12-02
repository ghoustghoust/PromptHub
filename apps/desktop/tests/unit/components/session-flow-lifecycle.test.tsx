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
  it("flushes the current flow before removing the session", async () => {
    const calls: string[] = [];
    await deleteSessionWithFlow({
      sessionId: "session-a",
      flushFlow: async () => {
        calls.push("flush");
      },
      deleteSession: async (id) => {
        calls.push(`session:${id}`);
        return true;
      },
    });

    // A queued debounced edit belongs to the row the session handler removes,
    // so it lands before the delete and cannot recreate a removed row.
    expect(calls).toEqual(["flush", "session:session-a"]);
  });

  it("does not remove the flow itself when the session could not be removed", async () => {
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
        flushFlow: result.current.flush,
        deleteSession: async () => false,
      });
    });

    expect(deleteScriptFlow).not.toHaveBeenCalled();
  });

  it("leaves flow removal to the session handler that also removes the session row", async () => {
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
        flushFlow: result.current.flush,
        deleteSession: async () => true,
      });
    });

    // The delete handler removes the flow in the same transaction as the
    // session; a second renderer delete would be a competing removal path.
    expect(deleteScriptFlow).not.toHaveBeenCalled();
  });
});

describe("session flow scope after deletion", () => {
  /** Serves stored rows by id and records the writes the hook makes. */
  function mockOrchestrator(rows: Map<string, PromptScriptFlow>) {
    const getScriptFlow = vi.fn(async (id?: string) => ({
      ok: true as const,
      data: rows.get(id ?? SCRIPT_FLOW_DRAFT_ID) ?? null,
    }));
    const saveScriptFlow = vi.fn(async (flow: PromptScriptFlow, _flowId?: string) => ({
      ok: true as const,
      data: flow,
    }));
    const deleteScriptFlow = vi.fn(async (id: string) => {
      rows.delete(id);
      return { ok: true as const, data: true };
    });
    installWindowMocks({
      api: {
        promptOrchestrator: { getScriptFlow, saveScriptFlow, deleteScriptFlow },
      },
    });
    return { getScriptFlow, saveScriptFlow, deleteScriptFlow };
  }

  it("saves the next version to the draft after the active session is removed", async () => {
    const rows = new Map<string, PromptScriptFlow>([["session-a", flowWithOutline()]]);
    const { getScriptFlow, saveScriptFlow } = mockOrchestrator(rows);

    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string | null }) => useSessionFlow(sessionId),
      { initialProps: { sessionId: "session-a" as string | null } },
    );
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    // The session is gone, so the workbench drops its id and the hook re-scopes.
    rerender({ sessionId: null });
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith(SCRIPT_FLOW_DRAFT_ID));

    await act(async () => {
      await result.current.saveVersion("A new beat.");
    });

    // The removed row must not be re-adopted: its next write belongs to the draft.
    expect(saveScriptFlow).toHaveBeenLastCalledWith(expect.anything(), SCRIPT_FLOW_DRAFT_ID);
    expect(saveScriptFlow.mock.calls.map((call) => call[1])).not.toContain("session-a");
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
    const flushFlow = vi.fn(async () => undefined);
    const resetDraft = vi.fn(async () => undefined);
    const startNewSession = vi.fn();
    await startNewSessionWithGuard({
      flow: flowWithOutline(),
      activeSessionId: null,
      flushFlow,
      confirmDiscard: async () => false,
      resetDraft,
      startNewSession,
    });

    // A pending debounced edit is still written before the user decides.
    expect(flushFlow).toHaveBeenCalledTimes(1);
    expect(resetDraft).not.toHaveBeenCalled();
    expect(startNewSession).not.toHaveBeenCalled();
  });

  it("clears the draft before the new session starts once confirmed", async () => {
    const calls: string[] = [];
    await startNewSessionWithGuard({
      flow: flowWithOutline(),
      activeSessionId: null,
      flushFlow: async () => {
        calls.push("flush");
      },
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

    expect(calls).toEqual(["flush", "confirm", "reset", "start"]);
  });

  it("starts a new session without asking when a session is saved", async () => {
    const confirmDiscard = vi.fn(async () => true);
    const resetDraft = vi.fn(async () => undefined);
    const startNewSession = vi.fn();

    await startNewSessionWithGuard({
      flow: flowWithOutline(),
      activeSessionId: "session-a",
      flushFlow: async () => undefined,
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
      flushFlow: async () => undefined,
      confirmDiscard,
      resetDraft: async () => undefined,
      startNewSession,
    });

    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(startNewSession).toHaveBeenCalledTimes(1);
  });
});
