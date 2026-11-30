import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PromptVocabularySearchItem } from "@prompthub/shared/types";
import { PromptTermChip } from "../../../src/renderer/components/prompt/PromptTermChip";
import { renderWithI18n } from "../../helpers/i18n";

const thumbnail = vi.fn(async (termId: string) => ({
  ok: true as const,
  data: termId.includes("missing") ? null : "data:image/jpeg;base64,AAAA",
}));

function term(overrides: Partial<PromptVocabularySearchItem>): PromptVocabularySearchItem {
  return {
    id: "term",
    category: "face",
    subcategory: null,
    en: "soft round face",
    zh: "圆润脸",
    series: "appearance-atlas",
    template: null,
    validationStatus: "unvalidated",
    ...overrides,
  };
}

beforeEach(() => {
  thumbnail.mockClear();
  Object.defineProperty(window, "api", {
    configurable: true,
    writable: true,
    value: { promptVisual: { thumbnail } },
  });
});

describe("PromptTermChip reference thumbnail", () => {
  it("loads and renders a thumbnail for a bound term", async () => {
    await renderWithI18n(
      <PromptTermChip
        term={term({ id: "chip-visual", visual: { boardId: "faces", label: "AF001" } })}
        selected={false}
        onToggle={() => {}}
        testId="chip"
      />,
    );
    await waitFor(() => expect(screen.getByTestId("chip-thumb")).toBeTruthy());
    expect(screen.getByTestId("chip-thumb").getAttribute("src")).toBe(
      "data:image/jpeg;base64,AAAA",
    );
    expect(thumbnail).toHaveBeenCalledWith("chip-visual");
  });

  it("does not request a picture for a term without a binding", async () => {
    await renderWithI18n(
      <PromptTermChip
        term={term({ id: "chip-plain" })}
        selected={false}
        onToggle={() => {}}
        testId="chip"
      />,
    );
    expect(screen.queryByTestId("chip-thumb")).toBeNull();
    expect(thumbnail).not.toHaveBeenCalled();
  });

  it("hides the picture when the binding cannot be resolved", async () => {
    await renderWithI18n(
      <PromptTermChip
        term={term({ id: "chip-missing", visual: { boardId: "faces", label: null } })}
        selected={false}
        onToggle={() => {}}
        testId="chip"
      />,
    );
    await waitFor(() => expect(thumbnail).toHaveBeenCalledWith("chip-missing"));
    expect(screen.queryByTestId("chip-thumb")).toBeNull();
  });
});