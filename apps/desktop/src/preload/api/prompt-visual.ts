import { ipcRenderer } from "electron";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type { PromptAssetIPCReply } from "@prompthub/shared/types";

/** Display-only reference thumbnails bound to vocabulary terms. */
export const promptVisualApi = {
  thumbnail: (termId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_VISUAL_THUMBNAIL, termId) as Promise<
      PromptAssetIPCReply<string | null>
    >,
};