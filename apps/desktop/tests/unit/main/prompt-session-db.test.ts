import { beforeEach, describe, expect, it } from "vitest";
import { PromptSessionDB, migratePromptSessions } from "@prompthub/db";
import type { PromptSessionSaveRequest } from "@prompthub/shared/types";
import DatabaseAdapter from "../../../src/main/database/sqlite";

let rawDb: DatabaseAdapter.Database;
let sessions: PromptSessionDB;

function request(overrides: Partial<PromptSessionSaveRequest> = {}): PromptSessionSaveRequest {
  return {
    title: "雨夜信使",
    skillPackId: "pack-1",
    llmModelId: "model_local_llama_cpp",
    messages: [
      { id: "m1", role: "user", content: "写一个雨夜场景" },
      { id: "m2", role: "assistant", content: "场景一：雨夜市场街。", truncated: true },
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
      promptTokens: 9981,
      tokenMethod: "tokenizer",
    },
    ...overrides,
  };
}

beforeEach(() => {
  rawDb = new DatabaseAdapter(":memory:");
  migratePromptSessions(rawDb);
  sessions = new PromptSessionDB(rawDb);
});

describe("PromptSessionDB", () => {
  it("creates, updates and lists sessions in updated order", () => {
    const first = sessions.save(request());
    const second = sessions.save(request({ title: "第二个会话", messages: [] }));

    let rows = sessions.list();
    expect(rows.map((row) => row.title)).toEqual(["第二个会话", "雨夜信使"]);
    expect(rows[1]).toMatchObject({ messageCount: 2, skillPackId: "pack-1" });

    const updated = sessions.save(request({
      id: first.id,
      title: "雨夜信使 · 第二轮",
      messages: [...request().messages, { id: "m3", role: "user", content: "继续" }],
    }));
    rows = sessions.list();
    expect(rows[0]).toMatchObject({ id: first.id, title: "雨夜信使 · 第二轮", messageCount: 3 });
    expect(updated.id).toBe(first.id);
    expect(second.id).not.toBe(first.id);

    const record = sessions.get(first.id);
    expect(record?.materials.referenceIds).toEqual(["ref-1"]);
    expect(record?.route?.filePath).toBe("剧本篇.md");
    expect(record?.messages[1]).toMatchObject({ truncated: true });
  });

  it("round-trips attachment references without storing image bytes", () => {
    const saved = sessions.save(request({
      messages: [{
        id: "m1",
        role: "user",
        content: "按这两张图写一个开场",
        attachments: [
          { id: "a1", role: "first", fileName: "saved-first.png", label: "开场" },
          { id: "a2", role: "reference", fileName: "saved-ref.png", label: "参考" },
        ],
      }],
    }));

    const record = sessions.get(saved.id);
    expect(record?.messages[0].attachments).toEqual([
      { id: "a1", role: "first", fileName: "saved-first.png", label: "开场" },
      { id: "a2", role: "reference", fileName: "saved-ref.png", label: "参考" },
    ]);
  });

  it("round-trips the per-session context tier", () => {
    const saved = sessions.save(request({ contextTokens: 16384 }));

    expect(sessions.get(saved.id)?.contextTokens).toBe(16384);
    const updated = sessions.save(request({
      id: saved.id,
      contextTokens: 8192,
      messages: [],
    }));
    expect(updated.contextTokens).toBe(8192);
  });

  it("renames a session", () => {
    const saved = sessions.save(request());
    const renamed = sessions.rename(saved.id, "新标题");
    expect(renamed?.title).toBe("新标题");
    expect(sessions.get(saved.id)?.title).toBe("新标题");
  });

  it("deletes a session", () => {
    const saved = sessions.save(request());
    expect(sessions.delete(saved.id)).toBe(true);
    expect(sessions.get(saved.id)).toBeNull();
    expect(sessions.list()).toEqual([]);
  });
});