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
});