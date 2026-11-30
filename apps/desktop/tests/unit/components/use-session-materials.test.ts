import { act, renderHook, waitFor } from "@testing-library/react";
import type {
  PromptReferenceItem,
  PromptVocabularySearchItem,
} from "@prompthub/shared/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSessionMaterials } from "../../../src/renderer/components/prompt/useSessionMaterials";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { max?: number }) => `${key} ${options?.max ?? ""}`.trim(),
  }),
}));

function reference(id: string, nameZh: string): PromptReferenceItem {
  return {
    id,
    nameZh,
    category: "director",
    summary: `${nameZh} direction`,
    palette: ["#111111"],
    style: { avoid: [] },
    sourcePath: `D:/refs/${id}.md`,
    sourceHash: `hash-${id}`,
    createdAt: 1,
    updatedAt: 1,
  };
}

const references = [
  reference("r1", "First"),
  reference("r2", "Second"),
  reference("r3", "Third"),
  reference("r4", "Fourth"),
];

function term(id: string, en: string): PromptVocabularySearchItem {
  return {
    id,
    category: "style",
    subcategory: null,
    en,
    zh: null,
    series: null,
    template: null,
    validationStatus: "validated",
  };
}

beforeEach(() => {
  Object.defineProperty(window, "api", {
    configurable: true,
    value: {
      promptReference: {
        list: vi.fn(async () => ({ ok: true, data: references })),
      },
      promptOrchestrator: {
        listSeries: vi.fn(async () => ({ ok: true, data: ["series-a"] })),
      },
    },
  });
});

describe("useSessionMaterials", () => {
  it("loads references and composes selected terms into one block", async () => {
    const { result } = renderHook(() => useSessionMaterials());

    await waitFor(() => expect(result.current.referenceItems).toHaveLength(4));
    await waitFor(() => expect(result.current.seriesOptions).toEqual(["series-a"]));

    act(() => result.current.addTerm(term("t1", "neon")));
    act(() => result.current.setTermState("t1", "locked"));
    act(() => result.current.toggleReference("r1"));

    expect(result.current.terms).toHaveLength(1);
    expect(result.current.terms[0]?.state).toBe("locked");
    expect(result.current.referenceIds).toEqual(["r1"]);
    expect(result.current.selectedReferences.map((item) => item.id)).toEqual(["r1"]);
    expect(result.current.materialsText).toContain("Visual style references");
    expect(result.current.materialsText).toContain("locked [style]: neon");
    expect(result.current.materialTokens).toBeGreaterThan(0);
  });

  it("re-picking an excluded term restores it and keeps three references at most", async () => {
    const { result } = renderHook(() => useSessionMaterials());
    await waitFor(() => expect(result.current.referenceItems).toHaveLength(4));

    act(() => {
      result.current.addTerm(term("t1", "neon"));
      result.current.setTermState("t1", "excluded");
      result.current.addTerm(term("t1", "neon"));
    });
    expect(result.current.terms[0]?.state).toBe("recommended");

    act(() => {
      result.current.toggleReference("r1");
      result.current.toggleReference("r2");
      result.current.toggleReference("r3");
    });
    expect(result.current.referenceIds).toEqual(["r1", "r2", "r3"]);

    act(() => result.current.toggleReference("r4"));
    expect(result.current.referenceIds).toEqual(["r1", "r2", "r3"]);
    expect(result.current.error).not.toBe("");
  });
});