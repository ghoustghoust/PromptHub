import { describe, expect, it } from "vitest";
import { parseScriptFlow } from "../src/prompt-script-flow";

const version = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  text: "outline text",
  createdAt: "2026-11-27T00:00:00.000Z",
  ...overrides,
});

describe("parseScriptFlow", () => {
  it("round-trips a stored flow and keeps basedOn", () => {
    const parsed = parseScriptFlow({
      versions: {
        outline: [version()],
        script: [version({ version: 1, text: "script text", basedOn: { outline: 1 } })],
        storyboard: [],
        unit: [],
      },
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.versions.outline[0].text).toBe("outline text");
    expect(parsed?.versions.script[0].basedOn).toEqual({ outline: 1 });
    expect(parsed?.versions.unit).toEqual([]);
  });

  it("returns null for values that are not a flow object", () => {
    expect(parseScriptFlow(null)).toBeNull();
    expect(parseScriptFlow("flow")).toBeNull();
    expect(parseScriptFlow([])).toBeNull();
    expect(parseScriptFlow({ versions: "none" })).toBeNull();
  });

  it("drops malformed versions instead of failing the whole flow", () => {
    const parsed = parseScriptFlow({
      versions: {
        outline: [
          version(),
          version({ version: 0 }),
          version({ text: "   " }),
          version({ createdAt: 5 }),
          { version: 2 },
        ],
        script: [],
        storyboard: [],
        unit: [],
      },
    });
    expect(parsed?.versions.outline).toHaveLength(1);
    expect(parsed?.versions.outline[0].version).toBe(1);
  });

  it("fills missing stages with an empty list", () => {
    const parsed = parseScriptFlow({ versions: { outline: [version()] } });
    expect(parsed?.versions.script).toEqual([]);
    expect(parsed?.versions.storyboard).toEqual([]);
    expect(parsed?.versions.unit).toEqual([]);
  });

  it("keeps only known upstream stages in basedOn", () => {
    const parsed = parseScriptFlow({
      versions: {
        outline: [version()],
        script: [
          version({
            text: "script",
            basedOn: { outline: 1, storyboard: 2, trailer: 3 },
          }),
        ],
        storyboard: [],
        unit: [],
      },
    });
    expect(parsed?.versions.script[0].basedOn).toEqual({ outline: 1 });
  });

  it("reads a stored shot count back with the flow", () => {
    const parsed = parseScriptFlow({
      versions: { outline: [version()] },
      settings: { shotCount: 8 },
    });
    expect(parsed?.settings?.shotCount).toBe(8);
  });

  it("drops an unusable stored shot count instead of trusting it", () => {
    for (const shotCount of [0, 99, 4.5, "8", null]) {
      const parsed = parseScriptFlow({
        versions: { outline: [version()] },
        settings: { shotCount },
      });
      expect(parsed?.settings).toBeUndefined();
      expect(parsed?.versions.outline).toHaveLength(1);
    }
    expect(parseScriptFlow({ versions: { outline: [version()] }, settings: "8" })?.settings)
      .toBeUndefined();
  });

  it("keeps a valid unit run snapshot and drops malformed fields", () => {
    const parsed = parseScriptFlow({
      versions: {
        unit: [
          {
            version: 1,
            text: "u",
            createdAt: "2026-12-02T00:00:00.000Z",
            run: {
              modelId: "m",
              durationSeconds: 8,
              truncated: true,
              budgetTotal: 9000,
              contextTokens: 32768,
              elapsedMs: 10,
              generatedAt: "2026-12-02T00:00:00.000Z",
              extra: "drop me",
            },
          },
        ],
      },
    });
    expect(parsed?.versions.unit[0].run).toEqual({
      modelId: "m",
      durationSeconds: 8,
      truncated: true,
      budgetTotal: 9000,
      contextTokens: 32768,
      elapsedMs: 10,
      generatedAt: "2026-12-02T00:00:00.000Z",
    });
  });

  it("drops a run snapshot without a model id or outside the unit stage", () => {
    const withRun = (run: Record<string, unknown>) =>
      parseScriptFlow({
        versions: {
          outline: [
            {
              version: 1,
              text: "o",
              createdAt: "2026-12-02T00:00:00.000Z",
              run,
            },
          ],
          unit: [
            {
              version: 1,
              text: "u",
              createdAt: "2026-12-02T00:00:00.000Z",
              run,
            },
          ],
        },
      });
    const generatedAt = "2026-12-02T00:00:00.000Z";
    expect(withRun({ modelId: "  ", generatedAt })?.versions.unit[0].run).toBeUndefined();
    expect(withRun({ modelId: "m", generatedAt: "  " })?.versions.unit[0].run).toBeUndefined();
    const kept = withRun({ modelId: "m", generatedAt, durationSeconds: 42 });
    expect(kept?.versions.unit[0].run).toEqual({ modelId: "m", generatedAt });
    expect(kept?.versions.outline[0].run).toBeUndefined();
  });

  it("drops each unusable optional run field and keeps the rest", () => {
    const generatedAt = "2026-12-02T00:00:00.000Z";
    const parsed = parseScriptFlow({
      versions: {
        unit: [
          {
            version: 1,
            text: "u",
            createdAt: generatedAt,
            run: {
              modelId: " m ",
              durationSeconds: 42,
              truncated: "yes",
              budgetTotal: -1,
              contextTokens: "32768",
              elapsedMs: Number.NaN,
              generatedAt: ` ${generatedAt} `,
            },
          },
        ],
      },
    });
    // The reader drops what the write boundary would have rejected, one field
    // at a time, and stores the identity strings trimmed.
    expect(parsed?.versions.unit[0].run).toEqual({ modelId: "m", generatedAt });
  });

  it("reads a stored unit duration back with the flow and drops a bad one", () => {
    const kept = parseScriptFlow({
      versions: { outline: [version()] },
      settings: { durationSeconds: 12 },
    });
    expect(kept?.settings).toEqual({ durationSeconds: 12 });
    for (const durationSeconds of [0, 16, 8.5, "8", null]) {
      const parsed = parseScriptFlow({
        versions: { outline: [version()] },
        settings: { durationSeconds },
      });
      expect(parsed?.settings).toBeUndefined();
    }
  });
});
