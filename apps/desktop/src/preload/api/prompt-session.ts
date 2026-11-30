import { ipcRenderer } from "electron";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  PromptSessionChatReply,
  PromptSessionChatRequest,
  PromptSessionChatStreamEnvelope,
  PromptSessionChatStreamEvent,
  PromptSessionIPCReply,
  PromptSessionSkill,
  PromptSessionSkillCard,
  PromptSessionSkillPrepareRequest,
  PromptSessionSkillPrepareResult,
  PromptSessionTokenCountReply,
  PromptSessionTokenCountRequest,
} from "@prompthub/shared/types";

export const promptSessionApi = {
  listSkills: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_SKILLS) as Promise<
      PromptSessionIPCReply<PromptSessionSkill[]>
    >,
  skillCard: (packId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_SKILL_CARD, { packId }) as Promise<
      PromptSessionIPCReply<PromptSessionSkillCard>
    >,
  prepareSkill: (request: PromptSessionSkillPrepareRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_SKILL_PREPARE, request) as Promise<
      PromptSessionIPCReply<PromptSessionSkillPrepareResult>
    >,
  chat: async (
    request: PromptSessionChatRequest,
    handlers?: { onEvent?: (event: PromptSessionChatStreamEvent) => void },
  ) => {
    const runId = request.runId?.trim();
    const listener = (_event: Electron.IpcRendererEvent, payload: PromptSessionChatStreamEnvelope) => {
      if (runId && payload?.runId === runId) handlers?.onEvent?.(payload.event);
    };
    if (runId) ipcRenderer.on(IPC_CHANNELS.PROMPT_SESSION_CHAT_STREAM_EVENT, listener);
    try {
      return (await ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_CHAT, request)) as
        PromptSessionIPCReply<PromptSessionChatReply>;
    } finally {
      if (runId) ipcRenderer.removeListener(IPC_CHANNELS.PROMPT_SESSION_CHAT_STREAM_EVENT, listener);
    }
  },
  countTokens: (request: PromptSessionTokenCountRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_COUNT_TOKENS, request) as Promise<
      PromptSessionIPCReply<PromptSessionTokenCountReply>
    >,
};