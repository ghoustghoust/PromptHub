import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  createPromptFlow,
  recordPromptFlowStep,
  skipPromptFlowStep,
} from "@prompthub/core/prompt-flow";
import { parsePromptFlowTemplate } from "@prompthub/core/prompt-flow-template";
import { createUnitMaterials } from "@prompthub/core/prompt-script-flow";
import { SessionFlowStepRail } from "../../../src/renderer/components/prompt/SessionFlowStepRail";
import {
  SessionFlowWorkspace,
  type SessionFlowWorkspaceProps,
} from "../../../src/renderer/components/prompt/SessionFlowWorkspace";
import { SessionModeTabs } from "../../../src/renderer/components/prompt/SessionModeTabs";
import { canOfferFlow } from "../../../src/renderer/components/prompt/session-flow-availability";
import { renderWithI18n } from "../../helpers/i18n";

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
