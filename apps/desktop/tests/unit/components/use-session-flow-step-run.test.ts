import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createUnitMaterials } from "@prompthub/core/prompt-script-flow";
import type { PromptFlowStep } from "@prompthub/shared/types";
import { SESSION_STAGE_OVER_BUDGET } from "../../../src/renderer/components/prompt/session-flow-error";
import type { SessionFlowStepRunInput } from "../../../src/renderer/components/prompt/session-flow-step-run";
import { useSessionFlowStepRun } from "../../../src/renderer/components/prompt/useSessionFlowStepRun";
import { installWindowMocks } from "../../helpers/window";

const textStep: PromptFlowStep = {
  id: "outline",
  title: "Outline",
  kind: "text",
  dependsOn: [],
};

const unitStep: PromptFlowStep = {
  id: "unit",
  title: "Unit",
  kind: "unit",
  dependsOn: [],
};

const input: SessionFlowStepRunInput = {
  step: textStep,
  skillContent: "# Skill\nFollow the method.",
  skillSelected: true,
  upstream: "",
  draft: "",
  settings: {},
  llmModelId: "model-a",
};

function install(
  api: Parameters<typeof installWindowMocks>[0]["api"],
  flowId: string | null = "s1",
) {
  installWindowMocks({ api });
  return renderHook(
    ({ owner, epoch }: { owner: string | null; epoch: number }) =>
      useSessionFlowStepRun({
        llmModelId: "model-a",
        materialsText: "materials",
        contextTokens: 32768,
        flowId: owner,
        flowEpoch: epoch,
      }),
    { initialProps: { owner: flowId, epoch: 0 } },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useSessionFlowStepRun", () => {
  it("reports a finished reply through onComplete and marks truncation", async () => {
    const onComplete = vi.fn();
    const { result } = install({
      promptSession: {
        countTokens: vi.fn().mockResolvedValue({
          ok: true,
          data: { tokens: 120, method: "estimate" },
        }),
        chat: vi.fn().mockResolvedValue({
          ok: true,
          data: { content: "A finished outline.", truncated: true },
        }),
      },
    });

    await act(async () => {
      await result.current.run(input, onComplete);
    });

    expect(result.current.running).toBe(false);
    expect(result.current.error).toBe("");
    expect(onComplete).toHaveBeenCalledTimes(1);
    const payload = onComplete.mock.calls[0][0];
    expect(payload.text).toBe("A finished outline.");
    expect(payload.truncated).toBe(true);
    expect(payload.canceled).toBe(false);
    expect(payload.run.modelId).toBe("model-a");
    expect(payload.run.truncated).toBe(true);
    expect(result.current.stats?.truncated).toBe(true);
  });

  it("records the unit length on the run snapshot of a unit step only", async () => {
    const onComplete = vi.fn();
    const { result } = install({
      promptSession: {
        countTokens: vi.fn().mockResolvedValue({
          ok: true,
          data: { tokens: 120, method: "estimate" },
        }),
        chat: vi.fn().mockResolvedValue({
          ok: true,
          data: { content: "A finished unit." },
        }),
      },
    });

    await act(async () => {
      await result.current.run(
        {
          ...input,
          step: unitStep,
          settings: {
            durationSeconds: 9,
            materials: createUnitMaterials("text"),
          },
        },
        onComplete,
      );
    });

    expect(onComplete.mock.calls[0][0].run.durationSeconds).toBe(9);
  });

  it("keeps streamed text when the run reports canceled", async () => {
    const onComplete = vi.fn();
    const { result } = install({
      promptSession: {
        countTokens: vi.fn().mockResolvedValue({
          ok: true,
          data: { tokens: 100, method: "estimate" },
        }),
        chat: vi.fn().mockImplementation(async (_request, handlers) => {
          handlers?.onEvent?.({ type: "delta", delta: "half written" });
          return { ok: true, data: { content: "", canceled: true } };
        }),
      },
    });

    await act(async () => {
      await result.current.run(input, onComplete);
    });

    expect(result.current.draftText).toBe("half written");
    expect(result.current.canceled).toBe(true);
    const payload = onComplete.mock.calls[0][0];
    expect(payload.text).toBe("half written");
    expect(payload.canceled).toBe(true);
  });

  it("stops before the request when the prompt exceeds the window", async () => {
    const onComplete = vi.fn();
    const chat = vi.fn();
    const { result } = install({
      promptSession: {
        countTokens: vi.fn().mockResolvedValue({
          ok: true,
          data: { tokens: 99_999, method: "estimate" },
        }),
        chat,
      },
    });

    await act(async () => {
      await result.current.run(input, onComplete);
    });

    expect(result.current.error).toBe(SESSION_STAGE_OVER_BUDGET);
    expect(chat).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(result.current.running).toBe(false);
  });

  it("clears its error, stats and streamed text on reset", async () => {
    const { result } = install({
      promptSession: {
        countTokens: vi.fn().mockResolvedValue({
          ok: true,
          data: { tokens: 120, method: "estimate" },
        }),
        chat: vi.fn().mockResolvedValue({
          ok: true,
          data: { content: "A finished outline.", truncated: true },
        }),
      },
    });

    await act(async () => {
      await result.current.run(input, vi.fn());
    });
    expect(result.current.stats?.truncated).toBe(true);
    expect(result.current.draftText).toBe("A finished outline.");

    act(() => result.current.reset());

    expect(result.current.stats).toBeNull();
    expect(result.current.error).toBe("");
    expect(result.current.draftText).toBe("");
    expect(result.current.canceled).toBe(false);
  });

  it("reports a rejected cancel instead of leaving an unhandled rejection", async () => {
    let release: (reply: unknown) => void = () => undefined;
    const chat = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { result } = install({
      promptSession: {
        countTokens: vi.fn().mockResolvedValue({
          ok: true,
          data: { tokens: 120, method: "estimate" },
        }),
        chat,
        cancel: vi.fn().mockRejectedValue(new Error("cancel channel closed")),
      },
    });

    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = result.current.run(input, vi.fn());
    });
    await waitFor(() => expect(chat).toHaveBeenCalled());

    await act(async () => {
      await result.current.cancel();
    });
    expect(result.current.error).toBe("cancel channel closed");

    await act(async () => {
      release({ ok: true, data: { content: "A finished outline." } });
      await pending;
    });
    expect(result.current.running).toBe(false);
  });

  it("drops a reply that lands after the flow owner changed", async () => {
    let release: (reply: unknown) => void = () => undefined;
    const chat = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const cancel = vi.fn().mockResolvedValue({ ok: true, data: { canceled: true } });
    const { result, rerender } = install(
      {
        promptSession: {
          countTokens: vi.fn().mockResolvedValue({
            ok: true,
            data: { tokens: 120, method: "estimate" },
          }),
          chat,
          cancel,
        },
      },
      "s1",
    );
    const onComplete = vi.fn();

    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current.run(input, onComplete);
    });
    await waitFor(() => expect(chat).toHaveBeenCalled());
    const runId = chat.mock.calls[0]?.[0]?.runId;
    expect(runId).toBeTypeOf("string");

    // The user opens another session; the run belongs to the one they left.
    rerender({ owner: "s2", epoch: 0 });
    expect(cancel).toHaveBeenCalledWith(runId);
    expect(result.current.running).toBe(false);

    await act(async () => {
      release({ ok: true, data: { content: "Late text for the old session" } });
      await pending;
    });

    expect(onComplete).not.toHaveBeenCalled();
    expect(result.current.draftText).toBe("");
    expect(result.current.error).toBe("");
    expect(result.current.running).toBe(false);
  });

  it("drops a reply that lands after the flow instance was replaced", async () => {
    let release: (reply: unknown) => void = () => undefined;
    const chat = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const cancel = vi.fn().mockResolvedValue({ ok: true, data: { canceled: true } });
    const { result, rerender } = install(
      {
        promptSession: {
          countTokens: vi.fn().mockResolvedValue({
            ok: true,
            data: { tokens: 120, method: "estimate" },
          }),
          chat,
          cancel,
        },
      },
      null,
    );
    const onComplete = vi.fn();

    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current.run(input, onComplete);
    });
    await waitFor(() => expect(chat).toHaveBeenCalled());

    // Same draft owner, but its flow was discarded and rebuilt from the
    // template: the run belongs to the instance that is gone.
    rerender({ owner: null, epoch: 1 });
    expect(cancel).toHaveBeenCalled();
    expect(result.current.running).toBe(false);

    await act(async () => {
      release({ ok: true, data: { content: "Late text of the old draft" } });
      await pending;
    });

    expect(onComplete).not.toHaveBeenCalled();
    expect(result.current.draftText).toBe("");
  });
});
