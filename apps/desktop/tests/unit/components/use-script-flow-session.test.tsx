import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
    rerender({ id: "session-a" });
    await waitFor(() => expect(result.current.flow?.versions.outline[0].text).toBe("A"));
    expect(getScriptFlow).toHaveBeenLastCalledWith("session-a");
    expect(result.current.flowId).toBe("session-a");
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
    expect(result.current.durationSeconds).toBe(8);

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