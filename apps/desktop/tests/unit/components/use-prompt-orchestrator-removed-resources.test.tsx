import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePromptOrchestratorWorkbench } from "../../../src/renderer/components/prompt/usePromptOrchestratorWorkbench";
import { useSettingsStore } from "../../../src/renderer/stores/settings.store";
import { installWindowMocks } from "../../helpers/window";

function chatModel() {
  return {
    id: "chat",
    type: "chat" as const,
    provider: "openai",
    apiProtocol: "openai" as const,
    apiKey: "test-key",
    apiUrl: "https://example.com/v1",
    model: "gpt-4o-mini",
    isDefault: true,
  };
}

describe("removed knowledge packs, color cards and shared facts", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSettingsStore.setState({
      aiModels: [chatModel()],
      modelRouteDefaults: { mainText: "chat" },
    } as Partial<ReturnType<typeof useSettingsStore.getState>>);
  });

  it("does not load or inject removed resources, and stale ids do not block a run", async () => {
    const listPacks = vi.fn().mockResolvedValue({ ok: true, data: [] });
    const listModules = vi.fn().mockResolvedValue({ ok: true, data: [] });
    const listReferences = vi.fn().mockResolvedValue({ ok: true, data: [] });
    const saveWorkspaceState = vi.fn().mockResolvedValue({ ok: true, data: {} });
    const run = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: "CANCELLED", message: "stopped" },
    });
    installWindowMocks({
      api: {
        promptKnowledge: { listPacks, listModules },
        promptReference: { list: listReferences },
        promptOrchestrator: {
          getWorkspaceState: vi.fn().mockResolvedValue({
            ok: true,
            data: {
              prefabTerms: [],
              modelId: "",
              loraIds: "",
              knowledgePackIds: ["pack-1"],
              knowledgeModuleIds: ["module-1"],
              knowledgeContractGroup: "script",
              referenceItemIds: ["ref-1"],
              sharedSemantics: {
                subject: "courier",
                lighting: "cold hard key light",
                constraints: ["no text"],
              },
            },
          }),
          saveWorkspaceState,
          run,
        },
      },
    });

    const hook = renderHook(() => usePromptOrchestratorWorkbench());
    await waitFor(() => expect(hook.result.current.canRun).toBe(false));

    expect(listPacks).not.toHaveBeenCalled();
    expect(listModules).not.toHaveBeenCalled();
    expect(listReferences).not.toHaveBeenCalled();
    expect("knowledgePacks" in hook.result.current).toBe(false);
    expect("referenceItems" in hook.result.current).toBe(false);

    act(() => hook.result.current.setPrompt("a duel"));
    await waitFor(() => expect(hook.result.current.canRun).toBe(true));

    await act(async () => {
      await hook.result.current.run();
    });
    expect(run).toHaveBeenCalledOnce();
    const input = run.mock.calls[0][0].input;
    expect(input.knowledgeModules).toBeUndefined();
    expect(input.referenceStyles).toBeUndefined();
    expect(input.sharedSemantics).toBeUndefined();

    await waitFor(() => {
      const payloads = saveWorkspaceState.mock.calls.map((call) => call[0]);
      const last = payloads[payloads.length - 1];
      expect(last?.knowledgePackIds).toEqual(["pack-1"]);
      expect(last?.knowledgeModuleIds).toEqual(["module-1"]);
      expect(last?.knowledgeContractGroup).toBe("script");
      expect(last?.referenceItemIds).toEqual(["ref-1"]);
      expect(last?.sharedSemantics).toEqual({
        subject: "courier",
        lighting: "cold hard key light",
        constraints: ["no text"],
      });
    }, { timeout: 3000 });
  });
});