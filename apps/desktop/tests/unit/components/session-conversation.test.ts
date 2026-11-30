import { describe, expect, it } from "vitest";
import type { PromptUnitMaterials } from "@prompthub/core/prompt-script-flow";
import {
  buildSessionTurnInput,
  buildSessionTurnPrompt,
} from "../../../src/renderer/components/prompt/session-conversation";
import type { SessionMessage } from "../../../src/renderer/components/prompt/session-conversation";

const MATERIALS: PromptUnitMaterials = { mode: "text", referenceCount: 0, slots: [] };

const HISTORY: SessionMessage[] = [
  { id: "1", role: "user", text: "写一个雨夜送信的故事" },
  { id: "2", role: "assistant", text: "信使在雨夜市场街送一封密封的信。" },
];

describe("session turn prompt", () => {
  it("keeps prior turns and the latest request", () => {
    const prompt = buildSessionTurnPrompt(HISTORY, "再黑暗一点");
    expect(prompt).toContain("User: 写一个雨夜送信的故事");
    expect(prompt).toContain("Assistant: 信使在雨夜市场街送一封密封的信。");
    expect(prompt).toContain("Latest user request: 再黑暗一点");
  });

  it("works for the first message without history", () => {
    const prompt = buildSessionTurnPrompt([], "写一个四拍大纲");
    expect(prompt).not.toContain("Conversation so far");
    expect(prompt).toContain("Latest user request: 写一个四拍大纲");
  });
});

describe("session turn input", () => {
  it("uses the stage rule card and carries the upstream material", () => {
    const input = buildSessionTurnInput({
      stage: "script",
      upstream: "大纲 v1：信使等收信人。",
      history: HISTORY,
      userMessage: "写成一场剧本",
      shotCount: 6,
      materials: MATERIALS,
    });
    expect(input).toMatchObject({
      stage: "script",
      skill: "k2",
      mode: "expand",
      outputFormat: "caption",
      stepContext: "大纲 v1：信使等收信人。",
    });
    expect(input.prompt).toContain("Latest user request: 写成一场剧本");
  });

  it("uses the H3 unit contract with video fields", () => {
    const input = buildSessionTurnInput({
      stage: "unit",
      upstream: "分镜 1-3",
      history: HISTORY,
      userMessage: "写成 8 秒视频",
      shotCount: 3,
      materials: MATERIALS,
      durationSeconds: 8,
    });
    expect(input).toMatchObject({
      stage: "unit",
      skill: "minimaxH3",
      mode: "video-text",
      outputFormat: "h3",
      video: { durationSeconds: 8, shotCount: 3 },
    });
  });
});