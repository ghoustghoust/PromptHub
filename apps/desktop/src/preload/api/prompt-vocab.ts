import { ipcRenderer } from "electron";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  DesktopPromptVocabImportLexiconRequest,
  PromptKnowledgeIPCReply,
  PromptVocabLexiconImportResult,
} from "@prompthub/shared/types";

export const promptVocabApi = {
  importLexicon: (request: DesktopPromptVocabImportLexiconRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_VOCAB_IMPORT_LEXICON, request) as Promise<
      PromptKnowledgeIPCReply<PromptVocabLexiconImportResult>
    >,
};
