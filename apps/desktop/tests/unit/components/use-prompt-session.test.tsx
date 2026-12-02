import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PromptSessionSkillCard,
  PromptSessionSkillPrepareResult,
} from "@prompthub/shared/types";
import { usePromptSession } from "../../../src/renderer/components/prompt/usePromptSession";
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

const CARD: PromptSessionSkillCard = {
  id: "pack-1",
  name: "Skill-Film",
  sourcePath: "G:\\skills\\film",
  description: "影视创作知识库",
  files: [{ path: "小说篇.md", title: "小说篇", bytes: 100, tokens: 200 }],
  totalTokens: 200,
  entryPaths: ["小说篇.md"],
};

const PREPARED: PromptSessionSkillPrepareResult = {
  card: CARD,
  file: CARD.files[0],
  content: "# 小说篇\n先定档位，再写四拍。",
  plan: "按小说篇处理。",
  warnings: [],
  routeSource: "fallback",
  promptTokens: 200,
  tokenMethod: "tokenizer",
};

function install(overrides?: {
  prepareSkill?: ReturnType<typeof vi.fn>;
}) {
  const prepareSkill =
    overrides?.prepareSkill ??
    vi.fn().mockResolvedValue({ ok: true, data: PREPARED });
  const chat = vi.fn().mockResolvedValue({ ok: true, data: { content: "第一拍：信使在雨夜送信。" } });
  const countTokens = vi.fn().mockResolvedValue({ ok: true, data: { tokens: 200, method: "tokenizer" } });
  installWindowMocks({
    api: {
      promptSession: {
        listSkills: vi.fn().mockResolvedValue({
          ok: true,
          data: [{ id: "pack-1", name: "Skill-Film", sourcePath: "G:\\skills\\film" }],
        }),
        skillCard: vi.fn().mockResolvedValue({ ok: true, data: CARD }),
        prepareSkill,
        chat,
        countTokens,
      },
    },
  });
  return { prepareSkill, chat, countTokens };
}

describe("usePromptSession skill chat", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSettingsStore.setState({
      aiModels: [chatModel()],
      modelRouteDefaults: { mainText: "chat" },
    } as Partial<ReturnType<typeof useSettingsStore.getState>>);
  });

  it("prepares the selected skill for a stage without adding a chat message", async () => {
    const { prepareSkill } = install();
    const hook = renderHook(() => usePromptSession(32768, 11264));
    await waitFor(() => expect(hook.result.current.selectedSkillId).toBe("pack-1"));
    const before = hook.result.current.messages.length;

    let prepared: Awaited<ReturnType<typeof hook.result.current.prepareForStage>> = null;
    await act(async () => {
      prepared = await hook.result.current.prepareForStage("写一个大纲");
    });

    expect(prepareSkill).toHaveBeenCalledWith(expect.objectContaining({
      packId: "pack-1",
      userMessage: "写一个大纲",
      llmModelId: "chat",
    }));
    expect(prepared?.content).toContain("先定档位");
    expect(hook.result.current.messages).toHaveLength(before);
  });

  it("reports the Skill prepare failure that stopped a stage run", async () => {
    const prepareSkill = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: "prepare", message: "the Skill pack could not be read" },
    });
    install({ prepareSkill });
    const hook = renderHook(() => usePromptSession(32768, 11264));
    await waitFor(() => expect(hook.result.current.selectedSkillId).toBe("pack-1"));
    await waitFor(() => expect(hook.result.current.llmModelId).toBe("chat"));

    let prepared: Awaited<ReturnType<typeof hook.result.current.prepareForStage>> = null;
    await act(async () => {
      prepared = await hook.result.current.prepareForStage("写一个大纲");
    });

    expect(prepared).toBeNull();
    // The flow workspace shows this reason; Generate must not fail silently.
    expect(hook.result.current.prepareError).toBe("the Skill pack could not be read");
    expect(hook.result.current.error).toBe("the Skill pack could not be read");
  });

  it("loads the skill card, routes the first message and sends the skill content", async () => {
    const { prepareSkill, chat } = install();
    const hook = renderHook(() => usePromptSession(32768, 11264));
    await waitFor(() => expect(hook.result.current.selectedSkillId).toBe("pack-1"));
    await waitFor(() => expect(hook.result.current.card?.name).toBe("Skill-Film"));
    await waitFor(() => expect(hook.result.current.llmModelId).toBe("chat"));

    await act(async () => {
      await hook.result.current.sendMessage("写一个四拍大纲");
    });

    expect(prepareSkill).toHaveBeenCalledWith(expect.objectContaining({
      packId: "pack-1",
      userMessage: "写一个四拍大纲",
      llmModelId: "chat",
    }));
    expect(chat).toHaveBeenCalledOnce();
    const request = chat.mock.calls[0][0];
    expect(request.maxTokens).toBe(4096);
    expect(request.system).toContain("先定档位");
    expect(request.messages).toEqual([{ role: "user", content: "写一个四拍大纲" }]);
    expect(hook.result.current.plan).toBe("按小说篇处理。");
    expect(hook.result.current.messages).toHaveLength(2);
    expect(hook.result.current.messages[1].text).toContain("信使");
  });

  it("keeps the loaded card when the same skill is selected again", async () => {
    install();
    const hook = renderHook(() => usePromptSession(32768, 11264));
    await waitFor(() => expect(hook.result.current.card?.name).toBe("Skill-Film"));

    act(() => hook.result.current.selectSkill(hook.result.current.selectedSkillId));

    expect(hook.result.current.card?.name).toBe("Skill-Film");
  });

  it("blocks a send when the loaded skill exceeds the context budget", async () => {
    const { chat } = install();
    const hook = renderHook(() => usePromptSession(500));
    await waitFor(() => expect(hook.result.current.selectedSkillId).toBe("pack-1"));
    await act(async () => {
      await hook.result.current.sendMessage("写大纲");
    });
    expect(chat).not.toHaveBeenCalled();
    expect(hook.result.current.error).toMatch(/KV pool|tokens/);
  });
});