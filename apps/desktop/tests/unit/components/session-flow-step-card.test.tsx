import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createUnitMaterials } from "@prompthub/core/prompt-script-flow";
import type { PromptFlowStep } from "@prompthub/shared/types";
import {
  SessionFlowStepCard,
  type SessionFlowStepCardProps,
} from "../../../src/renderer/components/prompt/SessionFlowStepCard";
import { renderWithI18n } from "../../helpers/i18n";

const textStep: PromptFlowStep = {
  id: "outline",
  title: "Outline",
  kind: "text",
  dependsOn: [],
};

const optionalUnitStep: PromptFlowStep = {
  id: "unit",
  title: "Unit",
  kind: "unit",
  optional: true,
  dependsOn: ["outline"],
};

function unitControls(
  overrides: Partial<NonNullable<SessionFlowStepCardProps["unit"]>> = {},
): NonNullable<SessionFlowStepCardProps["unit"]> {
  return {
    durationSeconds: 8,
    shotCount: 6,
    materials: createUnitMaterials("text"),
    dialogue: "optional",
    aspectRatio: "",
    resolution: "",
    disabled: false,
    onDurationChange: () => undefined,
    onShotCountChange: () => undefined,
    onMaterialMode: () => undefined,
    onDialogueChange: () => undefined,
    onAspectRatioChange: () => undefined,
    onResolutionChange: () => undefined,
    onFillSlot: () => undefined,
    onDescribeSlot: () => undefined,
    describingSlot: null,
    onClearSlot: () => undefined,
    ...overrides,
  };
}

function cardProps(
  overrides: Partial<SessionFlowStepCardProps>,
): SessionFlowStepCardProps {
  return {
    step: textStep,
    versions: [],
    draft: "",
    blockers: [],
    missingDependencies: [],
    running: false,
    onDraftChange: () => undefined,
    onGenerate: () => undefined,
    onSave: () => undefined,
    onLoadVersion: () => undefined,
    ...overrides,
  };
}

describe("SessionFlowStepCard", () => {
  it("disables unit run and names the missing slot", async () => {
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({
          step: optionalUnitStep,
          blockers: ["materials"],
          unit: unitControls({ materials: createUnitMaterials("first-frame") }),
        })}
      />,
    );
    expect(screen.getByTestId("session-flow-step-run")).toBeDisabled();
    expect(
      screen.getByTestId("session-flow-step-blockers").textContent,
    ).toMatch(/first frame/i);
  });

  it("shows the read failure with a reset action and blocks saving", async () => {
    const onReset = vi.fn();
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({ draft: "half written", loadFailed: true, onReset })}
      />,
    );
    expect(screen.getByTestId("session-flow-step-reset")).toBeInTheDocument();
    expect(screen.getByTestId("session-flow-step-save")).toBeDisabled();
    expect(screen.getByTestId("session-flow-step-run")).toBeDisabled();
  });

  it("labels a legacy step by id in the user's locale", async () => {
    const { i18n } = await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({
          step: {
            id: "storyboard",
            title: "storyboard",
            kind: "text",
            dependsOn: [],
          },
        })}
      />,
      { language: "zh" },
    );
    // A migrated step stores a neutral title, so the card translates the id.
    const label = i18n.t("session.flow.stage.storyboard");
    expect(screen.getByTestId("session-flow-step-card")).toHaveAttribute(
      "aria-label",
      label,
    );
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("keeps the title a Skill declared for a step", async () => {
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({
          step: {
            id: "outline",
            title: "Beat sheet",
            kind: "text",
            dependsOn: [],
          },
        })}
      />,
      { language: "zh" },
    );
    expect(screen.getByText("Beat sheet")).toBeInTheDocument();
  });

  it("labels the action as rewrite once the step has versions", async () => {
    const { i18n } = await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({
          draft: "An outline.",
          versions: [
            {
              version: 1,
              text: "An outline.",
              createdAt: "2026-12-05T00:00:00.000Z",
            },
          ],
        })}
      />,
    );
    expect(screen.getByTestId("session-flow-step-run").textContent).toBe(
      i18n.t("session.flow.rewrite"),
    );
  });

  it("disables save when the draft already matches the latest version", async () => {
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({
          draft: "An outline.",
          versions: [
            {
              version: 1,
              text: "An outline.",
              createdAt: "2026-12-05T00:00:00.000Z",
            },
          ],
        })}
      />,
    );
    // Saving the same text again would append an identical version.
    expect(screen.getByTestId("session-flow-step-save")).toBeDisabled();
  });

  it("disables save when the draft matches the newest of several versions", async () => {
    const versions = [
      {
        version: 2,
        text: "An outline, revised.",
        createdAt: "2026-12-05T00:01:00.000Z",
      },
      {
        version: 1,
        text: "An outline.",
        createdAt: "2026-12-05T00:00:00.000Z",
      },
    ];
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({ draft: "An outline, revised.", versions })}
      />,
    );
    // versions[0] is the newest; matching it would append an identical version.
    expect(screen.getByTestId("session-flow-step-save")).toBeDisabled();
  });

  it("enables save when the draft only matches an older version", async () => {
    const versions = [
      {
        version: 2,
        text: "An outline, revised.",
        createdAt: "2026-12-05T00:01:00.000Z",
      },
      {
        version: 1,
        text: "An outline.",
        createdAt: "2026-12-05T00:00:00.000Z",
      },
    ];
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({ draft: "An outline.", versions })}
      />,
    );
    // Rolling back to older text is a real edit; it may be saved as a new version.
    expect(screen.getByTestId("session-flow-step-save")).toBeEnabled();
  });

  it("enables save once the draft differs from the latest version", async () => {
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({
          draft: "An outline, revised.",
          versions: [
            {
              version: 1,
              text: "An outline.",
              createdAt: "2026-12-05T00:00:00.000Z",
            },
          ],
        })}
      />,
    );
    expect(screen.getByTestId("session-flow-step-save")).toBeEnabled();
  });

  it("marks a truncated run and names the draft editor", async () => {
    const { i18n } = await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({ draft: "A script.", truncated: true })}
      />,
    );
    expect(screen.getByTestId("session-flow-step-truncated").textContent).toBe(
      i18n.t("session.flow.truncated"),
    );
    expect(
      screen.getByRole("textbox", { name: i18n.t("session.flow.draftLabel") }),
    ).toBeInTheDocument();
  });

  it("shows a known run error as copy, not as the raw code and detail", async () => {
    const { i18n } = await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({
          step: optionalUnitStep,
          unit: unitControls(),
          error:
            "SCRIPT_DURATION_INVALID: Unit duration must be a whole number from 1 to 15 seconds",
        })}
      />,
    );
    const text =
      screen.getByTestId("session-flow-step-error").textContent ?? "";
    expect(text).toBe(i18n.t("session.flow.error.duration"));
    expect(text).not.toContain("SCRIPT_DURATION_INVALID");
  });

  it("hides an unrecognized run error behind a generic message", async () => {
    const { i18n } = await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({ error: "connect ECONNREFUSED 127.0.0.1:8080" })}
      />,
    );
    const text =
      screen.getByTestId("session-flow-step-error").textContent ?? "";
    expect(text).toBe(i18n.t("session.flow.error.generic"));
    expect(text).not.toContain("ECONNREFUSED");
  });

  it("offers skip on an optional step", async () => {
    const onSkip = vi.fn();
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({ step: optionalUnitStep, onSkip, unit: unitControls() })}
      />,
    );
    fireEvent.click(screen.getByTestId("session-flow-step-skip"));
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("session-flow-step-unskip")).toBeNull();
  });

  it("offers restore on a skipped step and keeps it from running", async () => {
    const onUnskip = vi.fn();
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({
          step: optionalUnitStep,
          skipped: true,
          onUnskip,
          unit: unitControls(),
        })}
      />,
    );
    expect(screen.getByTestId("session-flow-step-run")).toBeDisabled();
    fireEvent.click(screen.getByTestId("session-flow-step-unskip"));
    expect(onUnskip).toHaveBeenCalledTimes(1);
  });

  it("names the dependency that still has no version", async () => {
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({
          step: optionalUnitStep,
          blockers: ["dependency"],
          missingDependencies: ["Outline"],
          unit: unitControls(),
        })}
      />,
    );
    expect(
      screen.getByTestId("session-flow-step-blockers").textContent,
    ).toContain("Outline");
  });

  it("reports a dialogue choice and keeps slot descriptions visible", async () => {
    const onDialogueChange = vi.fn();
    const materials = createUnitMaterials("first-frame");
    materials.slots[0] = {
      ...materials.slots[0],
      fileName: "saved-first.png",
      description: "A courier under a wet awning.",
    };
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({
          step: optionalUnitStep,
          unit: unitControls({ materials, onDialogueChange }),
        })}
      />,
    );
    fireEvent.click(screen.getByTestId("session-unit-dialogue-required"));
    expect(onDialogueChange).toHaveBeenCalledWith("required");
    expect(
      screen.getByText("A courier under a wet awning."),
    ).toBeInTheDocument();
  });

  it("reports a unit shot count edit and a finish action", async () => {
    const onShotCountChange = vi.fn();
    const onFinish = vi.fn();
    await renderWithI18n(
      <SessionFlowStepCard
        {...cardProps({
          step: optionalUnitStep,
          unit: unitControls({ onShotCountChange }),
          complete: true,
          onFinish,
        })}
      />,
    );
    fireEvent.change(screen.getByTestId("session-unit-shot-count"), {
      target: { value: "4" },
    });
    expect(onShotCountChange).toHaveBeenCalledWith(4);
    fireEvent.click(screen.getByTestId("session-flow-finish"));
    expect(onFinish).toHaveBeenCalledTimes(1);
  });
});
