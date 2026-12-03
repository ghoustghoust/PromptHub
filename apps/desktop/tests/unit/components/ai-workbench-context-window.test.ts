import { describe, expect, it } from "vitest";
import type { AIModelConfig } from "../../../src/renderer/stores/settings.store";
import {
  createFormFromModel,
  parseContextWindow,
} from "../../../src/renderer/components/settings/ai-workbench/helpers";

const model: AIModelConfig = {
  id: "model-1",
  type: "chat",
  provider: "openai",
  apiProtocol: "openai",
  apiKey: "test-key",
  apiUrl: "https://example.com/v1",
  model: "gpt-4o",
  contextWindow: 131072,
};

describe("model context window", () => {
  it("round-trips into the form and accepts only positive windows", () => {
    expect(createFormFromModel(model).contextWindow).toBe("131072");
    expect(parseContextWindow("131072")).toBe(131072);
    expect(parseContextWindow("")).toBeUndefined();
    expect(parseContextWindow("4095")).toBeUndefined();
    expect(parseContextWindow("abc")).toBeUndefined();
  });
});
