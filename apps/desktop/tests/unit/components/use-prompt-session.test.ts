import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PromptSessionChatReply,
  PromptSessionChatRequest,
  PromptSessionChatStreamEvent,
  PromptSessionIPCReply,
  PromptSessionSkillCard,
  PromptSessionTokenCountRequest,
} from "@prompthub/shared/types";
import { usePromptSession } from "../../../src/renderer/components/prompt/usePromptSession";
import { LOCAL_LLAMA_MODEL_ID } from "../../../src/renderer/stores/settings/settings-ai-actions";
import { useSettingsStore } from "../../../src/renderer/stores/settings.store";

const card: PromptSessionSkillCard = {
  id: "pack-1",
  name: "Scene skill",
  sourcePath: "D:/skills/scene",
  description: "Scene method",
  files: [{ path: "SKILL.md", title: "Scene method", bytes: 10, tokens: 10 }],
  totalTokens: 10,
  entryPaths: ["SKILL.md"],
};

const countTokens = vi.fn(async (_request: PromptSessionTokenCountRequest) => ({
  ok: true as const,
  data: { tokens: 120, method: "tokenizer" },
}));
let chatReply: { content: string; truncated?: boolean } = { content: "Done." };
const chat = vi.fn(
  async (
    _request: PromptSessionChatRequest,
    _handlers?: {
      onEvent?: (event: PromptSessionChatStreamEvent) => void;
    },
  ): Promise<PromptSessionIPCReply<PromptSessionChatReply>> => ({
    ok: true,
    data: chatReply,
  }),
);
const cancel = vi.fn(async (_runId: string) => ({
  ok: true as const,
  data: { canceled: true },
}));
const getHistory = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  chatReply = { content: "Done." };
  Object.defineProperty(window, "api", {
    configurable: true,
    value: {
      promptSession: {
        listSkills: vi.fn(async () => ({
          ok: true as const,
          data: [{ id: "pack-1", name: "Scene skill", sourcePath: "D:/skills/scene" }],
        })),
        skillCard: vi.fn(async () => ({ ok: true as const, data: card })),
        prepareSkill: vi.fn(async () => ({
          ok: true as const,
          data: {
            card,
            file: card.files[0],
            content: "Skill body",
            plan: "按 Scene method 处理。",
            warnings: [],
            routeSource: "model" as const,
            promptTokens: 100,
            tokenMethod: "tokenizer" as const,
          },
        })),
        countTokens,
        chat,
        cancel,
        getHistory,
      },
    },
  });
  useSettingsStore.setState({
    aiModels: [{
      id: "chat",
      type: "chat",
      provider: "openai",
      apiProtocol: "openai",
      apiKey: "test-key",
      apiUrl: "https://example.com/v1",
      model: "gpt-4o-mini",
      isDefault: true,
    }],
    modelRouteDefaults: { mainText: "chat" },
  });
});

describe("usePromptSession chat ownership", () => {
  it("cancels the previous run and ignores its late events after a session switch", async () => {
    let finishChat: (value: {
      ok: false;
      error: { code: string; message: string };
    }) => void = () => undefined;
    const finish = new Promise<{
      ok: false;
      error: { code: string; message: string };
    }>((resolve) => {
      finishChat = resolve;
    });
    chat.mockImplementationOnce(async () => finish);

    const { result } = renderHook(() => usePromptSession(8192, null, "", 0));
    await waitFor(() => expect(result.current.selectedSkillId).toBe("pack-1"));

    let sending: Promise<void> = Promise.resolve();
    act(() => {
      sending = result.current.sendMessage("Write the opening scene.");
    });
    await waitFor(() => expect(chat).toHaveBeenCalledTimes(1));
    const handlers = chat.mock.calls[0]?.[1];
    act(() => handlers?.onEvent({ type: "delta", delta: "partial" }));
    expect(result.current.running).toBe(true);
    const runId = chat.mock.calls[0]?.[0]?.runId;
    expect(runId).toBeTruthy();

    act(() => result.current.startNewSession());

    expect(result.current.running).toBe(false);
    expect(cancel).toHaveBeenCalledWith(runId);

    act(() =>
      handlers?.onEvent({
        type: "stats",
        stats: { mode: "stream", source: "provider", firstTokenMs: 12 },
      }),
    );
    expect(result.current.streamStats).toBeNull();
    expect(result.current.firstTokenMs).toBeNull();

    await act(async () => {
      finishChat({
        ok: false,
        error: { code: "OLD_RUN", message: "the previous run failed" },
      });
      await sending;
    });

    expect(result.current.error).toBe("");
    expect(result.current.messages).toEqual([]);
    expect(result.current.running).toBe(false);
  });
});

describe("usePromptSession history reads", () => {
  it("ignores a stale history read after a newer session opened", async () => {
    const record = (id: string, text: string) => ({
      id,
      title: id,
      skillPackId: "pack-1",
      llmModelId: "chat",
      messages: [{ id: `${id}-m`, role: "user" as const, content: text }],
      materials: { terms: [], referenceIds: [] },
      createdAt: 1,
      updatedAt: 1,
    });
    let resolveFirst: (value: unknown) => void = () => undefined;
    getHistory
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(async () => ({ ok: true, data: record("s2", "second") }));

    const { result } = renderHook(() => usePromptSession(8192, null, "", 0));
    await waitFor(() => expect(result.current.selectedSkillId).toBe("pack-1"));

    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.loadSession("s1");
    });
    await act(async () => {
      await result.current.loadSession("s2");
    });
    expect(result.current.activeSessionId).toBe("s2");

    await act(async () => {
      resolveFirst({ ok: true, data: record("s1", "first") });
      await first;
    });

    expect(result.current.activeSessionId).toBe("s2");
    expect(result.current.messages[0]?.text).toBe("second");
  });
});

describe("usePromptSession materials", () => {
  it("sends the selected materials after the skill and charges them to the prompt budget", async () => {
    const materials = "Visual style references:\n- neon Hong Kong night";
    const { result } = renderHook(() => usePromptSession(8192, null, materials, 40));
    await waitFor(() => expect(result.current.selectedSkillId).toBe("pack-1"));

    await act(async () => {
      await result.current.sendMessage("Write the opening scene.");
    });

    expect(countTokens).toHaveBeenCalledTimes(1);
    const countedSystem = countTokens.mock.calls[0]?.[0]?.system ?? "";
    expect(countedSystem.indexOf("Skill body")).toBeLessThan(
      countedSystem.indexOf("Visual style references"),
    );
    expect(chat).toHaveBeenCalledTimes(1);
    const chatRequest = chat.mock.calls[0]?.[0];
    expect(chatRequest?.system).toContain("Visual style references:\n- neon Hong Kong night");
    expect(result.current.budget.materialTokens).toBe(40);
    expect(result.current.budget.messageTokens).toBeGreaterThan(0);
    expect(result.current.budget.outputReserve).toBe(4096);
    expect(result.current.budget.total).toBe(
      100 + 40 + result.current.budget.messageTokens + 4096,
    );
  });

  it("uses the local window instead of the GPU pool as the budget", async () => {
    useSettingsStore.setState({
      aiModels: [{
        id: LOCAL_LLAMA_MODEL_ID,
        type: "chat",
        provider: "llama",
        apiProtocol: "openai",
        apiKey: "",
        apiUrl: "http://127.0.0.1:8080/v1",
        model: "j27b",
        isDefault: true,
        capabilities: { chat: true },
      }],
      modelRouteDefaults: { mainText: LOCAL_LLAMA_MODEL_ID },
    });
    const { result } = renderHook(() =>
      usePromptSession(32768, 11264, "Visual style references:\n- neon", 12000),
    );
    await waitFor(() => expect(result.current.selectedSkillId).toBe("pack-1"));

    await act(async () => {
      await result.current.sendMessage("Write the opening scene.");
    });

    expect(result.current.budget.contextTokens).toBe(32768);
    expect(result.current.budget.fastPoolTokens).toBe(11264);
    expect(result.current.budget.hostKvActive).toBe(true);
    expect(result.current.overBudget).toBe(false);
  });

  it("marks the assistant message when the reply is truncated", async () => {
    chatReply = { content: "Partial scene", truncated: true };
    const { result } = renderHook(() => usePromptSession(8192, null, "", 0));
    await waitFor(() => expect(result.current.selectedSkillId).toBe("pack-1"));

    await act(async () => {
      await result.current.sendMessage("Write the opening scene.");
    });

    const assistant = result.current.messages.at(-1);
    expect(assistant?.role).toBe("assistant");
    expect(result.current.truncatedMessageIds[assistant?.id ?? ""]).toBe(true);
  });
});