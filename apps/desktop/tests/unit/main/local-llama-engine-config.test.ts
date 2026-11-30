import { describe, expect, it } from "vitest";
import { DEFAULT_LOCAL_LLAMA_CONFIG } from "@prompthub/shared/types";
import {
  buildLocalEngineEnv,
  buildLocalLlamaArgs,
  estimateLocalLlamaVramMb,
  normalizeLocalLlamaConfig,
  reducedPoolCandidates,
} from "../../../src/main/services/local-llama-engine-service";

const ninfer = {
  ...DEFAULT_LOCAL_LLAMA_CONFIG,
  executablePath: "D:\\pkg\\engines\\sm120a\\infer-serve.exe",
  modelPath: "G:\\models\\bonsai-2.5.ninfer",
};

describe("local NInfer engine config", () => {
  it("uses the 32K host-KV defaults", () => {
    const config = normalizeLocalLlamaConfig({});
    expect(config).toEqual(DEFAULT_LOCAL_LLAMA_CONFIG);
    expect(config.contextSize).toBe(32768);
    expect(config.inferHostKvMb).toBe(16384);
    expect(config.inferPoolTokens).toBe(11264);
    expect(config.inferKvDtype).toBe("rk2v4-e8");
    expect(config.parallel).toBe(1);
  });

  it("clears legacy GGUF and llama-server paths instead of asking for them", () => {
    const config = normalizeLocalLlamaConfig({
      executablePath: "D:\\tools\\llama.cpp\\llama-server.exe",
      modelPath: "G:\\models\\text.gguf",
      contextSize: 8192,
    });
    expect(config.executablePath).toBe("");
    expect(config.modelPath).toBe("");
    expect(config.contextSize).toBe(8192);
  });

  it("keeps infer-serve and .ninfer paths", () => {
    const config = normalizeLocalLlamaConfig(ninfer);
    expect(config.executablePath).toBe(ninfer.executablePath);
    expect(config.modelPath).toBe(ninfer.modelPath);
  });

  it("builds NInfer serve args with structured output, MTP and host KV", () => {
    const args = buildLocalLlamaArgs(normalizeLocalLlamaConfig(ninfer));
    expect(args[0]).toBe(ninfer.modelPath);
    expect(args).toContain("--structured-output");
    expect(args).toContain("--host-kv-mib");
    expect(args).toContain("16384");
    expect(args).toContain("--kv-capacity");
    expect(args).toContain("11264");
    expect(args).toContain("--spec");
    expect(args).toContain("mtp");
    expect(args).toEqual(expect.arrayContaining(["--draft-tokens", "4"]));
    expect(args).toContain("j27b");
    expect(args).not.toContain("&&");
  });

  it("adds overlay vision arguments only when vision is enabled", () => {
    const enabled = buildLocalLlamaArgs(normalizeLocalLlamaConfig(ninfer));
    expect(enabled).toEqual(
      expect.arrayContaining([
        "--vision",
        "--vision-residency",
        "overlay",
        "--vision-max-merged",
        "128",
      ]),
    );
    const disabled = buildLocalLlamaArgs(
      normalizeLocalLlamaConfig({ ...ninfer, inferVision: false }),
    );
    expect(disabled).not.toContain("--vision");
  });

  it("omits structured output when disabled", () => {
    const args = buildLocalLlamaArgs(
      normalizeLocalLlamaConfig({ ...ninfer, inferStructuredOutput: false }),
    );
    expect(args).not.toContain("--structured-output");
  });

  it("publishes the host KV window only for a ring configuration", () => {
    const env = buildLocalEngineEnv(normalizeLocalLlamaConfig(ninfer));
    expect(env.NINFER_KV_WINDOW).toBe("32768");
    expect(env.NINFER_HOST_PAGEABLE).toBe("1");
    expect(env.NINFER_KV_RETRIEVE).toBe("8192");
    expect(env.NINFER_KV_REUSE_HOSTBACKED).toBe("1");
    expect(env.NINFER_TERNARY_PTQ1_FAST).toBe("1");
    expect(env.NINFER_TERNARY_KVMEM_SCORE).toBe("0");

    const noRing = buildLocalEngineEnv(
      normalizeLocalLlamaConfig({
        ...ninfer,
        contextSize: 8192,
        inferKvWindow: 8192,
        inferPoolTokens: 11264,
        inferKvmemScore: true,
      }),
    );
    expect(noRing.NINFER_KV_WINDOW).toBeUndefined();
    expect(noRing.NINFER_TERNARY_KVMEM_SCORE).toBe("1");
  });

  it("estimates VRAM for the 32K supervisor reservation", () => {
    expect(estimateLocalLlamaVramMb({ contextSize: 32768, parallel: 1 })).toBe(6650);
    expect(estimateLocalLlamaVramMb({ contextSize: 8192, parallel: 2 })).toBe(6962);
  });

  it("reduces the KV pool just enough for the reported VRAM shortfall", () => {
    const justShort = reducedPoolCandidates(
      11264,
      "requested Engine runtime reservation requires 309284096 bytes, but only 296783872 bytes are available for runtime capacity",
    );
    expect(justShort[0]).toBe(10240);
    expect(justShort[0]).toBeLessThan(11264);

    const farShort = reducedPoolCandidates(
      12288,
      "requested Engine runtime reservation requires 369098752 bytes, but only 300000000 bytes are available for runtime capacity",
    );
    expect(farShort[0]).toBeLessThan(12288);
    expect(farShort).toContain(8192);
  });

  it("validates ports, KV dtype and the idle auto-release window", () => {
    expect(() => normalizeLocalLlamaConfig({ port: 80 })).toThrow(/Port/);
    expect(() => normalizeLocalLlamaConfig({ inferKvDtype: "f16" })).toThrow(
      /KV dtype/,
    );
    expect(normalizeLocalLlamaConfig({}).idleUnloadMinutes).toBe(0);
    expect(normalizeLocalLlamaConfig({ idleUnloadMinutes: 30 }).idleUnloadMinutes).toBe(30);
    expect(() => normalizeLocalLlamaConfig({ idleUnloadMinutes: -1 })).toThrow(
      /Idle unload/,
    );
    expect(() => normalizeLocalLlamaConfig({ idleUnloadMinutes: 241 })).toThrow(
      /Idle unload/,
    );
  });

  it("keeps only .ninfer profiles and the ComfyUI address", () => {
    const config = normalizeLocalLlamaConfig({
      modelProfiles: [
        { id: "p1", name: "Bonsai 27B", modelPath: "G:\\models\\bonsai.ninfer", contextSize: 32768 },
        { id: "p2", name: "Old 9B", modelPath: "G:\\models\\mtp.gguf" },
      ],
    });
    expect(config.modelProfiles).toEqual([
      {
        id: "p1",
        name: "Bonsai 27B",
        modelPath: "G:\\models\\bonsai.ninfer",
        contextSize: 32768,
      },
    ]);
    expect(() =>
      normalizeLocalLlamaConfig({
        modelProfiles: [{ id: "", name: "bad", modelPath: "x.ninfer" }],
      }),
    ).toThrow(/id and a name/);
    expect(() =>
      normalizeLocalLlamaConfig({
        modelProfiles: [{ id: "p", name: "bad" }],
      }),
    ).toThrow(/model path/);
    expect(normalizeLocalLlamaConfig({ comfyUrl: "" }).comfyUrl).toBe("");
    expect(() => normalizeLocalLlamaConfig({ comfyUrl: "file:///x" })).toThrow(/http/);
  });
});