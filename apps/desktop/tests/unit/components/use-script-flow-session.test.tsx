import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_UNIT_DURATION_SECONDS } from "@prompthub/core/prompt-script-flow";
import { useScriptFlow } from "../../../src/renderer/components/prompt/useScriptFlow";

const getScriptFlow = vi.fn();
const saveScriptFlow = vi.fn(async (flow: unknown, _flowId?: string) => ({
  ok: true as const,
  data: flow,
}));
const deleteScriptFlow = vi.fn();

/** Rows the mocked store no longer holds, so a reset reads back an empty flow. */
const deletedIds = new Set<string>();

const sessionFlow = {
  versions: {
    outline: [{ version: 1, text: "A", createdAt: "2026-12-02T00:00:00.000Z" }],
    script: [
      {
        version: 1,
        text: "S",
        createdAt: "2026-12-02T00:01:00.000Z",
        basedOn: { outline: 1 },
      },
    ],
    storyboard: [
      {
        version: 1,
        text: "B",
        createdAt: "2026-12-02T00:02:00.000Z",
        basedOn: { script: 1 },
      },
    ],
    unit: [],
  },
};

/** A promise the test resolves by hand, to hold a reply in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function installApi() {
  Object.defineProperty(window, "api", {
    configurable: true,
    value: { promptOrchestrator: { getScriptFlow, saveScriptFlow, deleteScriptFlow } },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  deletedIds.clear();
  getScriptFlow.mockImplementation(async (flowId?: string) => ({
    ok: true as const,
    data: flowId === "session-a" && !deletedIds.has(flowId) ? sessionFlow : null,
  }));
  deleteScriptFlow.mockImplementation(async (flowId: string) => {
    deletedIds.add(flowId);
    return { ok: true as const, data: true };
  });
  installApi();
});

describe("useScriptFlow session scope", () => {
  it("reads the draft row when no flow id is given", async () => {
    const { result } = renderHook(() => useScriptFlow());
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));
    expect(result.current.flowId).toBe("draft");
    expect(result.current.loadFailed).toBe(false);
  });

  it("reloads when the flow id changes", async () => {
    const { result, rerender } = renderHook(({ id }: { id: string }) => useScriptFlow(id), {
      initialProps: { id: "draft" },
    });
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));
    act(() => result.current.setStepContext("outline carried over from the draft"));
    rerender({ id: "session-a" });
    await waitFor(() => expect(result.current.flow?.versions.outline[0].text).toBe("A"));
    expect(getScriptFlow).toHaveBeenLastCalledWith("session-a");
    expect(result.current.flowId).toBe("session-a");
    // Step context belongs to the previous flow; it must not feed the next one.
    expect(result.current.stepContext).toBe("");
  });

  it("saves a version with run metadata and loads a version into the draft", async () => {
    const { result } = renderHook(() => useScriptFlow("session-a"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    act(() => result.current.loadVersionToDraft("A"));
    expect(result.current.draft).toBe("A");

    await act(async () => {
      await result.current.saveVersion("0-8s wide.", {
        modelId: "m",
        durationSeconds: 8,
        generatedAt: "2026-12-02T00:00:00.000Z",
      });
    });
    const saved = saveScriptFlow.mock.calls.at(-1)?.[0] as {
      versions: { unit: Array<{ run?: { modelId?: string } }> };
    };
    expect(saved.versions.unit[0].run?.modelId).toBe("m");
    expect(saveScriptFlow.mock.calls.at(-1)?.[1]).toBe("session-a");
  });

  it("persists the unit length into the flow settings it was loaded for", async () => {
    const { result } = renderHook(() => useScriptFlow());
    expect(result.current.durationSeconds).toBe(DEFAULT_UNIT_DURATION_SECONDS);

    act(() => result.current.setDurationSeconds(12));
    expect(result.current.durationSeconds).toBe(12);
    await waitFor(() => expect(saveScriptFlow).toHaveBeenCalled());
    const saved = saveScriptFlow.mock.calls.at(-1)?.[0] as {
      settings?: { durationSeconds?: number };
    };
    expect(saved.settings?.durationSeconds).toBe(12);
    expect(saveScriptFlow.mock.calls.at(-1)?.[1]).toBe("draft");
  });

  it("reloads the current flow on demand", async () => {
    const { result } = renderHook(() => useScriptFlow("session-a"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    getScriptFlow.mockClear();

    await act(async () => {
      await result.current.reload();
    });
    expect(getScriptFlow).toHaveBeenCalledWith("session-a");
  });

  it("reloads a targeted flow id and adopts it before the displayed id flips", async () => {
    const { result } = renderHook(() => useScriptFlow("draft"));
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));
    getScriptFlow.mockClear();

    await act(async () => {
      await result.current.reload("session-a");
    });

    // The reload follows the id it was given, not the draft the hook still shows.
    expect(getScriptFlow).toHaveBeenCalledWith("session-a");
    expect(result.current.flow?.versions.outline[0].text).toBe("A");
  });

  it("stops autosave when the stored flow could not be read", async () => {
    getScriptFlow.mockImplementation(async () => ({
      ok: false as const,
      error: { message: "Script flow row is corrupt" },
    }));
    const { result } = renderHook(() => useScriptFlow());
    await waitFor(() => expect(result.current.loadFailed).toBe(true));
    expect(result.current.error).toBe("Script flow row is corrupt");

    act(() => result.current.setShotCount(4));
    await act(async () => {
      await result.current.saveVersion("A retyped outline");
    });
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(saveScriptFlow).not.toHaveBeenCalled();
    // A blocked save must keep telling the user why, not clear the read error.
    expect(result.current.error).toBe("Script flow row is corrupt");
  });

  it("clears the read error after a successful reload", async () => {
    getScriptFlow.mockImplementationOnce(async () => ({
      ok: false as const,
      error: { message: "Script flow row is corrupt" },
    }));
    const { result } = renderHook(() => useScriptFlow("draft"));
    await waitFor(() => expect(result.current.loadFailed).toBe(true));
    expect(result.current.error).toBe("Script flow row is corrupt");

    await act(async () => {
      await result.current.reload();
    });

    expect(result.current.loadFailed).toBe(false);
    expect(result.current.error).toBe("");
  });

  it("rejects an out-of-range or fractional unit length without changing the flow", async () => {
    const { result } = renderHook(() => useScriptFlow());
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));
    expect(result.current.flow).toBeNull();

    for (const invalid of [0, 7.5]) {
      act(() => result.current.setDurationSeconds(invalid));
      expect(result.current.durationSeconds).toBe(DEFAULT_UNIT_DURATION_SECONDS);
      expect(result.current.flow).toBeNull();
      // The typed error code is kept so the UI can name the rule that failed.
      expect(result.current.error).toContain("SCRIPT_DURATION_INVALID");
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(saveScriptFlow).not.toHaveBeenCalled();
  });

  it("does not flush a pending edit while the stored flow is unreadable", async () => {
    const { result } = renderHook(() => useScriptFlow());
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    // A debounced write is queued while the flow is still readable.
    act(() => result.current.setShotCount(4));
    getScriptFlow.mockImplementationOnce(async () => ({
      ok: false as const,
      error: { message: "Script flow row is corrupt" },
    }));
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.loadFailed).toBe(true);

    await act(async () => {
      await result.current.flush();
    });
    expect(saveScriptFlow).not.toHaveBeenCalled();
  });

  it("drops a debounced write whose timer fires after the stored flow became unreadable", async () => {
    const { result } = renderHook(() => useScriptFlow());
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    // Fake timers keep the debounce deterministic: 400 ms in the hook, advanced past it here.
    vi.useFakeTimers();
    try {
      // Control: while the row is readable the same debounce does write.
      act(() => result.current.setShotCount(4));
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      expect(saveScriptFlow).toHaveBeenCalledTimes(1);
      saveScriptFlow.mockClear();

      // Queue a second write, then fail the read before its timer fires.
      act(() => result.current.setShotCount(6));
      getScriptFlow.mockImplementationOnce(async () => ({
        ok: false as const,
        error: { message: "Script flow row is corrupt" },
      }));
      await act(async () => {
        await result.current.reload();
      });
      expect(result.current.loadFailed).toBe(true);

      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      expect(saveScriptFlow).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores a read reply that arrives after the flow id changed", async () => {
    const draftReply = deferred<{ ok: true; data: unknown }>();
    getScriptFlow.mockImplementationOnce(() => draftReply.promise);
    const { result, rerender } = renderHook(({ id }: { id: string }) => useScriptFlow(id), {
      initialProps: { id: "draft" },
    });
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));

    rerender({ id: "session-a" });
    await waitFor(() => expect(result.current.flow?.versions.outline[0].text).toBe("A"));

    // The draft read finishes late; its stale flow must not replace session-a.
    await act(async () => {
      draftReply.resolve({
        ok: true,
        data: {
          versions: {
            outline: [{ version: 1, text: "stale draft", createdAt: "2026-12-01T00:00:00.000Z" }],
            script: [],
            storyboard: [],
            unit: [],
          },
        },
      });
    });

    expect(result.current.flow?.versions.outline[0].text).toBe("A");
  });

  it("ignores a save reply that resolves after the flow id changed", async () => {
    const pendingSave = deferred<{ ok: true; data: unknown }>();
    saveScriptFlow.mockImplementationOnce(() => pendingSave.promise);
    const { result, rerender } = renderHook(({ id }: { id: string }) => useScriptFlow(id), {
      initialProps: { id: "session-a" },
    });
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    let saveDone: Promise<void> = Promise.resolve();
    act(() => {
      saveDone = result.current.saveVersion("A revised outline");
    });

    // Switch away while the save is still in flight; the draft row reads empty.
    rerender({ id: "draft" });
    await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));
    expect(result.current.flow).toBeNull();

    // The old save lands with flow A's document; it must not become draft's state.
    await act(async () => {
      pendingSave.resolve({
        ok: true,
        data: {
          versions: {
            outline: [{ version: 9, text: "stale session", createdAt: "2026-12-01T00:00:00.000Z" }],
            script: [],
            storyboard: [],
            unit: [],
          },
        },
      });
      await saveDone;
    });

    expect(result.current.flow).toBeNull();
    expect(result.current.versions).toEqual([]);
  });

  it("deletes the current flow and starts again from an empty one", async () => {
    const { result } = renderHook(() => useScriptFlow("session-a"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    await act(async () => {
      await result.current.resetFlow();
    });

    expect(deleteScriptFlow).toHaveBeenCalledWith("session-a");
    expect(result.current.flow).toBeNull();
    expect(result.current.loadFailed).toBe(false);
    expect(getScriptFlow).toHaveBeenLastCalledWith("session-a");
  });
});

describe("useScriptFlow per-stage drafts", () => {
  it("keeps an outline draft when the user switches to the script stage and back", async () => {
    const { result } = renderHook(() => useScriptFlow("session-a"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    act(() => result.current.setStage("outline"));

    act(() => result.current.setDraft("Outline draft in progress."));
    act(() => result.current.setStage("script"));
    // The outline text must not follow the user into the script editor.
    expect(result.current.draft).toBe("");

    act(() => result.current.setDraft("Script draft in progress."));
    act(() => result.current.setStage("outline"));
    expect(result.current.draft).toBe("Outline draft in progress.");

    act(() => result.current.setStage("script"));
    expect(result.current.draft).toBe("Script draft in progress.");
  });

  it("saves the script draft as the script version and leaves the outline draft alone", async () => {
    const { result } = renderHook(() => useScriptFlow("session-a"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    act(() => result.current.setStage("outline"));

    act(() => result.current.setDraft("An untouched outline draft."));
    act(() => result.current.setStage("script"));
    act(() => result.current.setDraft("INT. MARKET - NIGHT: the courier runs."));

    await act(async () => {
      await result.current.saveVersion();
    });

    const saved = saveScriptFlow.mock.calls.at(-1)?.[0] as {
      versions: { outline: Array<{ text: string }>; script: Array<{ text: string }> };
    };
    expect(saved.versions.script.at(-1)?.text).toBe("INT. MARKET - NIGHT: the courier runs.");
    // The script save must not carry the outline draft into the outline chain.
    expect(saved.versions.outline).toHaveLength(1);
    expect(saved.versions.outline[0].text).toBe("A");

    act(() => result.current.setStage("outline"));
    expect(result.current.draft).toBe("An untouched outline draft.");
  });

  it("keeps the generated text in the editor after it became a version", async () => {
    const { result } = renderHook(() => useScriptFlow("session-a"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    act(() => result.current.setStage("script"));
    await act(async () => {
      await result.current.saveVersion("A generated script.");
    });

    // The output stays visible and equals the latest script version, so the
    // workbench can keep the Save action disabled until the user edits it.
    expect(result.current.draft).toBe("A generated script.");
    // Stage versions are listed newest first.
    expect(result.current.versions[0]?.text).toBe("A generated script.");
  });

  it("clears every stage draft when the flow scope changes", async () => {
    const { result, rerender } = renderHook(({ id }: { id: string }) => useScriptFlow(id), {
      initialProps: { id: "session-a" },
    });
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    act(() => result.current.setDraft("Outline draft in progress."));

    rerender({ id: "draft" });
    await waitFor(() => expect(getScriptFlow).toHaveBeenLastCalledWith("draft"));

    expect(result.current.draft).toBe("");
    act(() => result.current.setStage("outline"));
    expect(result.current.draft).toBe("");
  });
});