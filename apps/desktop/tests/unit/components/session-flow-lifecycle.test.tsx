import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PromptScriptFlow } from "@prompthub/core/prompt-script-flow";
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
    const removed = await deleteSessionWithFlow({
      sessionId: "session-a",
      deleteSession: async (id) => {
        calls.push(`session:${id}`);
        return true;
      },
      deleteFlow: async (id) => {
        calls.push(`flow:${id}`);
      },
    });

    expect(removed).toBe(true);
    expect(calls).toEqual(["session:session-a", "flow:session-a"]);
  });

  it("keeps the stored flow when the session could not be removed", async () => {
    const deleteFlow = vi.fn(async () => undefined);
    const removed = await deleteSessionWithFlow({
      sessionId: "session-a",
      deleteSession: async () => false,
      deleteFlow,
    });

    expect(removed).toBe(false);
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

describe("new session draft guard", () => {
  it("asks before clearing a draft that is not attached to a session", () => {
    expect(draftNeedsDiscardConfirmation(flowWithOutline(), null)).toBe(true);
    // An id padded with whitespace is still no saved session.
    expect(draftNeedsDiscardConfirmation(flowWithOutline(), "  ")).toBe(true);
  });

  it("does not ask when the current session keeps its own flow", () => {
    expect(draftNeedsDiscardConfirmation(flowWithOutline(), "session-a")).toBe(false);
  });

  it("does not ask for a flow without versions or a missing flow", () => {
    expect(draftNeedsDiscardConfirmation(SETTINGS_ONLY_FLOW, null)).toBe(false);
    expect(draftNeedsDiscardConfirmation(null, null)).toBe(false);
  });

  it("keeps the draft and starts nothing when the user cancels", async () => {
    const resetDraft = vi.fn(async () => undefined);
    const startNewSession = vi.fn();
    const started = await startNewSessionWithGuard({
      flow: flowWithOutline(),
      activeSessionId: null,
      confirmDiscard: async () => false,
      resetDraft,
      startNewSession,
    });

    expect(started).toBe(false);
    expect(resetDraft).not.toHaveBeenCalled();
    expect(startNewSession).not.toHaveBeenCalled();
  });

  it("clears the draft before the new session starts once confirmed", async () => {
    const calls: string[] = [];
    const started = await startNewSessionWithGuard({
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

    expect(started).toBe(true);
    expect(calls).toEqual(["confirm", "reset", "start"]);
  });

  it("starts a new session without asking when a session is saved", async () => {
    const confirmDiscard = vi.fn(async () => true);
    const resetDraft = vi.fn(async () => undefined);
    const startNewSession = vi.fn();

    const started = await startNewSessionWithGuard({
      flow: flowWithOutline(),
      activeSessionId: "session-a",
      confirmDiscard,
      resetDraft,
      startNewSession,
    });

    expect(started).toBe(true);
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