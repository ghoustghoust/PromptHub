import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  LEGACY_FLOW_TEMPLATE,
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
    flowId: null,
    flowEpoch: 0,
    template,
    step: template.steps[0] ?? null,
    stepId: "a",
    draft: "",
    versions: [],
    settings: {},
    loading: false,
    loadFailed: false,
    sessionError: "",
    saving: false,
    llmModelId: "model-a",
    skillContent: "Skill text",
    skillSelected: true,
    materialsText: "",
    contextTokens: 32768,
    prepareSkill: async () => null,
    describeImage: async () => "",
    onSelectStep: () => undefined,
    onDraftChange: () => undefined,
    onStepDraft: () => undefined,
    onLoadVersion: () => undefined,
    onSave: () => undefined,
    onSkip: () => undefined,
    onUnskip: () => undefined,
    onSettingsChange: () => undefined,
    onStart: () => undefined,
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
        {...workspaceProps({ flow: createPromptFlow(template, "skill-a") })}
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
      flow: createPromptFlow(template, "skill-a"),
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

  it("drops a run that finishes after the flow owner changed", async () => {
    const { chat, release } = deferredChat();
    installSession(chat);
    const onSave = vi.fn();
    const onStepDraft = vi.fn();
    const props = workspaceProps({
      flow: createPromptFlow(template, "skill-a"),
      flowId: "s1",
      onSave,
      onStepDraft,
    });
    const { rerender } = await renderWithI18n(
      <SessionFlowWorkspace {...props} />,
    );

    fireEvent.click(screen.getByTestId("session-flow-step-run"));
    await waitFor(() => expect(chat).toHaveBeenCalled());

    // The user opens another session's flow while the first run is still open.
    rerender(
      <SessionFlowWorkspace
        {...props}
        flowId="s2"
        flow={createPromptFlow(template, "skill-a")}
      />,
    );
    expect(window.api.promptSession.cancel).toHaveBeenCalled();
    expect(screen.getByTestId("session-flow-step-draft")).toHaveValue("");

    await act(async () => {
      release({ ok: true, data: { content: "Late text of the first session" } });
    });

    // Neither a version nor the streamed text may land in the new session.
    expect(onSave).not.toHaveBeenCalled();
    expect(onStepDraft).not.toHaveBeenCalled();
    expect(screen.getByTestId("session-flow-step-draft")).toHaveValue("");
  });

  it("drops a run that finishes after the flow instance was replaced", async () => {
    const { chat, release } = deferredChat();
    installSession(chat);
    const onSave = vi.fn();
    const onStepDraft = vi.fn();
    const props = workspaceProps({
      flow: createPromptFlow(template, "skill-a"),
      flowId: null,
      flowEpoch: 0,
      onSave,
      onStepDraft,
    });
    const { rerender } = await renderWithI18n(
      <SessionFlowWorkspace {...props} />,
    );

    fireEvent.click(screen.getByTestId("session-flow-step-run"));
    await waitFor(() => expect(chat).toHaveBeenCalled());

    // The draft owner stays the same, but the flow was discarded and rebuilt
    // from its template: the run belongs to the instance that is gone.
    rerender(
      <SessionFlowWorkspace
        {...props}
        flowEpoch={1}
        flow={createPromptFlow(template, "skill-a")}
      />,
    );
    expect(window.api.promptSession.cancel).toHaveBeenCalled();
    expect(screen.getByTestId("session-flow-step-draft")).toHaveValue("");

    await act(async () => {
      release({ ok: true, data: { content: "Late text of the discarded draft" } });
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(onStepDraft).not.toHaveBeenCalled();
  });

  it("drops a run that finishes after the workspace closed", async () => {
    const { chat, release } = deferredChat();
    installSession(chat);
    const onSave = vi.fn();
    const view = await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: createPromptFlow(template, "skill-a"),
          flowId: "s1",
          onSave,
        })}
      />,
    );

    fireEvent.click(screen.getByTestId("session-flow-step-run"));
    await waitFor(() => expect(chat).toHaveBeenCalled());

    // Back to chat closes the workspace while the stream is still open.
    view.unmount();
    expect(window.api.promptSession.cancel).toHaveBeenCalled();

    await act(async () => {
      release({ ok: true, data: { content: "Late text after closing" } });
    });
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("session flow workspace", () => {
  it("shows the rail, the current step card and the optional skip action", async () => {
    const onSkip = vi.fn();
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: createPromptFlow(template, "skill-a"),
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
          flow: createPromptFlow(template, "skill-a"),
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
    const props = workspaceProps({ flow: createPromptFlow(template, "skill-a") });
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

  it("offers a bind action while a flow has no owner and blocks generation", async () => {
    const onBindOwner = vi.fn();
    const view = await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: createPromptFlow(template),
          onBindOwner,
        })}
      />,
    );

    const prompt = screen.getByTestId("session-flow-bind-owner");
    expect(prompt).toHaveTextContent(view.i18n.t("session.flow.bindOwnerHint"));
    expect(screen.getByTestId("session-flow-step-run")).toBeDisabled();
    expect(
      screen.getByTestId("session-flow-step-blockers").textContent,
    ).toContain(view.i18n.t("session.flow.blocker.skillOwnerMissing"));

    fireEvent.click(screen.getByTestId("session-flow-bind-owner-action"));
    expect(onBindOwner).toHaveBeenCalledTimes(1);
  });

  it("derives the missing owner from the flow instead of a caller flag", async () => {
    const props = workspaceProps({ flow: createPromptFlow(template) });
    const view = await renderWithI18n(
      <SessionFlowWorkspace {...props} onBindOwner={() => undefined} />,
    );
    expect(screen.getByTestId("session-flow-step-run")).toBeDisabled();

    // The bind reply replaces the flow with the owned one; nothing else changes.
    view.rerender(
      <SessionFlowWorkspace
        {...props}
        flow={createPromptFlow(template, "skill-a")}
        onBindOwner={() => undefined}
      />,
    );
    expect(screen.queryByTestId("session-flow-bind-owner")).toBeNull();
    expect(screen.getByTestId("session-flow-step-run")).toBeEnabled();
  });

  it("never asks to bind a legacy four-stage flow", async () => {
    const view = await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: createPromptFlow(LEGACY_FLOW_TEMPLATE),
          template: LEGACY_FLOW_TEMPLATE,
          step: LEGACY_FLOW_TEMPLATE.steps[0] ?? null,
          stepId: LEGACY_FLOW_TEMPLATE.steps[0]?.id ?? "",
        })}
      />,
    );

    expect(screen.queryByTestId("session-flow-bind-owner")).toBeNull();
    expect(screen.getByTestId("session-flow-step-run")).toBeEnabled();
    expect(
      screen.queryByText(view.i18n.t("session.flow.blocker.skillOwnerMissing")),
    ).toBeNull();
  });

  it("disables the bind action until a Skill is selected", async () => {
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: createPromptFlow(template),
          onBindOwner: () => undefined,
          bindOwnerDisabled: true,
        })}
      />,
    );

    expect(screen.getByTestId("session-flow-bind-owner-action")).toBeDisabled();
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

  it("blocks a required-dialogue unit until a speaker line exists", async () => {
    const onSave = vi.fn();
    const { i18n } = await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: createPromptFlow(unitTemplate),
          template: unitTemplate,
          step: unitTemplate.steps[0] ?? null,
          stepId: "unit",
          settings: { dialogue: "required" },
          draft: "0-3s: rain over the market.",
          onSave,
        })}
      />,
    );
    fireEvent.click(screen.getByTestId("session-flow-step-save"));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId("session-flow-step-error").textContent).toContain(
      i18n.t("session.flow.unit.dialogueRequired"),
    );
  });

  it("saves the same unit once a speaker line exists", async () => {
    const onSave = vi.fn();
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: createPromptFlow(unitTemplate),
          template: unitTemplate,
          step: unitTemplate.steps[0] ?? null,
          stepId: "unit",
          settings: { dialogue: "required" },
          draft: "信使：把信封塞进门缝。",
          onSave,
        })}
      />,
    );
    fireEvent.click(screen.getByTestId("session-flow-step-save"));
    expect(onSave).toHaveBeenCalledWith(
      "unit",
      "信使：把信封塞进门缝。",
      undefined,
    );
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

  it("offers to start the flow when a template has no stored flow yet", async () => {
    const onStart = vi.fn();
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: null,
          step: null,
          stepId: "",
          loading: false,
          onStart,
        })}
      />,
    );
    // A flow-less session with a template must not dead-end on an empty step.
    expect(screen.queryByTestId("session-flow-empty")).toBeNull();
    fireEvent.click(screen.getByTestId("session-flow-start-action"));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("offers no start action while the stored flow is still being read", async () => {
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({ flow: null, step: null, stepId: "", loading: true })}
      />,
    );
    expect(screen.queryByTestId("session-flow-start-action")).toBeNull();
    expect(screen.getByTestId("session-flow-loading")).toBeInTheDocument();
  });

  it("shows the read failure with a reset action even without a step", async () => {
    const onReset = vi.fn();
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: null,
          step: null,
          stepId: "",
          loadFailed: true,
          onReset,
        })}
      />,
    );
    expect(
      screen.getByTestId("session-flow-read-failed").textContent,
    ).toBeTruthy();
    fireEvent.click(screen.getByTestId("session-flow-read-failed-reset"));
    expect(onReset).toHaveBeenCalledTimes(1);
    // A failed read never offers the template as a fresh start.
    expect(screen.queryByTestId("session-flow-start-action")).toBeNull();
  });

  it("shows the session error that stopped Generate", async () => {
    const view = await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({
          flow: createPromptFlow(template, "skill-a"),
          sessionError: "No chat model is configured",
        })}
      />,
    );
    const banner = screen.getByTestId("session-flow-run-error");
    expect(banner).toHaveTextContent(view.i18n.t("session.flow.runFailed", {
      reason: "No chat model is configured",
    }));
  });

  it("shows no run error banner without a session error", async () => {
    await renderWithI18n(
      <SessionFlowWorkspace
        {...workspaceProps({ flow: createPromptFlow(template) })}
      />,
    );
    expect(screen.queryByTestId("session-flow-run-error")).toBeNull();
  });
});
