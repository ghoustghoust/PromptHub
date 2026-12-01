import { act, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type {
  BuiltinToolRunRequest,
  BuiltinToolRunResult,
  PromptMossLayoutDiagnosticsResult,
} from "@prompthub/shared/types";
import { PromptMossLayoutCanvas } from "../../../src/renderer/components/prompt/PromptMossLayoutCanvas";
import { useMossLayoutEditor } from "../../../src/renderer/components/prompt/useMossLayoutEditor";
import { renderWithI18n } from "../../helpers/i18n";
import { installWindowMocks } from "../../helpers/window";

type Editor = ReturnType<typeof useMossLayoutEditor>;
type Resolve = (result: BuiltinToolRunResult) => void;

const NO_ISSUES: PromptMossLayoutDiagnosticsResult = {
  valid: true,
  errors: 0,
  warnings: 0,
  diagnostics: [],
};

function createHarness(): { editor: () => Editor; Harness: () => ReactElement } {
  const holder: { current: Editor | null } = { current: null };
  function Harness(): ReactElement {
    const editor = useMossLayoutEditor();
    holder.current = editor;
    return <PromptMossLayoutCanvas editor={editor} />;
  }
  return {
    editor: () => {
      if (!holder.current) throw new Error("editor not rendered");
      return holder.current;
    },
    Harness,
  };
}

/** Holds every tool call open so a reply can land after a canvas edit. */
function installDeferredTool(): {
  requests: BuiltinToolRunRequest[];
  pending: Array<{ request: BuiltinToolRunRequest; resolve: Resolve }>;
} {
  const requests: BuiltinToolRunRequest[] = [];
  const pending: Array<{ request: BuiltinToolRunRequest; resolve: Resolve }> = [];
  const run: Window["api"]["builtinTool"]["run"] = <T,>(
    request: BuiltinToolRunRequest,
  ): Promise<BuiltinToolRunResult<T>> => {
    requests.push(request);
    return new Promise<BuiltinToolRunResult<T>>((resolve) => {
      // The test owns the reply payload, so it is not narrowed to the caller's
      // generic; this mock is the one place where T is intentionally erased.
      pending.push({ request, resolve: resolve as Resolve });
    });
  };
  installWindowMocks({ api: { builtinTool: { run } } });
  return { requests, pending };
}

async function reply(call: { resolve: Resolve }, result: BuiltinToolRunResult): Promise<void> {
  await act(async () => {
    call.resolve(result);
    await Promise.resolve();
  });
}

describe("PromptMossLayoutCanvas tool replies", () => {
  it("sends the visible draft with the tool call", async () => {
    const { pending } = installDeferredTool();
    const { editor, Harness } = createHarness();
    await renderWithI18n(<Harness />);
    await act(async () => editor().addBox("object"));
    await act(async () => screen.getByTestId("layout-lint").click());

    expect(pending).toHaveLength(1);
    expect(pending[0].request).toEqual({
      id: "moss.lint",
      input: {
        draft: {
          version: 1,
          canvas: { width: 1024, height: 1024 },
          boxes: [expect.objectContaining({ label: "object", bbox: [300, 300, 700, 700] })],
        },
      },
    });
  });

  it("applies a lint reply while the draft is unchanged", async () => {
    const { pending } = installDeferredTool();
    const { editor, Harness } = createHarness();
    await renderWithI18n(<Harness />);
    await act(async () => editor().addBox("object"));
    await act(async () => screen.getByTestId("layout-lint").click());
    await reply(pending[0], { ok: true, data: NO_ISSUES });

    expect(screen.getByTestId("layout-diagnostics-panel")).toBeTruthy();
    expect(screen.getByText("No layout issues found.")).toBeTruthy();
  });

  it("drops a lint reply whose draft changed while the call was in flight", async () => {
    const { requests, pending } = installDeferredTool();
    const { editor, Harness } = createHarness();
    await renderWithI18n(<Harness />);
    await act(async () => editor().addBox("object"));
    await act(async () => screen.getByTestId("layout-lint").click());

    // The user keeps editing while the tool call is pending.
    await act(async () => editor().addBox("object"));
    await reply(pending[0], { ok: true, data: NO_ISSUES });

    expect(requests).toHaveLength(1);
    expect(screen.queryByTestId("layout-diagnostics-panel")).toBeNull();
    expect(screen.queryByText("The layout tool failed. Try again.")).toBeNull();
  });

  it("drops an align reply whose draft changed while the call was in flight", async () => {
    const { pending } = installDeferredTool();
    const { editor, Harness } = createHarness();
    await renderWithI18n(<Harness />);
    await act(async () => editor().addBox("object"));
    await act(async () => screen.getByTestId("layout-align").click());
    const boxes = editor().boxes;

    await act(async () => editor().updateBox(boxes[0].id, { caption: "typed mid-call" }));
    await reply(pending[0], {
      ok: true,
      data: {
        draft: { version: 1, canvas: { width: 1024, height: 1024 }, boxes },
        gridPx: 16,
        maxShiftPx: 0,
        adjusted: [],
      },
    });

    expect(editor().boxes[0].caption).toBe("typed mid-call");
    expect(screen.queryByTestId("layout-align-shift")).toBeNull();
    expect(screen.queryByTestId("layout-tool-note")).toBeNull();
  });

  it("shows the structural detail inside localized diagnostic copy", async () => {
    const { pending } = installDeferredTool();
    const { editor, Harness } = createHarness();
    await renderWithI18n(<Harness />);
    await act(async () => editor().addBox("object"));
    await act(async () => screen.getByTestId("layout-lint").click());

    const detail = "layout.boxes[0].bbox must be normalized yxyx coordinates from 0 to 1000 ".repeat(3);
    await reply(pending[0], {
      ok: true,
      data: {
        valid: false,
        errors: 1,
        warnings: 0,
        diagnostics: [{ severity: "error", code: "structure", message: detail, details: { detail } }],
      },
    });

    const panel = screen.getByTestId("layout-diagnostics-panel");
    expect(panel.textContent).toContain("The layout is structurally invalid:");
    expect(panel.textContent).toContain("layout.boxes[0].bbox must be normalized yxyx coordinates");
    // One long server message must not stretch the panel out of the viewport.
    expect(panel.textContent).not.toContain("1000 ".repeat(3));
    expect(panel.textContent).toContain("…");
  });

  it("clears an earlier lint result when the next lint call fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { pending } = installDeferredTool();
    const { editor, Harness } = createHarness();
    await renderWithI18n(<Harness />);
    await act(async () => editor().addBox("object"));

    await act(async () => screen.getByTestId("layout-lint").click());
    await reply(pending[0], { ok: true, data: NO_ISSUES });
    expect(screen.getByTestId("layout-diagnostics-panel")).toBeTruthy();

    await act(async () => screen.getByTestId("layout-lint").click());
    await reply(pending[1], {
      ok: false,
      error: { code: "TOOL_FAILED", message: "lint exploded" },
    });

    expect(screen.queryByTestId("layout-diagnostics-panel")).toBeNull();
    expect(screen.getByText("The layout tool failed. Try again.")).toBeTruthy();
    // The raw tool message is logged, never rendered as user-facing copy.
    expect(screen.queryByText(/lint exploded/)).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      "Built-in layout tool returned an error",
      "moss.lint",
      { code: "TOOL_FAILED", message: "lint exploded" },
    );
    errorSpy.mockRestore();
  });

  it("closes an earlier preview when the next preview call fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { pending } = installDeferredTool();
    const { editor, Harness } = createHarness();
    await renderWithI18n(<Harness />);
    await act(async () => editor().addBox("object"));

    await act(async () => screen.getByTestId("layout-preview").click());
    await reply(pending[0], {
      ok: true,
      data: { svg: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>", boxes: [] },
    });
    expect(screen.getByTestId("layout-preview-dialog")).toBeTruthy();

    await act(async () => screen.getByTestId("layout-preview").click());
    await reply(pending[1], {
      ok: false,
      error: { code: "TOOL_FAILED", message: "preview exploded" },
    });
    expect(screen.queryByTestId("layout-preview-dialog")).toBeNull();
    expect(screen.getByText("The layout tool failed. Try again.")).toBeTruthy();
    expect(screen.queryByText(/preview exploded/)).toBeNull();
    errorSpy.mockRestore();
  });
});