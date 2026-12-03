import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PromptSessionSkillCard,
  PromptSessionSkillPrepareResult,
} from "@prompthub/shared/types";
import { usePromptSession } from "../../../src/renderer/components/prompt/usePromptSession";
import { useSettingsStore } from "../../../src/renderer/stores/settings.store";
import { installWindowMocks } from "../../helpers/window";

const chatCompletion = vi.hoisted(() => vi.fn());
const resolveReverseConfig = vi.hoisted(() => vi.fn());
vi.mock("../../../src/renderer/services/ai", () => ({ chatCompletion }));
vi.mock("../../../src/renderer/components/prompt/image-prompt-reverse-utils", () => ({
  resolveImagePromptReverseConfig: resolveReverseConfig,
}));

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
    chatCompletion.mockReset();
    resolveReverseConfig.mockReset();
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

  it("keeps image pixels out of the transcript and copies the list to the reply", async () => {
    const { chat } = install();
    const hook = renderHook(() => usePromptSession(32768, 11264));
    await waitFor(() => expect(hook.result.current.selectedSkillId).toBe("pack-1"));
    await waitFor(() => expect(hook.result.current.llmModelId).toBe("chat"));
    const attachments = [
      { id: "a1", role: "first" as const, fileName: "saved-first.png", label: "开场" },
      { id: "a2", role: "reference" as const, fileName: "saved-ref.png", label: "参考" },
    ];

    await act(async () => {
      await hook.result.current.sendMessage("按这两张图写一个开场", attachments);
    });

    const request = chat.mock.calls[0][0];
    expect(request.system).toContain("Attachment list:");
    expect(request.system).toContain("first frame: 开场");
    expect(request.system).toContain("pixels are not available");
    expect(request.messages).toEqual([
      { role: "user", content: "按这两张图写一个开场" },
    ]);
    expect(hook.result.current.messages[0].attachments).toEqual(attachments);
    expect(hook.result.current.messages[1].attachments).toEqual(attachments);
  });

  it("stores a selected image and clears the draft list once its turn is accepted", async () => {
    install();
    window.electron = {
      saveImageBuffer: vi.fn().mockResolvedValue("saved-first.png"),
    };
    const hook = renderHook(() => usePromptSession(32768, 11264));
    await waitFor(() => expect(hook.result.current.llmModelId).toBe("chat"));
    const file = new File([new Uint8Array([1, 2, 3])], "first frame.png", {
      type: "image/png",
    });
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => new Uint8Array([1, 2, 3]).buffer,
    });

    await act(async () => {
      await hook.result.current.addAttachmentFiles([file]);
    });
    expect(hook.result.current.draftAttachments).toEqual([
      expect.objectContaining({
        role: "reference",
        fileName: "saved-first.png",
        label: "first frame",
      }),
    ]);

    await act(async () => {
      await hook.result.current.sendMessage(
        "写一个开场",
        hook.result.current.draftAttachments,
      );
    });

    expect(hook.result.current.draftAttachments).toEqual([]);
  });

  it("describes an attachment with the vision route and keeps only text", async () => {
    install();
    window.electron = {
      saveImageBuffer: vi.fn().mockResolvedValue("saved-first.png"),
      readImageBase64: vi.fn().mockResolvedValue("QUJD"),
    };
    resolveReverseConfig.mockReturnValue({
      provider: "openai",
      apiProtocol: "openai",
      apiKey: "test-key",
      apiUrl: "https://example.com/v1",
      model: "vision-model",
      type: "chat",
    });
    chatCompletion.mockResolvedValue({ content: "  A courier under an awning.  " });
    const hook = renderHook(() => usePromptSession(32768, 11264));
    await waitFor(() => expect(hook.result.current.llmModelId).toBe("chat"));
    const file = new File([new Uint8Array([1, 2, 3])], "first frame.png", {
      type: "image/png",
    });
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => new Uint8Array([1, 2, 3]).buffer,
    });

    await act(async () => {
      await hook.result.current.addAttachmentFiles([file]);
    });
    const id = hook.result.current.draftAttachments[0].id;
    await act(async () => {
      await hook.result.current.describeAttachment(id);
    });

    expect(chatCompletion).toHaveBeenCalledOnce();
    const messageContent = chatCompletion.mock.calls[0][1][1].content;
    expect(JSON.stringify(messageContent)).toContain("data:image/png;base64,QUJD");
    expect(JSON.stringify(messageContent)).toContain('"detail":"auto"');
    expect(chatCompletion.mock.calls[0][2]).toMatchObject({ topK: 20 });
    expect(hook.result.current.draftAttachments[0].description).toBe(
      "A courier under an awning.",
    );
  });

  it("replays earlier attachment descriptions on a follow-up turn", async () => {
    const { chat } = install();
    const hook = renderHook(() => usePromptSession(32768, 11264));
    await waitFor(() => expect(hook.result.current.selectedSkillId).toBe("pack-1"));
    await waitFor(() => expect(hook.result.current.llmModelId).toBe("chat"));
    const attachment = {
      id: "a1",
      role: "reference" as const,
      fileName: "saved-ref.png",
      label: "参考",
      description: "A courier under a wet awning.",
    };

    await act(async () => {
      await hook.result.current.sendMessage("按参考图写开场", [attachment]);
    });
    await act(async () => {
      await hook.result.current.sendMessage("继续写第二场");
    });

    expect(chat.mock.calls[1][0].system).toContain("Earlier reference images");
    expect(chat.mock.calls[1][0].system).toContain(
      "A courier under a wet awning.",
    );
  });

it("changes the saved context tier and refuses to shrink below current use", async () => {
    install();
    const hook = renderHook(() =>
      usePromptSession(32768, 11264, "Visual references", 12000),
    );
    await waitFor(() => expect(hook.result.current.selectedSkillId).toBe("pack-1"));

    let accepted = false;
    act(() => {
      accepted = hook.result.current.setContextTokens(8192);
    });
    expect(accepted).toBe(false);
    expect(hook.result.current.contextTokens).toBe(32768);
    expect(hook.result.current.error).toMatch(/too small|tokens/);

    act(() => {
      accepted = hook.result.current.setContextTokens(16384);
    });
    expect(accepted).toBe(true);
    expect(hook.result.current.contextTokens).toBe(16384);
    expect(hook.result.current.budget.contextTokens).toBe(16384);
  });

  it("caps the session tier at the selected model context window", async () => {
    install();
    useSettingsStore.setState({
      aiModels: [{ ...chatModel(), contextWindow: 8192 }],
      modelRouteDefaults: { mainText: "chat" },
    } as Partial<ReturnType<typeof useSettingsStore.getState>>);
    const hook = renderHook(() => usePromptSession(32768));
    await waitFor(() => expect(hook.result.current.llmModelId).toBe("chat"));
    await waitFor(() => expect(hook.result.current.contextTokens).toBe(8192));
    expect(hook.result.current.contextTiers).toEqual([8192]);
    expect(hook.result.current.budget.contextTokens).toBe(8192);
  });

it("clamps the selected tier when the engine window shrinks", async () => {
    install();
    const hook = renderHook(
      ({ max }: { max: number }) => usePromptSession(max),
      { initialProps: { max: 32768 } },
    );
    await waitFor(() => expect(hook.result.current.llmModelId).toBe("chat"));

    act(() => {
      hook.result.current.setContextTokens(16384);
    });
    expect(hook.result.current.contextTokens).toBe(16384);

    hook.rerender({ max: 8192 });
    await waitFor(() => expect(hook.result.current.contextTokens).toBe(8192));
    expect(hook.result.current.contextNotice).toContain("8K");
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