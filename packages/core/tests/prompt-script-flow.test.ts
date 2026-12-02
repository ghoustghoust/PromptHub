import { describe, expect, it } from "vitest";
import {
  createScriptFlow,
  currentScriptVersion,
  isValidUnitDuration,
  nextScriptStage,
  normalizeScriptShotCount,
  parseScriptFlow,
  PromptScriptFlowError,
  recordScriptStep,
  scriptFlowDuration,
  scriptFlowHasContent,
  scriptFlowShotCount,
  setScriptFlowDuration,
  setScriptFlowShotCount,
  staleScriptStages,
  type PromptScriptFlow,
  type PromptScriptRunSnapshot,
} from "../src/prompt-script-flow";

const at = (day: number) => new Date(Date.UTC(2026, 10, day));

function fillThrough(stages: Array<"outline" | "script" | "storyboard" | "unit">): PromptScriptFlow {
  let flow = createScriptFlow();
  stages.forEach((stage, index) => {
    flow = recordScriptStep(flow, { stage, text: `${stage} text`, now: at(index + 1) }).flow;
  });
  return flow;
}

/** A flow whose three text stages are committed, so a unit can be recorded. */
function readyForUnit(): PromptScriptFlow {
  return {
    ...createScriptFlow(),
    versions: {
      outline: [{ version: 1, text: "o", createdAt: "2026-12-02T00:00:00.000Z" }],
      script: [
        { version: 1, text: "s", createdAt: "2026-12-02T00:01:00.000Z", basedOn: { outline: 1 } },
      ],
      storyboard: [
        { version: 1, text: "b", createdAt: "2026-12-02T00:02:00.000Z", basedOn: { script: 1 } },
      ],
      unit: [],
    },
  };
}

function unitRun(overrides: Record<string, unknown> = {}): PromptScriptRunSnapshot {
  return {
    modelId: "model-local",
    durationSeconds: 8,
    truncated: false,
    budgetTotal: 9000,
    contextTokens: 32768,
    elapsedMs: 1200,
    generatedAt: "2026-12-02T00:03:00.000Z",
    ...overrides,
  };
}

function catchFlowError(run: () => void): PromptScriptFlowError {
  try {
    run();
  } catch (error) {
    if (error instanceof PromptScriptFlowError) return error;
    throw error;
  }
  throw new Error("Expected PromptScriptFlowError");
}

describe("script flow", () => {
  it("advances in order and starts every stage at version 1", () => {
    let flow = createScriptFlow();
    const stages = ["outline", "script", "storyboard", "unit"] as const;
    stages.forEach((stage, index) => {
      const result = recordScriptStep(flow, { stage, text: `${stage} v1`, now: at(index + 1) });
      expect(result.version.version).toBe(1);
      flow = result.flow;
    });
    expect(currentScriptVersion(flow, "unit")?.text).toBe("unit v1");
    expect(nextScriptStage(flow)).toBeNull();
    expect(staleScriptStages(flow)).toEqual([]);
  });

  it("rejects skipping a stage instead of inventing missing facts", () => {
    let flow = createScriptFlow();
    expect(() =>
      recordScriptStep(flow, { stage: "script", text: "script without outline" }),
    ).toThrow("Cannot start script before outline exists");
    flow = recordScriptStep(flow, { stage: "outline", text: "outline" }).flow;
    expect(() =>
      recordScriptStep(flow, { stage: "storyboard", text: "skip script" }),
    ).toThrow("Cannot start storyboard before script exists");
  });

  it("appends a version on revision and keeps the earlier text", () => {
    let flow = fillThrough(["outline", "script"]);
    const revised = recordScriptStep(flow, { stage: "outline", text: "outline v2", now: at(9) });
    flow = revised.flow;
    expect(revised.version.version).toBe(2);
    expect(flow.versions.outline.map((item) => item.text)).toEqual(["outline text", "outline v2"]);
    expect(currentScriptVersion(flow, "outline")?.text).toBe("outline v2");
    expect(currentScriptVersion(flow, "script")?.basedOn).toEqual({ outline: 1 });
  });

  it("marks downstream stages stale when upstream is revised", () => {
    let flow = fillThrough(["outline", "script", "storyboard"]);
    expect(staleScriptStages(flow)).toEqual([]);
    flow = recordScriptStep(flow, { stage: "outline", text: "outline v2", now: at(9) }).flow;
    expect(staleScriptStages(flow)).toEqual(["script"]);
    expect(nextScriptStage(flow)).toBe("script");

    flow = recordScriptStep(flow, { stage: "script", text: "script v2", now: at(10) }).flow;
    expect(staleScriptStages(flow)).toEqual(["storyboard"]);
  });

  it("rejects empty text and unknown stages", () => {
    const flow = createScriptFlow();
    expect(() => recordScriptStep(flow, { stage: "outline", text: "   " })).toThrow(
      "needs non-empty text",
    );
    expect(() =>
      recordScriptStep(flow, { stage: "trailer" as never, text: "x" }),
    ).toThrow("Unknown script stage");
  });

  it("returns a new flow and leaves the input untouched", () => {
    const flow = createScriptFlow();
    const result = recordScriptStep(flow, { stage: "outline", text: "outline" });
    expect(flow.versions.outline).toHaveLength(0);
    expect(result.flow.versions.outline).toHaveLength(1);
    expect(result.flow).not.toBe(flow);
  });

  it("tells an empty flow apart from one that already holds a version", () => {
    // A missing row, a fresh flow and a settings-only row carry no work.
    expect(scriptFlowHasContent(null)).toBe(false);
    expect(scriptFlowHasContent(undefined)).toBe(false);
    expect(scriptFlowHasContent(createScriptFlow())).toBe(false);
    expect(scriptFlowHasContent(setScriptFlowShotCount(createScriptFlow(), 4))).toBe(false);

    expect(scriptFlowHasContent(fillThrough(["outline"]))).toBe(true);
    // Any later stage alone still counts: the unit may be the only saved step.
    const unitOnly: PromptScriptFlow = {
      ...createScriptFlow(),
      versions: {
        ...createScriptFlow().versions,
        unit: [{ version: 1, text: "u", createdAt: "2026-12-02T00:00:00.000Z" }],
      },
    };
    expect(scriptFlowHasContent(unitOnly)).toBe(true);
  });
});

describe("script flow settings", () => {
  it("defaults the scene shot count and keeps a usable setting", () => {
    expect(scriptFlowShotCount(null)).toBe(6);
    expect(scriptFlowShotCount(createScriptFlow())).toBe(6);
    const flow = setScriptFlowShotCount(createScriptFlow(), 9);
    expect(scriptFlowShotCount(flow)).toBe(9);
    expect(flow.settings).toEqual({ shotCount: 9 });
  });

  it("falls back to the default instead of storing an unusable count", () => {
    expect(normalizeScriptShotCount(0)).toBe(6);
    expect(normalizeScriptShotCount(99)).toBe(6);
    expect(normalizeScriptShotCount(4.5)).toBe(6);
    expect(normalizeScriptShotCount("9")).toBe(6);
    expect(normalizeScriptShotCount(1)).toBe(1);
    expect(normalizeScriptShotCount(60)).toBe(60);
  });

  it("keeps the shot count when a stage version is appended", () => {
    const withSetting = setScriptFlowShotCount(createScriptFlow(), 8);
    const result = recordScriptStep(withSetting, { stage: "outline", text: "outline" });
    expect(scriptFlowShotCount(result.flow)).toBe(8);
    // The input flow is not mutated by the caller's setting either.
    expect(withSetting.versions.outline).toHaveLength(0);
  });

  it("does not disturb the version chains when the count changes", () => {
    const filled = fillThrough(["outline", "script"]);
    const updated = setScriptFlowShotCount(filled, 12);
    expect(updated.versions).toEqual(filled.versions);
    expect(filled.settings).toBeUndefined();
  });
});

describe("unit run snapshot", () => {
  it("stores the unit run snapshot on the version", () => {
    const result = recordScriptStep(readyForUnit(), {
      stage: "unit",
      text: "0-8s wide.",
      now: new Date("2026-12-02T00:03:00.000Z"),
      run: unitRun(),
    });
    expect(result.version.run).toEqual({
      modelId: "model-local",
      durationSeconds: 8,
      budgetTotal: 9000,
      contextTokens: 32768,
      elapsedMs: 1200,
      generatedAt: "2026-12-02T00:03:00.000Z",
    });
  });

  it("stores the model id and timestamp without surrounding blanks", () => {
    const { version } = recordScriptStep(readyForUnit(), {
      stage: "unit",
      text: "u",
      run: unitRun({ modelId: "  model-local  ", generatedAt: " 2026-12-02T00:03:00.000Z " }),
    });
    expect(version.run).toEqual({
      modelId: "model-local",
      durationSeconds: 8,
      budgetTotal: 9000,
      contextTokens: 32768,
      elapsedMs: 1200,
      generatedAt: "2026-12-02T00:03:00.000Z",
    });
  });

  it("rejects a run snapshot that breaks the contract at the write boundary", () => {
    const invalidRuns: Array<[string, Record<string, unknown>]> = [
      ["blank model id", { ...unitRun(), modelId: "   " }],
      ["missing model id", { ...unitRun(), modelId: undefined }],
      ["blank generatedAt", { ...unitRun(), generatedAt: "  " }],
      ["duration above the range", { ...unitRun(), durationSeconds: 42 }],
      ["fractional duration", { ...unitRun(), durationSeconds: 8.5 }],
      ["textual duration", { ...unitRun(), durationSeconds: "8" }],
      ["negative budget", { ...unitRun(), budgetTotal: -1 }],
      ["infinite context", { ...unitRun(), contextTokens: Number.POSITIVE_INFINITY }],
      ["NaN elapsed", { ...unitRun(), elapsedMs: Number.NaN }],
      ["non-boolean truncated", { ...unitRun(), truncated: "yes" }],
    ];
    for (const [label, run] of invalidRuns) {
      const error = catchFlowError(() =>
        recordScriptStep(readyForUnit(), { stage: "unit", text: "u", run: run as never }),
      );
      expect(error.code, label).toBe("SCRIPT_RUN_SNAPSHOT_INVALID");
    }
    const named = catchFlowError(() =>
      recordScriptStep(readyForUnit(), {
        stage: "unit",
        text: "u",
        run: { ...unitRun(), durationSeconds: 42 },
      }),
    );
    expect(named.message).toContain("durationSeconds");
  });

  it("keeps the unit snapshot through a JSON round trip", () => {
    const recorded = recordScriptStep(readyForUnit(), {
      stage: "unit",
      text: "0-8s wide.",
      now: new Date("2026-12-02T00:03:00.000Z"),
      run: unitRun(),
    });
    const parsed = parseScriptFlow(JSON.parse(JSON.stringify(recorded.flow)));
    // `truncated: false` and the caller's absent optionals stay absent, so a
    // reload reads exactly the fields the write boundary accepted.
    expect(parsed?.versions.unit[0]).toEqual({
      version: 1,
      text: "0-8s wide.",
      createdAt: "2026-12-02T00:03:00.000Z",
      basedOn: { storyboard: 1 },
      run: {
        modelId: "model-local",
        durationSeconds: 8,
        budgetTotal: 9000,
        contextTokens: 32768,
        elapsedMs: 1200,
        generatedAt: "2026-12-02T00:03:00.000Z",
      },
    });
  });

  it("ignores a run snapshot passed for a text stage", () => {
    let flow = fillThrough(["outline"]);
    flow = recordScriptStep(flow, {
      stage: "script",
      text: "script text",
      run: {
        modelId: "model-local",
        durationSeconds: 8,
        generatedAt: "2026-12-02T00:03:00.000Z",
      },
    }).flow;
    expect(currentScriptVersion(flow, "script")?.run).toBeUndefined();
  });

  it("accepts only whole seconds from 1 to 15", () => {
    expect(isValidUnitDuration(1)).toBe(true);
    expect(isValidUnitDuration(15)).toBe(true);
    expect(isValidUnitDuration(0)).toBe(false);
    expect(isValidUnitDuration(16)).toBe(false);
    expect(isValidUnitDuration(8.5)).toBe(false);
  });
});

describe("unit duration setting", () => {
  it("defaults to eight seconds and keeps a valid setting", () => {
    expect(scriptFlowDuration(null)).toBe(8);
    expect(scriptFlowDuration(createScriptFlow())).toBe(8);
    const flow = setScriptFlowDuration(createScriptFlow(), 12);
    expect(scriptFlowDuration(flow)).toBe(12);
    expect(flow.settings).toEqual({ durationSeconds: 12 });
  });

  it("rejects a duration outside the contract instead of clamping it", () => {
    for (const seconds of [0, 16, 8.5, Number.NaN]) {
      const error = catchFlowError(() => setScriptFlowDuration(createScriptFlow(), seconds));
      expect(error.code).toBe("SCRIPT_DURATION_INVALID");
      expect(error.message).toBe("Unit duration must be a whole number from 1 to 15 seconds");
    }
  });

  it("keeps the duration when a stage version is appended", () => {
    const withSetting = setScriptFlowDuration(createScriptFlow(), 5);
    const result = recordScriptStep(withSetting, { stage: "outline", text: "outline" });
    expect(scriptFlowDuration(result.flow)).toBe(5);
    expect(withSetting.versions.outline).toHaveLength(0);
  });
});
