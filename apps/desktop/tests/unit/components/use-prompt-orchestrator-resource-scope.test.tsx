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

interface InstallOptions {
  stored?: Record<string, unknown>;
}

function install(options: InstallOptions = {}) {
  const run = vi.fn().mockResolvedValue({
    ok: false,
    error: { code: "CANCELLED", message: "stopped" },
  });
  installWindowMocks({
    api: {
      promptOrchestrator: {
        getWorkspaceState: vi.fn().mockResolvedValue({
          ok: true,
          data: {
            prefabTerms: [],
            modelId: "",
            loraIds: "",
            ...(options.stored ?? {}),
          },
        }),
        saveWorkspaceState: vi.fn().mockResolvedValue({ ok: true, data: {} }),
        run,
      },
    },
  });
  return { run };
}

describe("orchestrator resource scope across task types", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSettingsStore.setState({
      aiModels: [chatModel()],
      modelRouteDefaults: { mainText: "chat" },
    } as Partial<ReturnType<typeof useSettingsStore.getState>>);
  });

  it("keeps the writing layer and omits removed knowledge and color card selections", async () => {
    const { run } = install({
      stored: {
        systemLayerText: "冷调硬光，固定机位。",
        knowledgePackIds: ["pack-1"],
        knowledgeModuleIds: ["module-1"],
        referenceItemIds: ["ref-1"],
      },
    });

    const hook = renderHook(() => usePromptOrchestratorWorkbench());
    await waitFor(() =>
      expect(hook.result.current.systemLayer).toBe("冷调硬光，固定机位。"),
    );
    act(() => hook.result.current.setSkill("minimaxH3"));
    expect(hook.result.current.mode).toBe("video-text");
    act(() => hook.result.current.setPrompt("a duel"));
    await act(async () => {
      await hook.result.current.run();
    });

    expect(run).toHaveBeenCalledOnce();
    const input = run.mock.calls[0][0].input;
    expect(input.mode).toBe("video-text");
    expect(input.systemPromptLayer).toBe("冷调硬光，固定机位。");
    expect(input.knowledgeModules).toBeUndefined();
    expect(input.referenceStyles).toBeUndefined();
  });

  it("never sends the hidden image-only artist pipeline to a video run", async () => {
    const { run } = install();

    const hook = renderHook(() => usePromptOrchestratorWorkbench());
    act(() => hook.result.current.setTargetPipeline("anima"));
    act(() => hook.result.current.setSkill("minimaxH3"));
    act(() => hook.result.current.setPrompt("a duel"));
    await act(async () => {
      await hook.result.current.run();
    });

    const input = run.mock.calls[0][0].input;
    expect(input.targetPipeline).toBeUndefined();
  });

  it("keeps the artist pipeline for an image run", async () => {
    const { run } = install();

    const hook = renderHook(() => usePromptOrchestratorWorkbench());
    act(() => hook.result.current.setTargetPipeline("anima"));
    act(() => hook.result.current.setPrompt("a duel"));
    await act(async () => {
      await hook.result.current.run();
    });

    const input = run.mock.calls[0][0].input;
    expect(input.mode).toBe("expand");
    expect(input.targetPipeline).toBe("anima");
  });
});