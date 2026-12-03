import { describe, expect, it, vi } from "vitest";
import { LocalLlamaEngineService } from "../../../src/main/services/local-llama-engine-service";

describe("local engine start stages", () => {
  it("maps llama-server output to coarse stages and ignores it once running", () => {
    const service = new LocalLlamaEngineService(process.cwd());
    const internals = service as unknown as {
      phase: string;
      stage: string;
      advanceStage: (text: string) => void;
    };
    internals.phase = "starting";
    internals.advanceStage("llama_model_loader: loading model");
    expect(internals.stage).toBe("load-weights");
    internals.advanceStage("load_tensors: loading model tensors");
    expect(internals.stage).toBe("load-weights");
    internals.advanceStage("main: model loaded");
    expect(internals.stage).toBe("health-check");
    internals.phase = "running";
    internals.advanceStage("llama_model_loader: another load?");
    expect(internals.stage).toBe("health-check");
  });

  it("does not clear a replacement child spawned while stopping", async () => {
    const service = new LocalLlamaEngineService(process.cwd());
    const internals = service as unknown as {
      child: unknown;
      phase: string;
      stopIdleMonitor: () => void;
      stopEventLoopMonitor: () => void;
      closeLogStream: () => void;
      readConfig: () => Promise<unknown>;
      snapshot: (config: unknown) => unknown;
      terminate: (child: unknown) => Promise<void>;
      stopInternal: () => Promise<unknown>;
    };
    const original = {};
    const replacement = {};
    internals.child = original;
    internals.phase = "running";
    internals.stopIdleMonitor = vi.fn();
    internals.stopEventLoopMonitor = vi.fn();
    internals.closeLogStream = vi.fn();
    internals.readConfig = vi.fn().mockResolvedValue({});
    internals.snapshot = vi.fn(() => ({ phase: internals.phase }));
    internals.terminate = vi.fn(async () => {
      // A new start installed its child while the old process was terminating.
      internals.child = replacement;
      internals.phase = "starting";
    });

    await internals.stopInternal();

    expect(internals.child).toBe(replacement);
    expect(internals.phase).toBe("starting");
  });

  it("records event-loop percentiles for the last start", () => {
    const service = new LocalLlamaEngineService(process.cwd());
    const internals = service as unknown as {
      startEventLoopMonitor: () => void;
      stopEventLoopMonitor: () => void;
      eventLoopDelayMs: { p50: number; p95: number; max: number } | null;
    };
    internals.startEventLoopMonitor();
    internals.stopEventLoopMonitor();
    expect(internals.eventLoopDelayMs).toMatchObject({
      p50: expect.any(Number),
      p95: expect.any(Number),
      max: expect.any(Number),
    });
    expect(internals.eventLoopDelayMs?.p95).toBeGreaterThanOrEqual(
      internals.eventLoopDelayMs?.p50 ?? 0,
    );
  });
});
