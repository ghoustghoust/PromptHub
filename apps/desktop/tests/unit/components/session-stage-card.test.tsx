import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createUnitMaterials } from "@prompthub/core/prompt-script-flow";
import { SessionStageCard } from "../../../src/renderer/components/prompt/SessionStageCard";
import { renderWithI18n } from "../../helpers/i18n";

describe("SessionStageCard", () => {
  it("disables unit run and names the missing slot", async () => {
    await renderWithI18n(
      <SessionStageCard
        stage="unit"
        draft=""
        upstream="Storyboard 1 | ..."
        versions={[]}
        blockers={["materials"]}
        durationSeconds={8}
        materials={createUnitMaterials("first-frame")}
        onDraftChange={() => undefined}
        onGenerate={() => undefined}
        onSave={() => undefined}
        onLoadVersion={() => undefined}
        onDurationChange={() => undefined}
        onMaterialMode={() => undefined}
        onFillSlot={() => undefined}
        onClearSlot={() => undefined}
        running={false}
      />,
    );
    expect(screen.getByTestId("session-unit-run")).toBeDisabled();
    expect(screen.getByTestId("session-stage-blockers").textContent).toMatch(/first frame/i);
  });

  it("shows the read failure with a reset action and blocks saving", async () => {
    const onReset = vi.fn();
    await renderWithI18n(
      <SessionStageCard
        stage="outline"
        draft="half written"
        upstream=""
        versions={[]}
        blockers={[]}
        durationSeconds={8}
        materials={createUnitMaterials("text")}
        onDraftChange={() => undefined}
        onGenerate={() => undefined}
        onSave={() => undefined}
        onLoadVersion={() => undefined}
        onDurationChange={() => undefined}
        onMaterialMode={() => undefined}
        onFillSlot={() => undefined}
        onClearSlot={() => undefined}
        running={false}
        loadFailed
        onReset={onReset}
      />,
    );
    expect(screen.getByTestId("session-stage-reset")).toBeInTheDocument();
    expect(screen.getByTestId("session-stage-save")).toBeDisabled();
    expect(screen.getByTestId("session-stage-generate")).toBeDisabled();
  });

  it("labels the action as rewrite once the stage has versions", async () => {
    const { i18n } = await renderWithI18n(
      <SessionStageCard
        stage="outline"
        draft="An outline."
        upstream=""
        versions={[
          { version: 1, text: "An outline.", createdAt: "2026-12-05T00:00:00.000Z" },
        ]}
        blockers={[]}
        durationSeconds={8}
        materials={createUnitMaterials("text")}
        onDraftChange={() => undefined}
        onGenerate={() => undefined}
        onSave={() => undefined}
        onLoadVersion={() => undefined}
        onDurationChange={() => undefined}
        onMaterialMode={() => undefined}
        onFillSlot={() => undefined}
        onClearSlot={() => undefined}
        running={false}
      />,
    );
    expect(screen.getByTestId("session-stage-generate").textContent).toBe(
      i18n.t("session.flow.rewrite"),
    );
  });

  it("disables save when the draft already matches the latest version", async () => {
    await renderWithI18n(
      <SessionStageCard
        stage="outline"
        draft="An outline."
        upstream=""
        versions={[
          { version: 1, text: "An outline.", createdAt: "2026-12-05T00:00:00.000Z" },
        ]}
        blockers={[]}
        durationSeconds={8}
        materials={createUnitMaterials("text")}
        onDraftChange={() => undefined}
        onGenerate={() => undefined}
        onSave={() => undefined}
        onLoadVersion={() => undefined}
        onDurationChange={() => undefined}
        onMaterialMode={() => undefined}
        onFillSlot={() => undefined}
        onClearSlot={() => undefined}
        running={false}
      />,
    );
    // Saving the same text again would append an identical version.
    expect(screen.getByTestId("session-stage-save")).toBeDisabled();
  });

  it("enables save once the draft differs from the latest version", async () => {
    await renderWithI18n(
      <SessionStageCard
        stage="outline"
        draft="An outline, revised."
        upstream=""
        versions={[
          { version: 1, text: "An outline.", createdAt: "2026-12-05T00:00:00.000Z" },
        ]}
        blockers={[]}
        durationSeconds={8}
        materials={createUnitMaterials("text")}
        onDraftChange={() => undefined}
        onGenerate={() => undefined}
        onSave={() => undefined}
        onLoadVersion={() => undefined}
        onDurationChange={() => undefined}
        onMaterialMode={() => undefined}
        onFillSlot={() => undefined}
        onClearSlot={() => undefined}
        running={false}
      />,
    );
    expect(screen.getByTestId("session-stage-save")).toBeEnabled();
  });

  it("marks a truncated run and names the draft editor", async () => {
    const { i18n } = await renderWithI18n(
      <SessionStageCard
        stage="script"
        draft="A script."
        upstream="An outline."
        versions={[]}
        blockers={[]}
        durationSeconds={8}
        materials={createUnitMaterials("text")}
        onDraftChange={() => undefined}
        onGenerate={() => undefined}
        onSave={() => undefined}
        onLoadVersion={() => undefined}
        onDurationChange={() => undefined}
        onMaterialMode={() => undefined}
        onFillSlot={() => undefined}
        onClearSlot={() => undefined}
        running={false}
        stats={{ truncated: true }}
      />,
    );
    expect(screen.getByTestId("session-stage-truncated").textContent).toBe(
      i18n.t("session.flow.truncated"),
    );
    expect(
      screen.getByRole("textbox", { name: i18n.t("session.flow.draftLabel") }),
    ).toBeInTheDocument();
  });

  it("shows a known run error as copy, not as the raw code and detail", async () => {
    const { i18n } = await renderWithI18n(
      <SessionStageCard
        stage="unit"
        draft=""
        upstream="A storyboard."
        versions={[]}
        blockers={[]}
        durationSeconds={8}
        materials={createUnitMaterials("text")}
        onDraftChange={() => undefined}
        onGenerate={() => undefined}
        onSave={() => undefined}
        onLoadVersion={() => undefined}
        onDurationChange={() => undefined}
        onMaterialMode={() => undefined}
        onFillSlot={() => undefined}
        onClearSlot={() => undefined}
        running={false}
        error="SCRIPT_DURATION_INVALID: Unit duration must be a whole number from 1 to 15 seconds"
      />,
    );
    const text = screen.getByTestId("session-stage-error").textContent ?? "";
    expect(text).toBe(i18n.t("session.flow.error.duration"));
    expect(text).not.toContain("SCRIPT_DURATION_INVALID");
  });

  it("hides an unrecognized run error behind a generic message", async () => {
    const { i18n } = await renderWithI18n(
      <SessionStageCard
        stage="outline"
        draft=""
        upstream=""
        versions={[]}
        blockers={[]}
        durationSeconds={8}
        materials={createUnitMaterials("text")}
        onDraftChange={() => undefined}
        onGenerate={() => undefined}
        onSave={() => undefined}
        onLoadVersion={() => undefined}
        onDurationChange={() => undefined}
        onMaterialMode={() => undefined}
        onFillSlot={() => undefined}
        onClearSlot={() => undefined}
        running={false}
        error="connect ECONNREFUSED 127.0.0.1:8080"
      />,
    );
    const text = screen.getByTestId("session-stage-error").textContent ?? "";
    expect(text).toBe(i18n.t("session.flow.error.generic"));
    expect(text).not.toContain("ECONNREFUSED");
  });
});
