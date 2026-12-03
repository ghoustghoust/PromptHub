import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PromptSessionChatRequest,
  PromptSessionIPCReply,
  PromptSessionRecord,
  PromptSessionSaveRequest,
  PromptSessionSkillCard,
  PromptSessionTokenCountRequest,
} from "@prompthub/shared/types";
import { usePromptSession } from "../../../src/renderer/components/prompt/usePromptSession";
import { useSettingsStore } from "../../../src/renderer/stores/settings.store";
import { installWindowMocks } from "../../helpers/window";

const CARD: PromptSessionSkillCard = {
  id: "pack-1",
  name: "Skill-Film",
  sourcePath: "D:/skills/film",
  description: "Film method",
  files: [{ path: "剧本篇.md", title: "剧本篇", bytes: 100, tokens: 100 }],
  totalTokens: 100,
  entryPaths: ["剧本篇.md"],
};

const RECORD: PromptSessionRecord = {
  id: "s1",
  title: "雨夜信使",
  skillPackId: "pack-1",
  llmModelId: "chat",
  messages: [
    { id: "m1", role: "user", content: "写一个雨夜场景" },
    { id: "m2", role: "assistant", content: "场景一：雨夜。", truncated: true },
  ],
  materials: {
    terms: [],
    referenceIds: ["ref-1"],
  },
  route: {
    filePath: "剧本篇.md",
    plan: "按剧本篇处理。",
    routeSource: "model",
    warnings: [],
    promptTokens: 100,
    tokenMethod: "tokenizer",
  },
  createdAt: 1,
  updatedAt: 2,
};

/** The row a save replies with, built from the request it stored. */
function savedRecord(request: PromptSessionSaveRequest, id: string): PromptSessionRecord {
  return {
    ...request,
    id,
    title: request.title ?? "Untitled session",
    createdAt: 1,
    updatedAt: 3,
  };
}

/** A promise the test resolves by hand, to hold a save reply in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const saveHistory = vi.fn<
  (request: PromptSessionSaveRequest) => Promise<PromptSessionIPCReply<PromptSessionRecord>>
>(async (request) => ({
  ok: true,
  data: savedRecord(request, request.id ?? "s2"),
}));

beforeEach(() => {
  vi.clearAllMocks();
  saveHistory.mockImplementation(async (request) => ({
    ok: true,
    data: savedRecord(request, request.id ?? "s2"),
  }));
  installWindowMocks({
    api: {
      promptSession: {
        listSkills: vi.fn(async () => ({
          ok: true as const,
          data: [{ id: "pack-1", name: "Skill-Film", sourcePath: "D:/skills/film" }],
        })),
        skillCard: vi.fn(async () => ({ ok: true as const, data: CARD })),
        prepareSkill: vi.fn(async () => ({
          ok: true as const,
          data: {
            card: CARD,
            file: CARD.files[0],
            content: "Skill body",
            plan: "按剧本篇处理。",
            warnings: [],
            routeSource: "model" as const,
            promptTokens: 100,
            tokenMethod: "tokenizer" as const,
          },
        })),
        chat: vi.fn(async (_request: PromptSessionChatRequest) => ({
          ok: true as const,
          data: { content: "新场景。" },
        })),
        countTokens: vi.fn(async (_request: PromptSessionTokenCountRequest) => ({
          ok: true as const,
          data: { tokens: 100, method: "tokenizer" as const },
        })),
        readSkillFile: vi.fn(async () => ({
          ok: true as const,
          data: { content: "Skill body", tokens: 100 },
        })),
        listHistory: vi.fn(async () => ({
          ok: true as const,
          data: [{
            id: "s1",
            title: "雨夜信使",
            skillPackId: "pack-1",
            llmModelId: "chat",
            messageCount: 2,
            createdAt: 1,
            updatedAt: 2,
          }],
        })),
        getHistory: vi.fn(async () => ({ ok: true as const, data: RECORD })),
        saveHistory,
        deleteHistory: vi.fn(async () => ({ ok: true as const, data: { removed: true } })),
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

describe("usePromptSession persistence", () => {
  it("restores the latest session and its materials", async () => {
    const restoreMaterials = vi.fn();
    const hook = renderHook(() =>
      usePromptSession(32768, 11264, "", 0, { restoreMaterials }),
    );

    await waitFor(() => expect(hook.result.current.activeSessionId).toBe("s1"));
    expect(hook.result.current.messages.map((message) => message.text)).toEqual([
      "写一个雨夜场景",
      "场景一：雨夜。",
    ]);
    expect(hook.result.current.truncatedMessageIds.m2).toBe(true);
    expect(hook.result.current.sessionTitle).toBe("雨夜信使");
    expect(restoreMaterials).toHaveBeenCalledWith(RECORD.materials);
  });

  it("installs a skill folder and selects the imported pack", async () => {
    const installedCard: PromptSessionSkillCard = {
      ...CARD,
      id: "pack-2",
      name: "Skill-Film 2",
      sourcePath: "D:/skills/film-2",
    };
    let installed = false;
    const listSkills = vi.fn(async () => ({
      ok: true as const,
      data: installed
        ? [
            { id: "pack-1", name: "Skill-Film", sourcePath: "D:/skills/film" },
            { id: "pack-2", name: "Skill-Film 2", sourcePath: "D:/skills/film-2" },
          ]
        : [{ id: "pack-1", name: "Skill-Film", sourcePath: "D:/skills/film" }],
    }));
    installWindowMocks({
      electron: { selectFolder: vi.fn(async () => "D:/skills/film-2") },
      api: {
        promptSession: {
          listSkills,
          skillCard: vi.fn(async (packId: string) => ({
            ok: true as const,
            data: packId === "pack-2" ? installedCard : CARD,
          })),
        },
        promptKnowledge: {
          previewPack: vi.fn(async () => ({
            ok: true as const,
            data: { packs: [], moduleCount: 0, totalBytes: 0, totalTokens: 0, skipped: [], conflicts: [] },
          })),
          commitImport: vi.fn(async () => {
            installed = true;
            return {
              ok: true as const,
              data: { packIds: ["pack-2"], moduleCount: 1, skipped: [], conflicts: [] },
            };
          }),
        },
      },
    });

    const hook = renderHook(() => usePromptSession(32768, 11264));
    await waitFor(() => expect(hook.result.current.selectedSkillId).toBe("pack-1"));

    await act(async () => {
      await hook.result.current.installSkill();
    });

    expect(hook.result.current.skills.map((skill) => skill.id)).toEqual(["pack-1", "pack-2"]);
    expect(hook.result.current.selectedSkillId).toBe("pack-2");
    expect(hook.result.current.card?.name).toBe("Skill-Film 2");
    expect(hook.result.current.installingSkill).toBe(false);
  });

  it("creates a new session row after the next reply", async () => {
    const hook = renderHook(() => usePromptSession(32768, 11264));
    await waitFor(() => expect(hook.result.current.activeSessionId).toBe("s1"));

    act(() => hook.result.current.startNewSession());
    expect(hook.result.current.messages).toEqual([]);

    await act(async () => {
      await hook.result.current.sendMessage("新的开场");
    });

    await waitFor(() => expect(saveHistory).toHaveBeenCalled());
    const request = saveHistory.mock.calls.at(-1)?.[0];
    expect(request?.id).toBeUndefined();
    expect(request?.title).toBe("新的开场");
    expect(request?.messages).toHaveLength(2);
    expect(hook.result.current.activeSessionId).toBe("s2");
  });

  it("surfaces an autosave failure outside the history modal", async () => {
    saveHistory.mockImplementation(async () => ({
      ok: false,
      error: { code: "DB_WRITE", message: "disk full" },
    }));
    const hook = renderHook(() => usePromptSession(32768, 11264));
    await waitFor(() => expect(hook.result.current.activeSessionId).toBe("s1"));

    await act(async () => {
      await hook.result.current.sendMessage("新的场景");
    });

    await waitFor(() => expect(hook.result.current.saveError).toContain("disk full"));
  });

  it("reports the id a first save created, so its flow can follow the session", async () => {
    const onSessionCreated = vi.fn();
    const hook = renderHook(() =>
      usePromptSession(32768, 11264, "", 0, { onSessionCreated }),
    );
    await waitFor(() => expect(hook.result.current.activeSessionId).toBe("s1"));

    act(() => hook.result.current.startNewSession());
    await act(async () => {
      await hook.result.current.sendMessage("新的开场");
    });

    await waitFor(() => expect(onSessionCreated).toHaveBeenCalledTimes(1));
    expect(onSessionCreated).toHaveBeenCalledWith("s2");
  });

  it("does not report a save that only updates an existing session", async () => {
    const onSessionCreated = vi.fn();
    const hook = renderHook(() =>
      usePromptSession(32768, 11264, "", 0, { onSessionCreated }),
    );
    await waitFor(() => expect(hook.result.current.activeSessionId).toBe("s1"));

    await act(async () => {
      await hook.result.current.sendMessage("继续");
    });

    await waitFor(() => expect(saveHistory).toHaveBeenCalled());
    expect(saveHistory.mock.calls.at(-1)?.[0]?.id).toBe("s1");
    expect(onSessionCreated).not.toHaveBeenCalled();
  });

  it("does not report a creation when the session switched while the save was in flight", async () => {
    const onSessionCreated = vi.fn();
    const pending = deferred<{ ok: true; data: PromptSessionRecord }>();
    saveHistory.mockImplementationOnce(() => pending.promise);

    const hook = renderHook(() =>
      usePromptSession(32768, 11264, "", 0, { onSessionCreated }),
    );
    await waitFor(() => expect(hook.result.current.activeSessionId).toBe("s1"));

    // Start an unsaved conversation and let its first save go in flight.
    act(() => hook.result.current.startNewSession());
    await act(async () => {
      await hook.result.current.sendMessage("新的开场");
    });
    await waitFor(() => expect(saveHistory).toHaveBeenCalled());
    const request = saveHistory.mock.calls.at(-1)?.[0] as PromptSessionSaveRequest;

    // The user abandons that conversation before the reply lands.
    act(() => hook.result.current.startNewSession());
    await act(async () => {
      pending.resolve({ ok: true, data: savedRecord(request, "s2") });
      await pending.promise;
    });

    // The reply belongs to the abandoned conversation: it must not hand its flow
    // to the fresh session or rebind the fresh session to the old id.
    expect(onSessionCreated).not.toHaveBeenCalled();
    expect(hook.result.current.activeSessionId).toBeNull();
  });
});