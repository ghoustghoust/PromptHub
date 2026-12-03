import { act, renderHook, waitFor } from "@testing-library/react";
import type {
  PromptKnowledgeModule,
  PromptKnowledgePack,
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

const knowledgePack: PromptKnowledgePack = {
  id: "pack-1",
  name: "Film method",
  kind: "knowledge",
  sourceHash: "pack-hash",
  status: "ready",
  createdAt: 1,
  updatedAt: 1,
};
const knowledgeModule: PromptKnowledgeModule = {
  id: "km1",
  packId: "pack-1",
  moduleKey: "scene-rhythm",
  title: "Scene rhythm",
  role: "knowledge",
  contractGroups: [],
  layer: "S",
  triggers: [],
  dependsOn: [],
  content: "Each scene ends on a concrete, shootable action.",
  contentHash: "module-hash",
  tokens: 20,
  ord: 1,
};
const listKnowledgePacks = vi.fn(async () => ({ ok: true as const, data: [knowledgePack] }));
const listKnowledgeModules = vi.fn(async () => ({ ok: true as const, data: [knowledgeModule] }));
const listReferences = vi.fn(async () => ({ ok: true as const, data: references }));
const previewReferences = vi.fn(async () => ({
  ok: true as const,
  data: { items: [], skipped: [], conflicts: [], categories: [] },
}));
const commitReferences = vi.fn(async () => ({
  ok: true as const,
  data: { itemIds: ["r1"], skipped: [], conflicts: [] },
}));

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
  vi.clearAllMocks();
  listReferences.mockImplementation(async () => ({ ok: true as const, data: references }));
  previewReferences.mockImplementation(async () => ({
    ok: true as const,
    data: { items: [], skipped: [], conflicts: [], categories: [] },
  }));
  commitReferences.mockImplementation(async () => ({
    ok: true as const,
    data: { itemIds: ["r1"], skipped: [], conflicts: [] },
  }));
  Object.defineProperty(window, "electron", {
    configurable: true,
    value: { selectFolder: vi.fn(async () => "D:/refs") },
  });
  Object.defineProperty(window, "api", {
    configurable: true,
    value: {
      promptKnowledge: {
        listPacks: listKnowledgePacks,
        listModules: listKnowledgeModules,
      },
      promptReference: {
        list: listReferences,
        preview: previewReferences,
        commit: commitReferences,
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

  it("refreshes references after a load that ran before the library existed", async () => {
    listReferences.mockImplementationOnce(async () => ({ ok: true as const, data: [] }));
    const { result } = renderHook(() => useSessionMaterials());

    await waitFor(() => expect(listReferences).toHaveBeenCalledTimes(1));
    expect(result.current.referenceItems).toHaveLength(0);

    await act(async () => {
      await result.current.refreshReferences();
    });

    expect(listReferences).toHaveBeenCalledTimes(2);
    expect(result.current.referenceItems.map((item) => item.id)).toEqual(["r1", "r2", "r3", "r4"]);
  });

  it("loads and selects knowledge modules, then restores them with the snapshot", async () => {
    const { result } = renderHook(() => useSessionMaterials());
    await waitFor(() => expect(result.current.knowledgeModules).toHaveLength(1));

    act(() => result.current.toggleKnowledgeModule("km1"));
    expect(result.current.knowledgeModuleIds).toEqual(["km1"]);
    expect(result.current.materialsText).toContain("Each scene ends on a concrete");
    expect(result.current.snapshot.knowledgeModuleIds).toEqual(["km1"]);

    act(() => result.current.clearKnowledge());
    expect(result.current.knowledgeModuleIds).toEqual([]);
    act(() => result.current.restore({ terms: [], referenceIds: [], knowledgeModuleIds: ["km1"] }));
    expect(result.current.knowledgeModuleIds).toEqual(["km1"]);
  });

  it("imports a reference library and refreshes the picker", async () => {
    const { result } = renderHook(() => useSessionMaterials());
    await waitFor(() => expect(result.current.referenceItems).toHaveLength(4));

    await act(async () => {
      await result.current.importReferences();
    });

    expect(previewReferences).toHaveBeenCalledWith({ rootPath: "D:/refs" });
    expect(commitReferences).toHaveBeenCalledTimes(1);
    expect(listReferences).toHaveBeenCalledTimes(2);
    expect(result.current.referenceImportNote).toContain("session.materials.importedReferences");
    expect(result.current.importingReferences).toBe(false);
  });
});