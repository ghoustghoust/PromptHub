import {
  DEFAULT_LOCAL_LLAMA_CONFIG,
  type LocalInferKvDtype,
  type LocalLlamaEngineConfig,
  type LocalLlamaModelProfile,
} from "@prompthub/shared/types";
import fs from "node:fs";
import path from "node:path";

/** Leave room for the desktop, driver bookkeeping and CUDA context growth. */
export const LOCAL_LLAMA_VRAM_SAFETY_MB = 64;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return true;
}

function readPath(value: unknown, fallback = ""): string {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || value.includes("\0")) {
    throw new Error("Local model paths must be valid strings");
  }
  return value.trim();
}

function readInteger(
  value: unknown,
  fallback: number,
  name: string,
  minimum: number,
  maximum: number,
): number {
  if (value === undefined) return fallback;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return value;
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new Error("Invalid local engine toggle");
  return value;
}

function readInferKvDtype(value: unknown, fallback: LocalInferKvDtype): LocalInferKvDtype {
  if (value === undefined) return fallback;
  if (value === "rk2v4-e8" || value === "rk4v4-e8") return value;
  throw new Error("Unsupported NInfer KV dtype");
}

function readUrl(value: unknown, fallback: string): string {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || value.includes("\0")) {
    throw new Error("ComfyUI URL must be a valid string");
  }
  const url = value.trim();
  if (!url) return "";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("ComfyUI URL must be an absolute http(s) URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("ComfyUI URL must be an absolute http(s) URL");
  }
  return parsed.toString();
}

function isNInferArtifact(value: string): boolean {
  return value.toLowerCase().endsWith(".ninfer");
}

function readProfiles(value: unknown): LocalLlamaModelProfile[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) {
    throw new Error("Model profiles must be an array of at most 20 items");
  }
  const profiles: LocalLlamaModelProfile[] = [];
  value.forEach((entry, index) => {
    if (!isRecord(entry)) throw new Error(`Model profile ${index} must be an object`);
    const id = readPath(entry.id);
    const name = readPath(entry.name);
    const modelPath = readPath(entry.modelPath);
    if (!id || !name) throw new Error(`Model profile ${index} needs an id and a name`);
    if (!modelPath) throw new Error(`Model profile ${index} needs a model path`);
    // Only NInfer artifacts survive the migration; legacy GGUF profiles are dropped.
    if (!isNInferArtifact(modelPath)) return;
    profiles.push({
      id,
      name,
      modelPath,
      contextSize: readInteger(entry.contextSize, 32768, "Profile context size", 512, 262144),
    });
  });
  return profiles;
}

/**
 * Engine-side VRAM estimate in MiB for the NInfer supervisor. The value is
 * compared with free memory after an unload, so it excludes the desktop.
 */
export function estimateLocalLlamaVramMb(
  config: Pick<LocalLlamaEngineConfig, "contextSize" | "parallel">,
): number {
  const contextSize = config.contextSize;
  const baseMb = contextSize >= 32768 ? 6650 : 6450;
  const parallelMb = Math.max(0, config.parallel - 1) * 512;
  return Math.round(baseMb + parallelMb);
}

export function normalizeLocalLlamaConfig(
  value: unknown,
): LocalLlamaEngineConfig {
  if (!isRecord(value)) throw new Error("Local engine config must be an object");
  const defaults = DEFAULT_LOCAL_LLAMA_CONFIG;
  const requestedModelPath = readPath(value.modelPath);
  // Legacy GGUF paths no longer ship. Clear them instead of asking the user
  // to pick a GGUF again.
  const modelPath = isNInferArtifact(requestedModelPath) ? requestedModelPath : "";
  const requestedExe = readPath(value.executablePath);
  const executablePath = /infer-serve/i.test(path.basename(requestedExe))
    ? requestedExe
    : "";
  return {
    executablePath,
    modelPath,
    port: readInteger(value.port, defaults.port, "Port", 1024, 65535),
    contextSize: readInteger(value.contextSize, defaults.contextSize, "Context size", 512, 262144),
    parallel: readInteger(value.parallel, defaults.parallel, "Parallel slots", 1, 8),
    inferModelId: readPath(value.inferModelId) || defaults.inferModelId,
    inferHostKvMb: readInteger(
      value.inferHostKvMb,
      defaults.inferHostKvMb,
      "Host KV budget",
      512,
      32768,
    ),
    inferKvWindow: readInteger(
      value.inferKvWindow,
      defaults.inferKvWindow,
      "KV window",
      512,
      262144,
    ),
    inferPoolTokens: readInteger(
      value.inferPoolTokens,
      defaults.inferPoolTokens,
      "KV pool",
      512,
      262144,
    ),
    inferKvDtype: readInferKvDtype(value.inferKvDtype, defaults.inferKvDtype),
    inferStructuredOutput: readBoolean(
      value.inferStructuredOutput,
      defaults.inferStructuredOutput,
    ),
    inferVision: readBoolean(value.inferVision, defaults.inferVision),
    inferVisionMaxMerged: readInteger(
      value.inferVisionMaxMerged,
      defaults.inferVisionMaxMerged,
      "Vision merged tokens",
      32,
      4096,
    ),
    inferKvmemScore: readBoolean(value.inferKvmemScore, defaults.inferKvmemScore),
    idleUnloadMinutes: readInteger(
      value.idleUnloadMinutes,
      defaults.idleUnloadMinutes,
      "Idle unload minutes",
      0,
      240,
    ),
    modelProfiles: readProfiles(value.modelProfiles),
    comfyUrl: readUrl(value.comfyUrl, defaults.comfyUrl),
  };
}

function inferModelId(config: LocalLlamaEngineConfig): string {
  if (config.inferModelId.trim()) return config.inferModelId.trim();
  const base = config.modelPath.split(/[\\/]/).pop() ?? "local-model";
  return base.replace(/\.ninfer$/i, "") || "local-model";
}

/** NInfer's serve CLI takes the artifact as its positional first argument. */
export function buildInferServeArgs(config: LocalLlamaEngineConfig): string[] {
  const window = Math.max(config.inferKvWindow, config.contextSize);
  const ring = window > config.inferPoolTokens;
  const args = [
    config.modelPath,
    "--host", "127.0.0.1",
    "--port", String(config.port),
    "--model-id", inferModelId(config),
    "--max-context", String(config.contextSize),
    "--kv-capacity", String(ring ? config.inferPoolTokens : window),
    "--kv-dtype", config.inferKvDtype,
    "--host-kv-mib", String(config.inferHostKvMb),
    "--prefill-chunk", "256",
    "--max-concurrency", String(config.parallel),
    "--no-cuda-graph",
    "--gdn-state-fp16",
    "--device-state-slots", "0",
    "--auto-long-anchors",
    "--spec", "mtp",
    "--draft-tokens", "4",
    "--mtp-attention-window", "8",
    "--no-thinking",
    "--max-shared-prefixes", "0",
    "--no-webui",
  ];
  if (config.inferStructuredOutput) args.push("--structured-output");
  if (config.inferVision) {
    args.push(
      "--vision",
      "--vision-residency",
      "overlay",
      "--vision-max-merged",
      String(config.inferVisionMaxMerged),
    );
  }
  return args;
}

/** Compatibility name used by the IPC/service layer; NInfer is the only engine. */
export function buildLocalLlamaArgs(config: LocalLlamaEngineConfig): string[] {
  return buildInferServeArgs(config);
}

/** Extra environment the NInfer ring/VM path reads at startup. */
export function buildLocalEngineEnv(
  config: LocalLlamaEngineConfig,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // The packaged engine keeps its CUDA/runtime DLLs two levels above the arch
  // folder (engines/<arch>/infer-serve.exe + runtime/).
  const runtimeDir = path.resolve(
    path.dirname(config.executablePath),
    "..",
    "..",
    "runtime",
  );
  if (fs.existsSync(runtimeDir)) {
    env.PATH = `${runtimeDir}${path.delimiter}${env.PATH ?? ""}`;
  }
  const window = Math.max(config.inferKvWindow, config.contextSize);
  if (window > config.inferPoolTokens) env.NINFER_KV_WINDOW = String(window);
  env.NINFER_HOST_PAGEABLE = "1";
  env.NINFER_KV_RETRIEVE = "8192";
  env.NINFER_KV_REUSE_HOSTBACKED = "1";
  env.NINFER_TERNARY_PTQ1_FAST = "1";
  env.NINFER_TERNARY_KVMEM_SCORE = config.inferKvmemScore ? "1" : "0";
  return env;
}

export { DEFAULT_LOCAL_LLAMA_CONFIG } from "@prompthub/shared/types";