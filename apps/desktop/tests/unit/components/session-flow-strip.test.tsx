import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createScriptFlow, recordScriptStep } from "@prompthub/core/prompt-script-flow";
import { SessionFlowStrip } from "../../../src/renderer/components/prompt/SessionFlowStrip";
import { renderWithI18n } from "../../helpers/i18n";

describe("SessionFlowStrip", () => {
  it("shows stage status and switches the stage", async () => {
    const onStageChange = vi.fn();
    const flow = recordScriptStep(createScriptFlow(), {
      stage: "outline",
      text: "A courier.",
    }).flow;
    await renderWithI18n(
      <SessionFlowStrip flow={flow} stage="outline" onStageChange={onStageChange} />,
    );
    expect(
      screen.getByTestId("session-flow-stage-outline").getAttribute("data-status"),
    ).toBe("done");
    expect(
      screen.getByTestId("session-flow-stage-script").getAttribute("data-status"),
    ).toBe("next");
    fireEvent.click(screen.getByTestId("session-flow-stage-script"));
    expect(onStageChange).toHaveBeenCalledWith("script");
  });

  it("treats an unstarted flow as outline being next", async () => {
    await renderWithI18n(
      <SessionFlowStrip flow={null} stage="outline" onStageChange={() => undefined} />,
    );
    expect(
      screen.getByTestId("session-flow-stage-outline").getAttribute("data-status"),
    ).toBe("next");
    expect(
      screen.getByTestId("session-flow-stage-unit").getAttribute("data-status"),
    ).toBe("empty");
  });
});
