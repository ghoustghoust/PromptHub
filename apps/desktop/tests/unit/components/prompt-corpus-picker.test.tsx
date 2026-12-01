import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PromptCorpusPicker } from "../../../src/renderer/components/prompt/PromptCorpusPicker";
import { renderWithI18n } from "../../helpers/i18n";
import { installWindowMocks } from "../../helpers/window";

const folder = "/Users/demo/prompt-packs";

beforeEach(() => {
  installWindowMocks({ electron: { selectFolder: vi.fn().mockResolvedValue(folder) } });
});

describe("PromptCorpusPicker import", () => {
  it("reports a link pass with prompts and term matches", async () => {
    installWindowMocks({
      electron: { selectFolder: vi.fn().mockResolvedValue(folder) },
      api: {
        promptCorpus: {
          importFolder: vi.fn().mockResolvedValue({
            ok: true,
            data: {
              imported: 2,
              skippedEntries: 0,
              sources: [{ sourceId: "pack", sourceTitle: "Pack", count: 2 }],
              skipped: [],
              link: {
                entries: 2,
                linkedEntries: 1,
                links: 3,
                sources: [
                  { sourceId: "pack", entries: 2, linkedEntries: 1, links: 3 },
                ],
              },
            },
          }),
        },
      },
    });

    await renderWithI18n(<PromptCorpusPicker onInsert={vi.fn()} />, { language: "en" });
    fireEvent.click(screen.getByTestId("session-corpus-import"));

    await waitFor(() =>
      expect(screen.getByText(/1 prompts? \/ 3 term matches/)).toBeTruthy(),
    );
  });

  it("reloads stats and list after a link failure so committed entries show", async () => {
    const importFolder = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: "CORPUS_IPC_ERROR", message: "term linking failed: retry" },
    });
    const list = vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0 } });
    const stats = vi.fn().mockResolvedValue({
      ok: true,
      data: { total: 2, ratings: [], sources: [], categories: [] },
    });
    installWindowMocks({
      electron: { selectFolder: vi.fn().mockResolvedValue(folder) },
      api: { promptCorpus: { importFolder, list, stats } },
    });

    await renderWithI18n(<PromptCorpusPicker onInsert={vi.fn()} />, { language: "en" });
    await waitFor(() => expect(stats).toHaveBeenCalledTimes(1));
    const listCallsBefore = list.mock.calls.length;

    fireEvent.click(screen.getByTestId("session-corpus-import"));

    await waitFor(() => expect(stats).toHaveBeenCalledTimes(2));
    expect(list.mock.calls.length).toBeGreaterThan(listCallsBefore);
    expect(screen.getByText(/term linking failed: retry/)).toBeTruthy();
  });
});
