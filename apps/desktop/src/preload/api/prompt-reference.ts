import { ipcRenderer } from "electron";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  DesktopPromptReferenceCommitRequest,
  DesktopPromptReferencePreviewRequest,
  PromptKnowledgeIPCReply,
  PromptReferenceImportCommitResult,
  PromptReferenceImportPreview,
  PromptReferenceItem,
} from "@prompthub/shared/types";

export const promptReferenceApi = {
  list: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_REFERENCE_LIST) as Promise<
      PromptKnowledgeIPCReply<PromptReferenceItem[]>
    >,
  remove: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_REFERENCE_REMOVE, id) as Promise<
      PromptKnowledgeIPCReply<{ removed: boolean }>
    >,
  preview: (request: DesktopPromptReferencePreviewRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_REFERENCE_PREVIEW, request) as Promise<
      PromptKnowledgeIPCReply<PromptReferenceImportPreview>
    >,
  commit: (request: DesktopPromptReferenceCommitRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_REFERENCE_COMMIT, request) as Promise<
      PromptKnowledgeIPCReply<PromptReferenceImportCommitResult>
    >,
};