import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createPromptFlow } from "@prompthub/core/prompt-flow";
import { parsePromptFlowTemplate } from "@prompthub/core/prompt-flow-template";
import type { PromptFlow, PromptSessionIPCReply } from "@prompthub/shared/types";
import {
  deleteSessionWithFlow,
  draftNeedsDiscardConfirmation,
  startNewSessionWithGuard,
} from "../../../src/renderer/components/prompt/session-flow-lifecycle";
import { usePromptFlow } from "../../../src/renderer/components/prompt/usePromptFlow";
import { installWindowMocks } from "../../helpers/window";

/** One dependency-free step: a flow the legacy session scope can save into. */
const template = parsePromptFlowTemplate({
  id: "cleanup",
  title: "Cleanup",
  version: 1,
  steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }],
});

type FlowReply = PromptSessionIPCReply<PromptFlow | null>;
type SaveReply = PromptSessionIPCReply<PromptFlow>;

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

    // A queued edit belongs to the row the session handler removes, so it lands
    // before the delete and cannot recreate a removed row.
    expect(calls).toEqual(["flush", "session:session-a"]);
  });

  it("leaves flow removal to the session handler that also removes the session row", async () => {
    // The orchestrator flow delete belongs to the orchestrator workspace; a
    // second renderer delete for a session flow would be a competing path.
    const deleteScriptFlow = vi.fn(async () => ({ ok: true as const, data: true }));
    installWindowMocks({ api: { promptOrchestrator: { deleteScriptFlow } } });

    await deleteSessionWithFlow({
      sessionId: "session-a",
      flushFlow: async () => undefined,
      deleteSession: async () => false,
    });

    expect(deleteScriptFlow).not.toHaveBeenCalled();
  });
});

describe("session flow scope after deletion", () => {
  it("saves the next version to the draft after the active session is removed", async () => {
    const getFlow = vi.fn(async (id?: string | null): Promise<FlowReply> => ({
      ok: true,
      data: id === "session-a" ? createPromptFlow(template) : null,
    }));
    const saveFlow = vi.fn(
      async (flow: PromptFlow, _id?: string | null): Promise<SaveReply> => ({
        ok: true,
        data: flow,
      }),
    );
    installWindowMocks({ api: { promptSession: { getFlow, saveFlow } } });

    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string | null }) =>
        usePromptFlow(sessionId),
      { initialProps: { sessionId: "session-a" as string | null } },
    );
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    // The session is gone, so the workbench drops its id and the hook re-scopes.
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(template),
    }));
    rerender({ sessionId: null });
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith(null));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    await act(async () => {
      await result.current.saveVersion("A new beat.");
    });

    // The removed row must not be re-adopted: its next write belongs to the draft.
    expect(saveFlow.mock.calls.at(-1)?.[1]).toBeNull();
    expect(saveFlow.mock.calls.map((call) => call[1])).not.toContain(
      "session-a",
    );
    expect(result.current.versions("a")[0]?.text).toBe("A new beat.");
  });
});

describe("new session draft guard", () => {
  it("asks before clearing a draft that is not attached to a session", () => {
    expect(draftNeedsDiscardConfirmation(null, true)).toBe(true);
    // An id padded with whitespace is still no saved session.
    expect(draftNeedsDiscardConfirmation("  ", true)).toBe(true);
  });

  it("does not ask when the current session keeps its own flow", () => {
    expect(draftNeedsDiscardConfirmation("session-a", true)).toBe(false);
  });

  it("treats the draft row id as no saved session", () => {
    // The flow hook maps this id to the draft row, so its versions are a draft.
    expect(draftNeedsDiscardConfirmation("draft", true)).toBe(true);
  });

  it("does not ask for a draft without versions", () => {
    expect(draftNeedsDiscardConfirmation(null, false)).toBe(false);
    expect(draftNeedsDiscardConfirmation("session-a", false)).toBe(false);
  });

  it("keeps the draft and starts nothing when the user cancels", async () => {
    const flushFlow = vi.fn(async () => undefined);
    const discardDraft = vi.fn(async () => undefined);
    const startNewSession = vi.fn();
    await startNewSessionWithGuard({
      activeSessionId: null,
      draftHasContent: true,
      flushFlow,
      confirmDiscard: async () => false,
      discardDraft,
      startNewSession,
    });

    // Queued edits are still written before the user decides.
    expect(flushFlow).toHaveBeenCalledTimes(1);
    expect(discardDraft).not.toHaveBeenCalled();
    expect(startNewSession).not.toHaveBeenCalled();
  });

  it("clears the draft before the new session starts once confirmed", async () => {
    const calls: string[] = [];
    await startNewSessionWithGuard({
      activeSessionId: null,
      draftHasContent: true,
      flushFlow: async () => {
        calls.push("flush");
      },
      confirmDiscard: async () => {
        calls.push("confirm");
        return true;
      },
      discardDraft: async () => {
        calls.push("discard");
      },
      startNewSession: () => {
        calls.push("start");
      },
    });

    expect(calls).toEqual(["flush", "confirm", "discard", "start"]);
  });

  it("starts a new session without asking when a session is saved", async () => {
    const confirmDiscard = vi.fn(async () => true);
    const discardDraft = vi.fn(async () => undefined);
    const startNewSession = vi.fn();

    await startNewSessionWithGuard({
      activeSessionId: "session-a",
      draftHasContent: true,
      flushFlow: async () => undefined,
      confirmDiscard,
      discardDraft,
      startNewSession,
    });

    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(discardDraft).not.toHaveBeenCalled();
    expect(startNewSession).toHaveBeenCalledTimes(1);
  });

  it("starts a new session without asking when the draft holds no version", async () => {
    const confirmDiscard = vi.fn(async () => true);
    const startNewSession = vi.fn();

    await startNewSessionWithGuard({
      activeSessionId: null,
      draftHasContent: false,
      flushFlow: async () => undefined,
      confirmDiscard,
      discardDraft: async () => undefined,
      startNewSession,
    });

    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(startNewSession).toHaveBeenCalledTimes(1);
  });
});