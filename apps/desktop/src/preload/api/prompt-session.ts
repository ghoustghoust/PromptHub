import { ipcRenderer } from "electron";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  PromptFlow,
  PromptFlowTemplate,
  PromptSessionChatReply,
  PromptSessionChatRequest,
  PromptSessionChatStreamEnvelope,
  PromptSessionChatStreamEvent,
  PromptSessionExportResult,
  PromptSessionIPCReply,
  PromptSessionRecord,
  PromptSessionSaveRequest,
  PromptSessionSkill,
  PromptSessionSkillCard,
  PromptSessionSkillFileContent,
  PromptSessionSkillPrepareRequest,
  PromptSessionSkillPrepareResult,
  PromptSessionSummary,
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
  cancel: (runId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_CHAT_CANCEL, runId) as Promise<
      PromptSessionIPCReply<{ canceled: boolean }>
    >,
  countTokens: (request: PromptSessionTokenCountRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_COUNT_TOKENS, request) as Promise<
      PromptSessionIPCReply<PromptSessionTokenCountReply>
    >,
  readSkillFile: (packId: string, relativePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_SKILL_FILE, { packId, relativePath }) as Promise<
      PromptSessionIPCReply<PromptSessionSkillFileContent>
    >,
  listHistory: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_HISTORY_LIST) as Promise<
      PromptSessionIPCReply<PromptSessionSummary[]>
    >,
  getHistory: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_HISTORY_GET, id) as Promise<
      PromptSessionIPCReply<PromptSessionRecord | null>
    >,
  saveHistory: (request: PromptSessionSaveRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_HISTORY_SAVE, request) as Promise<
      PromptSessionIPCReply<PromptSessionRecord>
    >,
  deleteHistory: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_HISTORY_DELETE, id) as Promise<
      PromptSessionIPCReply<{ removed: boolean }>
    >,
  renameHistory: (id: string, title: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_HISTORY_RENAME, { id, title }) as Promise<
      PromptSessionIPCReply<PromptSessionRecord | null>
    >,
  exportHistory: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_HISTORY_EXPORT, id) as Promise<
      PromptSessionIPCReply<PromptSessionExportResult>
    >,
  getFlow: (id?: string | null) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_FLOW_GET, id ?? null) as Promise<
      PromptSessionIPCReply<PromptFlow | null>
    >,
  saveFlow: (flow: PromptFlow, id?: string | null) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_FLOW_SAVE, { flow, id: id ?? null }) as Promise<
      PromptSessionIPCReply<PromptFlow>
    >,
  /**
   * Attaches the unsaved-session flow to a saved session. `ownerSkillId` is the
   * Skill the caller believes owns the flow: a flow owned by another Skill is
   * refused, and an ownerless draft is bound to it before the move. A supplied
   * blank owner is a caller mistake and is rejected, not collapsed into the
   * bare attach form that carries no owner expectation.
   */
  attachFlow: (id: string, ownerSkillId?: string) => {
    if (ownerSkillId === undefined) {
      return ipcRenderer.invoke(
        IPC_CHANNELS.PROMPT_SESSION_FLOW_ATTACH,
        id,
      ) as Promise<PromptSessionIPCReply<PromptFlow | null>>;
    }
    const owner = ownerSkillId.trim();
    if (!owner) {
      throw new Error("ownerSkillId must be a non-empty string");
    }
    return ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_FLOW_ATTACH, {
      id,
      ownerSkillId: owner,
    }) as Promise<PromptSessionIPCReply<PromptFlow | null>>;
  },
  /**
   * Records the Skill an unowned flow runs under. `id` is null for the
   * unsaved-session draft; a flow already owned by another Skill is refused.
   */
  bindFlowOwner: (id: string | null, skillId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_FLOW_BIND, { id, skillId }) as Promise<
      PromptSessionIPCReply<PromptFlow>
    >,
  transferFlowOwner: (
    id: string | null,
    skillId: string,
    expectedOwnerSkillId?: string,
  ) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_FLOW_TRANSFER, {
      id,
      skillId,
      ...(expectedOwnerSkillId ? { expectedOwnerSkillId } : {}),
    }) as Promise<PromptSessionIPCReply<PromptFlow>>,
  /**
   * Removes one stored flow on explicit user request. This is the only call
   * allowed to drop a row the app cannot read; the caller re-reads afterwards.
   */
  deleteFlow: (id?: string | null) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_FLOW_DELETE, id ?? null) as Promise<
      PromptSessionIPCReply<{ removed: boolean }>
    >,
  flowTemplate: (packId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_FLOW_TEMPLATE, { packId }) as Promise<
      PromptSessionIPCReply<PromptFlowTemplate | null>
    >,
};
