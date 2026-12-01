import { ipcRenderer } from "electron";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  DesktopPromptCorpusImportRequest,
  DesktopPromptCorpusTermExamplesRequest,
  PromptCorpusEntry,
  PromptCorpusImportResult,
  PromptCorpusListResult,
  PromptCorpusQuery,
  PromptCorpusStats,
  PromptKnowledgeIPCReply,
} from "@prompthub/shared/types";

export const promptCorpusApi = {
  list: (query: PromptCorpusQuery = {}) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_CORPUS_LIST, query) as Promise<
      PromptKnowledgeIPCReply<PromptCorpusListResult>
    >,
  stats: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_CORPUS_STATS) as Promise<
      PromptKnowledgeIPCReply<PromptCorpusStats>
    >,
  importFolder: (request: DesktopPromptCorpusImportRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_CORPUS_IMPORT, request) as Promise<
      PromptKnowledgeIPCReply<PromptCorpusImportResult>
    >,
  termExamples: (request: DesktopPromptCorpusTermExamplesRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_CORPUS_TERM_EXAMPLES, request) as Promise<
      PromptKnowledgeIPCReply<PromptCorpusEntry[]>
    >,
};