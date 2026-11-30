import { ipcRenderer } from "electron";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  LocalLlamaEngineConfig,
  LocalLlamaEngineStatus,
  LocalLlamaUnloadResult,
  LocalLlamaVramPreview,
} from "@prompthub/shared/types";

export const localLlamaApi = {
  getConfig: () =>
    ipcRenderer.invoke(IPC_CHANNELS.LOCAL_LLAMA_CONFIG_GET) as Promise<LocalLlamaEngineConfig>,
  saveConfig: (config: LocalLlamaEngineConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.LOCAL_LLAMA_CONFIG_SAVE, config) as Promise<LocalLlamaEngineConfig>,
  getStatus: () =>
    ipcRenderer.invoke(IPC_CHANNELS.LOCAL_LLAMA_STATUS) as Promise<LocalLlamaEngineStatus>,
  start: () =>
    ipcRenderer.invoke(IPC_CHANNELS.LOCAL_LLAMA_START) as Promise<LocalLlamaEngineStatus>,
  stop: () =>
    ipcRenderer.invoke(IPC_CHANNELS.LOCAL_LLAMA_STOP) as Promise<LocalLlamaEngineStatus>,
  restart: () =>
    ipcRenderer.invoke(IPC_CHANNELS.LOCAL_LLAMA_RESTART) as Promise<LocalLlamaEngineStatus>,
  unload: () =>
    ipcRenderer.invoke(IPC_CHANNELS.LOCAL_LLAMA_UNLOAD) as Promise<LocalLlamaUnloadResult>,
  selectFile: (kind: "executable" | "model") =>
    ipcRenderer.invoke(IPC_CHANNELS.LOCAL_LLAMA_SELECT_FILE, kind) as Promise<string | null>,
  readLog: () =>
    ipcRenderer.invoke(IPC_CHANNELS.LOCAL_LLAMA_READ_LOG) as Promise<string>,
  getVramPreview: () =>
    ipcRenderer.invoke(IPC_CHANNELS.LOCAL_LLAMA_VRAM_PREVIEW) as Promise<LocalLlamaVramPreview | null>,
};
