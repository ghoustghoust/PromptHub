import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  createPromptFlow,
  recordPromptFlowStep,
  skipPromptFlowStep,
} from "@prompthub/core/prompt-flow";
import { parsePromptFlowTemplate } from "@prompthub/core/prompt-flow-template";
import { createUnitMaterials } from "@prompthub/core/prompt-script-flow";
import type { PromptFlowStep } from "@prompthub/shared/types";
import { SessionFlowStepRail } from "../../../src/renderer/components/prompt/SessionFlowStepRail";
import {
  SessionFlowWorkspace,
  type SessionFlowWorkspaceProps,
} from "../../../src/renderer/components/prompt/SessionFlowWorkspace";
import { SessionModeTabs } from "../../../src/renderer/components/prompt/SessionModeTabs";
import { canOfferFlow } from "../../../src/renderer/components/prompt/session-flow-availability";
import { renderWithI18n } from "../../helpers/i18n";
import { installWindowMocks } from "../../helpers/window";

const template = parsePromptFlowTemplate({
  id: "demo",
  title: "Demo",
  version: 1,
  steps: [
    { id: "a", title: "A", kind: "text", dependsOn: [] },
    { id: "b", title: "B", kind: "text", optional: true, dependsOn: ["a"] },
  ],
});

const unitTemplate = parsePromptFlowTemplate({
  id: "demo-unit",
  title: "Demo unit",
  version: 1,
  steps: [{ id: "unit", title: "Unit", kind: "unit", dependsOn: [] }],
});

function workspaceProps(
  overrides: Partial<SessionFlowWorkspaceProps>,
): SessionFlowWorkspaceProps {
  return {
    flow: null,
    template,
    step: template.steps[0] ?? null,
    stepId: "a",
    draft: "",
    versions: [],
    settings: {},
    loadFailed: false,
    saving: false,
    llmModelId: "model-a",
    skillContent: "Skill text",
    skillSelected: true,
    materialsText: "",
    contextTokens: 32768,
    prepareSkill: async () => null,
    onSelectStep: () => undefined,
    onDraftChange: () => undefined,
    onStepDraft: () => undefined,
    onLoadVersion: () => undefined,
    onSave: () => undefined,
    onSkip: () => undefined,
    onUnskip: () => undefined,
    onSettingsChange: () => undefined,
    onReset: () => undefined,
    onFinish: () => undefined,
    ...overrides,
  };
}

describe("flow mode availability", () => {
  it("offers flow mode only when a template or a stored flow exists", () => {
    expect(canOfferFlow(null, null)).toBe(false);
    expect(canOfferFlow(template, null)).toBe(true);
    expect(canOfferFlow(null, createPromptFlow(template))).toBe(true);
  });
});

describe("session mode tabs", () => {
  it("switches between chat and the flow workspace", async () => {
    const onModeChange = vi.fn();
    await renderWithI18n(
      <SessionModeTabs mode="chat" hasFlow onModeChange={onModeChange} />,
    );
    expect(screen.getByTestId("session-mode-chat")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByTestId("session-mode-flow"));
    expect(onModeChange).toHaveBeenCalledWith("flow");
  });

  it("hides flow mode for a skill without a flow", async () => {
    await renderWithI18n(
      <SessionModeTabs
        mode="chat"
        hasFlow={false}
        onModeChange={() => undefined}
      />,
    );
    expect(screen.getByTestId("session-mode-chat")).toBeTruthy();
    expect(screen.queryByTestId("session-mode-flow")).toBeNull();
  });
});

describe("session flow step rail", () => {
  it("renders every template step with its status and reports a selection", async () => {
    const onSelect = vi.fn();
    await renderWithI18n(
      <SessionFlowStepRail
        steps={template.steps}
        currentStepId="a"
        skipped={["b"]}
        stale={[]}
        completed={["a"]}
        nextStepId={null}
        onSelect={onSelect}
      />,
    );
    expect(screen.getByTestId("session-flow-step-a")).toHaveAttribute(
      "data-status",
      "done",
    );
    expect(screen.getByTestId("session-flow-step-b")).toHaveAttribute(
      "data-status",
      "skipped",
    );
    fireEvent.click(screen.getByTestId("session-flow-step-b"));
    expect(onSelect).toHaveBeenCalledWith("b");
  });

  it("marks the step to write next and a stale step", async () => {
    await renderWithI18n(
      <SessionFlowStepRail
        steps={template.steps}
        currentStepId="a"
        skipped={[]}
        stale={["a"]}
        completed={["a"]}
        nextStepId="a"
        onSelect={() => undefined}
      />,
    );
    expect(screen.getByTestId("session-flow-step-a")).toHaveAttribute(
      "data-status",
      "stale",
    );
    expect(screen.getByTestId("session-flow-step-b")).toHaveAttribute(
      "data-status",
      "empty",
    );
  });

  it("labels a legacy step by id instead of its stored neutral title", async () => {
    const legacySteps: PromptFlowStep[] = [
      { id: "outline", title: "outline", kind: "text", dependsOn: [] },
    ];
    const { i18n } = await renderWithI18n(
      <SessionFlowStepRail
        steps={legacySteps}
        currentStepId="outline"
        skipped={[]}
        stale={[]}
        completed={[]}
        nextStepId="outline"
        onSelect={() => undefined}
      />,
      { language: "zh" },
    );
    // The migrated step stores its id as the title; the rail shows the locale.
    expect(screen.getByTestId("session-flow-step-outline").textContent).toContain(
      i18n.t("session.flow.stage.outline"),
    );
  });
});

describe("session flow run ownership", () => {
  /** A chat reply the test resolves by hand, so the run stays open. */
  function deferredChat(): {
    chat: ReturnType<typeof vi.fn>;
    release: (reply: unknown) => void;
  } {
    let release: (reply: unknown) => void = () => undefined;
    const chat = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    return { chat, release: (reply) => release(reply) };
  }

  function installSession(chat: ReturnType<typeof vi.fn>) {
    return installWindowMocks({
      api: { promptSession: { chat } },
    });
  }

  it("disables the step rail while a run is active", async () => {
    const { chat, release } = deferredChat();
    installSession(chat);
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({ flow: createPromptFlow(template) })}
      />,
    );

    fireEvent.click(screen.getByTestId("session-flow-step-run"));
    await waitFor(() => expect(chat).toHaveBeenCalled());
    expect(screen.getByTestId("session-flow-step-b")).toBeDisabled();

    await act(async () => {
      release({ ok: true, data: { content: "A text" } });
    });
    await waitFor(() =>
      expect(screen.getByTestId("session-flow-step-b")).toBeEnabled(),
    );
  });

  it("writes a run that finishes after a step switch to the step it started on", async () => {
    const { chat, release } = deferredChat();
    installSession(chat);
    const onSave = vi.fn();
    const props = workspaceProps({
      flow: createPromptFlow(template),
      onSave,
    });
    const { rerender } = await renderWithI18n(
      <SessionFlowWorkspace {...props} />,
    );

    fireEvent.click(screen.getByTestId("session-flow-step-run"));
    await waitFor(() => expect(chat).toHaveBeenCalled());

    // Another step is shown while the first run is still open.
    rerender(
      <SessionFlowWorkspace
        {...props}
        step={template.steps[1] ?? null}
        stepId="b"
      />,
    );
    expect(window.api.promptSession.cancel).toHaveBeenCalled();
    // The first step's streamed text must not surface under the second step.
    expect(screen.getByTestId("session-flow-step-draft")).toHaveValue("");

    await act(async () => {
      release({ ok: true, data: { content: "A run text" } });
    });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toBe("a");
    expect(onSave.mock.calls[0][1]).toBe("A run text");
  });
});

describe("session flow workspace", () => {
  it("shows the rail, the current step card and the optional skip action", async () => {
    const onSkip = vi.fn();
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: createPromptFlow(template),
          step: template.steps[1] ?? null,
          stepId: "b",
          onSkip,
        })}
      />,
    );
    expect(screen.getByTestId("session-flow-step-rail")).toBeTruthy();
    expect(screen.getByTestId("session-flow-step-card")).toBeTruthy();
    expect(screen.getByTestId("session-flow-step-a")).toBeTruthy();
    fireEvent.click(screen.getByTestId("session-flow-step-skip"));
    expect(onSkip).toHaveBeenCalledWith("b");
  });

  it("blocks generation until the dependency has a version", async () => {
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: createPromptFlow(template),
          step: template.steps[1] ?? null,
          stepId: "b",
        })}
      />,
    );
    expect(screen.getByTestId("session-flow-step-run")).toBeDisabled();
    // The blocker names the missing dependency instead of a code.
    expect(
      screen.getByTestId("session-flow-step-blockers").textContent,
    ).toContain("A");
  });

  it("blocks generation with a reason while the flow belongs to another Skill", async () => {
    const props = workspaceProps({ flow: createPromptFlow(template) });
    const view = await renderWithI18n(
      <SessionFlowWorkspace {...props} flowOwnerMismatch />,
    );
    expect(screen.getByTestId("session-flow-step-run")).toBeDisabled();
    expect(
      screen.getByTestId("session-flow-step-blockers").textContent,
    ).toContain(view.i18n.t("session.flow.blocker.skillOwnerMismatch"));

    // Back with the Skill the flow was written for, the step runs again.
    view.rerender(<SessionFlowWorkspace {...props} flowOwnerMismatch={false} />);
    expect(screen.getByTestId("session-flow-step-run")).toBeEnabled();
  });

  it("shows the unit settings of the current step and reports a duration edit", async () => {
    const onSettingsChange = vi.fn();
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: createPromptFlow(unitTemplate),
          template: unitTemplate,
          step: unitTemplate.steps[0] ?? null,
          stepId: "unit",
          settings: { materials: createUnitMaterials("first-frame") },
          onSettingsChange,
        })}
      />,
    );
    const duration = screen.getByTestId("session-unit-duration");
    expect(duration).toHaveValue(8);
    fireEvent.change(duration, { target: { value: "9" } });
    // The edit keeps the rest of the step's settings, so the write is one patch.
    expect(onSettingsChange).toHaveBeenCalledWith({
      durationSeconds: 9,
      materials: createUnitMaterials("first-frame"),
    });
    expect(screen.getByTestId("session-unit-shot-count")).toBeTruthy();
  });

  it("offers the finish action once every step is done and returns to chat", async () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "a", text: "A text" }).flow;
    flow = skipPromptFlowStep(flow, "b");
    const onFinish = vi.fn();
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow,
          step: template.steps[0] ?? null,
          stepId: "a",
          draft: "A text",
          versions: [
            {
              version: 1,
              text: "A text",
              createdAt: "2026-12-06T00:00:00.000Z",
            },
          ],
          onFinish,
        })}
      />,
    );
    fireEvent.click(screen.getByTestId("session-flow-finish"));
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("keeps the finish action away while a step is still open", async () => {
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({ flow: createPromptFlow(template) })}
      />,
    );
    expect(screen.queryByTestId("session-flow-finish")).toBeNull();
  });
});
