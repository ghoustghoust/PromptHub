/** NInfer's KV storage layouts that the 27B ternary artifact supports. */
export type LocalInferKvDtype = "rk2v4-e8" | "rk4v4-e8";

/** Saved model preset: the artifact path and the context it was started with. */
export interface LocalLlamaModelProfile {
  id: string;
  name: string;
  modelPath: string;
  contextSize: number;
}

export interface LocalLlamaEngineConfig {
  executablePath: string;
  modelPath: string;
  port: number;
  contextSize: number;
  parallel: number;
  /** Public model id the NInfer server advertises on /v1/models. */
  inferModelId: string;
  /** Pinned host KV budget in MiB; the enabler for >8K windows on 8 GB cards. */
  inferHostKvMb: number;
  /** Ring window in tokens; may exceed the GPU pool when host KV carries the rest. */
  inferKvWindow: number;
  /** GPU-resident KV pool in tokens. */
  inferPoolTokens: number;
  inferKvDtype: LocalInferKvDtype;
  /** Pass --structured-output so OpenAI response_format requests are honoured. */
  inferStructuredOutput: boolean;
  /** Enable the artifact's vision tower (overlay residency on small cards). */
  inferVision: boolean;
  /** Merged tokens per image for the vision overlay window. */
  inferVisionMaxMerged: number;
  /** Host-KV page scoring; off is faster for long-context chat in this build. */
  inferKvmemScore: boolean;
  /** Release the engine after this many idle minutes; 0 keeps it resident. */
  idleUnloadMinutes: number;
  /** Saved model presets shown in Settings. */
  modelProfiles: LocalLlamaModelProfile[];
  /** Address opened by the "release and open ComfyUI" action. */
  comfyUrl: string;
}

export type LocalLlamaEnginePhase =
  | "stopped"
  | "starting"
  | "running"
  | "stopping"
  | "error";

/** Sub-stage while `phase` is `starting`; weights loading is the long one. */
export type LocalLlamaStartStage =
  | "idle"
  | "spawn"
  | "load-weights"
  | "health-check";

export interface LocalLlamaEventLoopDelay {
  p50: number;
  p95: number;
  max: number;
}

export interface LocalLlamaEngineStatus {
  phase: LocalLlamaEnginePhase;
  /** Present while starting; `idle` otherwise. */
  stage?: LocalLlamaStartStage;
  /** Measured during the last start so blocking can be diagnosed, not guessed. */
  eventLoopDelayMs?: LocalLlamaEventLoopDelay | null;
  managed: boolean;
  pid: number | null;
  endpoint: string;
  models: string[];
  /** GPU-resident KV tokens actually in use; may be below the requested pool after a VRAM fallback. */
  kvPoolTokens: number | null;
  /** Pool size requested in settings before any fallback. */
  kvPoolRequestedTokens: number | null;
  /** True when the engine had to start with a smaller pool than requested. */
  kvPoolDegraded: boolean;
  vision: boolean;
  /** false means the model stayed on CPU, which costs an order of magnitude in speed. */
  onGpu: boolean | null;
  /** Total GPU memory in use when the engine became ready; null when unavailable. */
  gpuUsedMb: number | null;
  message: string;
  updatedAt: string;
}

export interface LocalLlamaVramPreview {
  totalMb: number;
  usedMb: number;
  freeMb: number;
  estimatedNeedMb: number;
  ok: boolean;
}

export interface LocalLlamaUnloadResult {
  status: LocalLlamaEngineStatus;
  /** GPU memory the driver reported back after the engine exited; null when unreadable. */
  freedGpuMb: number | null;
  /** True when the engine was started outside PromptHub and had to be terminated by port. */
  stoppedExternal: boolean;
}

export interface LocalLlamaModelConnection {
  apiUrl: string;
  model: string;
  name: string;
  vision: boolean;
  verifiedAt: string;
}

export const DEFAULT_LOCAL_LLAMA_CONFIG: LocalLlamaEngineConfig = {
  executablePath: "",
  modelPath: "",
  port: 8080,
  contextSize: 32768,
  parallel: 1,
  inferModelId: "j27b",
  inferHostKvMb: 16384,
  inferKvWindow: 32768,
  inferPoolTokens: 11264,
  inferKvDtype: "rk2v4-e8",
  inferStructuredOutput: true,
  inferVision: true,
  inferVisionMaxMerged: 128,
  inferKvmemScore: false,
  idleUnloadMinutes: 0,
  modelProfiles: [],
  comfyUrl: "http://127.0.0.1:8288",
};

export function localLlamaEndpoint(port: number): string {
  return `http://127.0.0.1:${port}/v1`;
}