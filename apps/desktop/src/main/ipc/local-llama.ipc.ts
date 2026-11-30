import { app, dialog, ipcMain } from "electron";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import { LocalLlamaEngineService } from "../services/local-llama-engine-service";

let service: LocalLlamaEngineService | null = null;
let quitHookRegistered = false;

function getService(): LocalLlamaEngineService {
  service ??= new LocalLlamaEngineService();
  if (!quitHookRegistered) {
    app.on("before-quit", () => service?.shutdown());
    quitHookRegistered = true;
  }
  return service;
}

export function registerLocalLlamaIPC(): void {
  const engine = getService();
  ipcMain.handle(IPC_CHANNELS.LOCAL_LLAMA_CONFIG_GET, () => engine.readConfig());
  ipcMain.handle(IPC_CHANNELS.LOCAL_LLAMA_CONFIG_SAVE, (_, config: unknown) =>
    engine.saveConfig(config),
  );
  ipcMain.handle(IPC_CHANNELS.LOCAL_LLAMA_STATUS, () => engine.getStatus());
  ipcMain.handle(IPC_CHANNELS.LOCAL_LLAMA_START, () => engine.start());
  ipcMain.handle(IPC_CHANNELS.LOCAL_LLAMA_STOP, () => engine.stop());
  ipcMain.handle(IPC_CHANNELS.LOCAL_LLAMA_RESTART, () => engine.restart());
  ipcMain.handle(IPC_CHANNELS.LOCAL_LLAMA_UNLOAD, () => engine.unload());
  ipcMain.handle(IPC_CHANNELS.LOCAL_LLAMA_READ_LOG, () => engine.readLog());
  ipcMain.handle(IPC_CHANNELS.LOCAL_LLAMA_VRAM_PREVIEW, () => engine.getVramPreview());
  ipcMain.handle(
    IPC_CHANNELS.LOCAL_LLAMA_SELECT_FILE,
    async (_, kind: "executable" | "model") => {
      if (!["executable", "model"].includes(kind)) {
        throw new Error("Invalid local model file selection kind");
      }
      const result = await dialog.showOpenDialog({
        properties: ["openFile"],
        filters:
          kind === "executable"
            ? [
                { name: "infer-serve", extensions: ["exe"] },
                { name: "All files", extensions: ["*"] },
              ]
            : [{ name: "NInfer artifact (.ninfer)", extensions: ["ninfer"] }],
      });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
  );
}
