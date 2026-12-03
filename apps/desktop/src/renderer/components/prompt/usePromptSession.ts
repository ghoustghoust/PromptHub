import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  PromptSessionAttachment,
  PromptSessionAttachmentRole,
  PromptSessionMaterialsSnapshot,
  PromptSessionRecord,
  PromptSessionSaveRequest,
  PromptSessionSkill,
  PromptSessionSkillCard,
  PromptSessionSkillPrepareResult,
  PromptSessionStreamStats,
  PromptSessionSummary,
} from "@prompthub/shared/types";
import {
  clampContextTier,
  contextTierLabel,
  contextTiersFor,
} from "@prompthub/shared/utils/context-tiers";
import {
  composeHistoricalAttachmentNote,
  composeSessionAttachmentNote,
  MAX_SESSION_ATTACHMENTS,
} from "@prompthub/shared/utils/session-attachments";
import { estimatePromptTokens } from "@prompthub/shared/utils/prompt-token-estimate";
import { useSettingsStore } from "../../stores/settings.store";
import { usePromptStore } from "../../stores/prompt.store";
import { LOCAL_LLAMA_MODEL_ID } from "../../stores/settings/settings-ai-actions";
import { chatCompletion } from "../../services/ai";
import type { SessionMessage } from "./session-conversation";
import { resolveImagePromptReverseConfig } from "./image-prompt-reverse-utils";
import { composeSessionSystem } from "./session-materials";

const OUTPUT_RESERVE_TOKENS = 4096;
const EMPTY_MATERIALS: PromptSessionMaterialsSnapshot = { terms: [], referenceIds: [] };

function imageMimeType(fileName: string): string {
  const extension = fileName.split(".").pop()?.toLowerCase();
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "webp") return "image/webp";
  if (extension === "gif") return "image/gif";
  if (extension === "bmp") return "image/bmp";
  return "image/png";
}

function titleFromMessages(messages: SessionMessage[], fallback: string): string {
  const firstLine = messages
    .find((message) => message.role === "user")
    ?.text.split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return firstLine?.slice(0, 48) || fallback;
}

export interface PromptSessionPersistenceOptions {
  materialsSnapshot?: PromptSessionMaterialsSnapshot;
  restoreMaterials?: (materials: PromptSessionMaterialsSnapshot) => void;
  /**
   * Called with the id of a session a save just created. An update of an already
   * saved session keeps the flow where it is, so it is not reported.
   */
  onSessionCreated?: (id: string) => void;
}

/** Skill-driven session: one skill, free conversation, explicit save later. */
export function usePromptSession(
  maxContextTokens = 32768,
  kvPoolTokens: number | null = null,
  materialsText = "",
  materialTokens = 0,
  persistence: PromptSessionPersistenceOptions = {},
) {
  const { t } = useTranslation();
  const createPrompt = usePromptStore((state) => state.createPrompt);
  const aiModels = useSettingsStore((state) => state.aiModels);
  const routeDefaults = useSettingsStore((state) => state.modelRouteDefaults);
  const scenarioModelDefaults = useSettingsStore(
    (state) => state.scenarioModelDefaults,
  );
  const aiProvider = useSettingsStore((state) => state.aiProvider);
  const aiApiProtocol = useSettingsStore((state) => state.aiApiProtocol);
  const aiApiKey = useSettingsStore((state) => state.aiApiKey);
  const aiApiUrl = useSettingsStore((state) => state.aiApiUrl);
  const aiModel = useSettingsStore((state) => state.aiModel);
  const chatModels = useMemo(
    () => aiModels.filter(
      (model) =>
        (model.type ?? "chat") === "chat" &&
        model.capabilities?.chat !== false &&
        (model.apiProtocol ?? "openai") === "openai",
    ),
    [aiModels],
  );
  const [skills, setSkills] = useState<PromptSessionSkill[]>([]);
  const [installingSkill, setInstallingSkill] = useState(false);
  const [selectedSkillId, setSelectedSkillId] = useState("");
  const [card, setCard] = useState<PromptSessionSkillCard | null>(null);
  const [prepared, setPrepared] = useState<PromptSessionSkillPrepareResult | null>(null);
  const [messages, setMessages] = useState<SessionMessage[]>([]);
  const [draftAttachments, setDraftAttachments] = useState<PromptSessionAttachment[]>([]);

  const [llmModelId, setLlmModelId] = useState("");
  const selectedModelContextWindow = useMemo(
    () => chatModels.find((model) => model.id === llmModelId)?.contextWindow,
    [chatModels, llmModelId],
  );
  const effectiveMaxContextTokens = selectedModelContextWindow
    ? Math.min(maxContextTokens, selectedModelContextWindow)
    : maxContextTokens;
  const contextTiers = useMemo(
    () => contextTiersFor(effectiveMaxContextTokens),
    [effectiveMaxContextTokens],
  );
  const [contextTokens, setContextTokensState] = useState(
    () => clampContextTier(effectiveMaxContextTokens, effectiveMaxContextTokens),
  );
  const [contextNotice, setContextNotice] = useState("");
  const maxContextTokensRef = useRef(effectiveMaxContextTokens);
  const contextTokensRef = useRef(contextTokens);
  useEffect(() => {
    contextTokensRef.current = contextTokens;
  }, [contextTokens]);
  useEffect(() => {
    maxContextTokensRef.current = effectiveMaxContextTokens;
    const current = contextTokensRef.current;
    const next = clampContextTier(current, effectiveMaxContextTokens);
    if (next === current) return;
    setContextTokensState(next);
    setContextNotice(t("session.context.clamped", { tier: contextTierLabel(next) }));
  }, [effectiveMaxContextTokens, t]);
  const [streamStats, setStreamStats] = useState<PromptSessionStreamStats | null>(null);
  const [firstTokenMs, setFirstTokenMs] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [routing, setRouting] = useState(false);
  const [error, setError] = useState("");
  /**
   * The reason the last on-demand Skill prepare failed. A step run shows this
   * inside the flow workspace, where the chat error is not on screen.
   */
  const [prepareError, setPrepareError] = useState("");
  const [describingAttachmentId, setDescribingAttachmentId] = useState<string | null>(null);
  const [savingMessageId, setSavingMessageId] = useState<string | null>(null);
  const [savedPromptIds, setSavedPromptIds] = useState<Record<string, string>>({});
  const [truncatedMessageIds, setTruncatedMessageIds] = useState<Record<string, boolean>>({});
  const [history, setHistory] = useState<PromptSessionSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [historyNotice, setHistoryNotice] = useState("");
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState("");
  const activeSessionIdRef = useRef<string | null>(null);
  const sessionTitleRef = useRef("");
  const skipNextSaveRef = useRef(false);
  /**
   * Bumped whenever the workbench leaves the conversation a save belongs to
   * (new session, loaded session, skill switch). A save that resolves after the
   * bump must not hand its flow to, or rebind, the conversation now on screen.
   */
  const sessionGenerationRef = useRef(0);
  /** Newest history read; an older reply must not replace the newer session. */
  const loadRequestRef = useRef(0);
  /** The chat run the current conversation owns; a switch cancels it. */
  const activeChatRunRef = useRef<string | null>(null);
  const cancelActiveChat = useCallback(() => {
    const runId = activeChatRunRef.current;
    activeChatRunRef.current = null;
    if (!runId) return;
    setRunning(false);
    const cancel = window.api.promptSession.cancel;
    if (cancel) void cancel(runId).catch(() => undefined);
  }, []);
  const materialsSnapshot = persistence.materialsSnapshot ?? EMPTY_MATERIALS;
  const restoreMaterials = persistence.restoreMaterials;
  /**
   * The callback is read through a ref instead of being an effect dependency: a
   * new identity per render would restart the save debounce and starve it.
   */
  const onSessionCreatedRef = useRef(persistence.onSessionCreated);
  useEffect(() => {
    onSessionCreatedRef.current = persistence.onSessionCreated;
  }, [persistence.onSessionCreated]);

  const loadSkills = useCallback(async (): Promise<PromptSessionSkill[]> => {
    const reply = await window.api.promptSession.listSkills();
    if (reply.ok !== true) throw new Error(reply.error.message);
    setSkills(reply.data);
    return reply.data;
  }, []);

  useEffect(() => {
    let active = true;
    void loadSkills()
      .then((data) => {
        if (!active) return;
        if (data[0]) setSelectedSkillId((current) => current || data[0].id);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      active = false;
    };
  }, [loadSkills]);

  useEffect(() => {
    if (chatModels.some((model) => model.id === llmModelId)) return;
    const routedId = routeDefaults.mainText ?? routeDefaults.fastText;
    const next =
      chatModels.find((model) => model.id === routedId) ??
      chatModels.find((model) => model.isDefault) ??
      chatModels[0];
    setLlmModelId(next?.id ?? "");
  }, [chatModels, routeDefaults, llmModelId]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    sessionTitleRef.current = sessionTitle;
  }, [sessionTitle]);

  const loadSession = useCallback(async (id: string) => {
    const getHistory = window.api.promptSession.getHistory;
    if (!getHistory) return;
    // Switching to another conversation invalidates saves and the active run.
    sessionGenerationRef.current += 1;
    const request = loadRequestRef.current + 1;
    loadRequestRef.current = request;
    cancelActiveChat();
    setHistoryLoading(true);
    setError("");
    setPrepareError("");
    try {
      const reply = await getHistory(id);
      if (loadRequestRef.current !== request) return;
      if (reply.ok !== true) throw new Error(reply.error.message);
      const record = reply.data;
      if (!record) throw new Error(`Session was not found: ${id}`);
      setSelectedSkillId(record.skillPackId);
      if (record.llmModelId) setLlmModelId(record.llmModelId);
      setMessages(record.messages.map((message) => ({
        id: message.id,
        role: message.role,
        text: message.content,
        ...(message.attachments?.length ? { attachments: message.attachments } : {}),
      })));
      setDraftAttachments([]);
      setContextTokensState(
        record.contextTokens === undefined
          ? maxContextTokensRef.current
          : clampContextTier(record.contextTokens, maxContextTokensRef.current),
      );
      setTruncatedMessageIds(Object.fromEntries(
        record.messages
          .filter((message) => message.truncated)
          .map((message) => [message.id, true]),
      ));
      setStreamStats(null);
      setFirstTokenMs(null);
      activeSessionIdRef.current = record.id;
      sessionTitleRef.current = record.title;
      setActiveSessionId(record.id);
      setSessionTitle(record.title);
      skipNextSaveRef.current = true;
      restoreMaterials?.(record.materials);

      try {
        const cardReply = await window.api.promptSession.skillCard(record.skillPackId);
        if (cardReply.ok !== true) throw new Error(cardReply.error.message);
        const card = cardReply.data;
        let restored: PromptSessionSkillPrepareResult | null = null;
        if (record.route) {
          const file = card.files.find((candidate) => candidate.path === record.route?.filePath);
          const contentReply = window.api.promptSession.readSkillFile
            ? await window.api.promptSession.readSkillFile(record.skillPackId, record.route.filePath)
            : null;
          if (file && contentReply?.ok === true) {
            let promptTokens = record.route.promptTokens ?? file.tokens;
            const firstUser = record.messages.find((message) => message.role === "user")?.content;
            if (firstUser) {
              const counted = await window.api.promptSession.countTokens({
                llmModelId: record.llmModelId,
                system: contentReply.data.content,
                messages: [{ role: "user", content: firstUser }],
              });
              if (counted.ok === true) promptTokens = counted.data.tokens;
            }
            restored = {
              card,
              file,
              content: contentReply.data.content,
              plan: record.route.plan,
              warnings: record.route.warnings,
              routeSource: record.route.routeSource,
              promptTokens,
              tokenMethod: record.route.tokenMethod ?? "tokenizer",
            };
          }
        }
        if (loadRequestRef.current !== request) return;
        setCard(card);
        setPrepared(restored);
      } catch (cause) {
        if (loadRequestRef.current !== request) return;
        setCard(null);
        setPrepared(null);
        setError(
          `Session restored, but its skill could not be loaded: ${
            cause instanceof Error ? cause.message : String(cause)
          }`,
        );
      }
    } catch (cause) {
      if (loadRequestRef.current !== request) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (loadRequestRef.current === request) setHistoryLoading(false);
    }
  }, [cancelActiveChat, restoreMaterials]);

  useEffect(() => {
    const listHistory = window.api.promptSession.listHistory;
    if (!listHistory) return;
    let active = true;
    void listHistory()
      .then(async (reply) => {
        if (!active) return;
        if (reply.ok !== true) {
          setHistoryError(reply.error.message);
          return;
        }
        setHistory(reply.data);
        if (reply.data[0]) await loadSession(reply.data[0].id);
      })
      .catch((cause: unknown) => {
        if (active) setHistoryError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      active = false;
    };
  }, [loadSession]);

  const startNewSession = useCallback(() => {
    sessionGenerationRef.current += 1;
    loadRequestRef.current += 1;
    cancelActiveChat();
    activeSessionIdRef.current = null;
    sessionTitleRef.current = "";
    skipNextSaveRef.current = false;
    setActiveSessionId(null);
    setSessionTitle("");
    setMessages([]);
    setDraftAttachments([]);
    setContextTokensState(maxContextTokensRef.current);
    setPrepared(null);
    setStreamStats(null);
    setFirstTokenMs(null);
    setTruncatedMessageIds({});
    setError("");
    setPrepareError("");
  }, [cancelActiveChat]);

  const addAttachmentFiles = useCallback(async (files: File[]) => {
    const images = files.filter(
      (file) =>
        file.type.startsWith("image/") ||
        /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name),
    );
    if (images.length === 0) return;
    const room = MAX_SESSION_ATTACHMENTS - draftAttachments.length;
    if (room <= 0) {
      setError(t("session.attachment.limit", { count: MAX_SESSION_ATTACHMENTS }));
      return;
    }
    setError("");
    const added: PromptSessionAttachment[] = [];
    try {
      for (const file of images.slice(0, room)) {
        if (file.size > 20 * 1024 * 1024) {
          throw new Error(`${file.name} exceeds 20 MB`);
        }
        const saved = await window.electron?.saveImageBuffer?.(await file.arrayBuffer());
        if (!saved) throw new Error(`Image storage returned no file for ${file.name}`);
        added.push({
          id: crypto.randomUUID(),
          role: "reference",
          fileName: saved,
          label: (file.name.replace(/\.[^.]+$/, "").trim() || file.name).slice(0, 80),
        });
      }
      setDraftAttachments((current) =>
        [...current, ...added].slice(0, MAX_SESSION_ATTACHMENTS),
      );
    } catch (cause) {
      if (added.length > 0) {
        setDraftAttachments((current) =>
          [...current, ...added].slice(0, MAX_SESSION_ATTACHMENTS),
        );
      }
      setError(
        `${t("session.attachment.readFailed")} ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );
    }
  }, [draftAttachments.length, t]);

  const removeDraftAttachment = useCallback((id: string) => {
    setDraftAttachments((current) => current.filter((attachment) => attachment.id !== id));
  }, []);

  const setDraftAttachmentRole = useCallback(
    (id: string, role: PromptSessionAttachmentRole) => {
      setDraftAttachments((current) =>
        current.map((attachment) => {
          if (attachment.id === id) return { ...attachment, role };
          // A turn has at most one first and one last frame; the new holder
          // wins and the previous holder becomes a plain reference.
          if (role !== "reference" && attachment.role === role) {
            return { ...attachment, role: "reference" };
          }
          return attachment;
        }),
      );
    },
    [],
  );

  const describeImageFile = useCallback(async (fileName: string): Promise<string> => {
    const config = resolveImagePromptReverseConfig({
      aiModels,
      scenarioModelDefaults,
      modelRouteDefaults: routeDefaults,
      aiProvider,
      aiApiProtocol,
      aiApiKey,
      aiApiUrl,
      aiModel,
    });
    if (!config) throw new Error(t("session.attachment.noVision"));
    const base64 = await window.electron?.readImageBase64?.(fileName);
    if (!base64) throw new Error(t("session.attachment.describeFailed"));
    const reply = await chatCompletion(
      config,
      [
        {
          role: "system",
          content:
            "You describe reference images for a text-only prompt writer. Return plain text only. Report visible subject, action, setting, framing, lighting, color, material, and style. Separate observation from inference. Do not guess names, brands, artists, or text that is not visible.",
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Describe this reference image so another model can write a prompt from the description.",
            },
            {
              type: "image_url",
              image_url: {
                url: `data:${imageMimeType(fileName)};base64,${base64}`,
                detail: "auto",
              },
            },
          ],
        },
      ],
      { temperature: 0.2, maxTokens: 1200, topK: 20, requestId: crypto.randomUUID() },
    );
    const description = reply.content.trim().slice(0, 4000);
    if (!description) throw new Error("The vision model returned an empty description");
    return description;
  }, [
    aiApiKey,
    aiApiProtocol,
    aiApiUrl,
    aiModel,
    aiModels,
    aiProvider,
    routeDefaults,
    scenarioModelDefaults,
    t,
  ]);

  const describeAttachment = useCallback(async (id: string) => {
    const attachment = draftAttachments.find((candidate) => candidate.id === id);
    if (!attachment || describingAttachmentId) return;
    setDescribingAttachmentId(id);
    setError("");
    try {
      const description = await describeImageFile(attachment.fileName);
      setDraftAttachments((current) =>
        current.map((candidate) =>
          candidate.id === id ? { ...candidate, description } : candidate,
        ),
      );
    } catch (cause) {
      setError(
        `${t("session.attachment.describeFailed")} ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );
    } finally {
      setDescribingAttachmentId(null);
    }
  }, [describeImageFile, describingAttachmentId, draftAttachments, t]);

  const deleteSession = useCallback(async (id: string) => {
    const remove = window.api.promptSession.deleteHistory;
    if (!remove) return false;
    const reply = await remove(id);
    if (reply.ok !== true) {
      setHistoryError(reply.error.message);
      return false;
    }
    setHistory((current) => current.filter((entry) => entry.id !== id));
    if (activeSessionIdRef.current === id) startNewSession();
    return reply.data.removed;
  }, [startNewSession]);

  const renameSession = useCallback(async (id: string, title: string) => {
    const rename = window.api.promptSession.renameHistory;
    if (!rename) return false;
    const reply = await rename(id, title);
    if (reply.ok !== true || !reply.data) {
      setHistoryError(reply.ok === true ? "Session was not found" : reply.error.message);
      return false;
    }
    const renamed = reply.data;
    setHistory((current) => current.map((entry) =>
      entry.id === renamed.id ? { ...entry, title: renamed.title, updatedAt: renamed.updatedAt } : entry,
    ));
    if (activeSessionIdRef.current === renamed.id) {
      sessionTitleRef.current = renamed.title;
      setSessionTitle(renamed.title);
    }
    setHistoryError("");
    return true;
  }, []);

  const exportSession = useCallback(async (id: string) => {
    const exportHistory = window.api.promptSession.exportHistory;
    if (!exportHistory) return false;
    const reply = await exportHistory(id);
    if (reply.ok !== true) {
      setHistoryError(reply.error.message);
      return false;
    }
    if (reply.data.path) setHistoryNotice(t("session.exportedSession", { path: reply.data.path }));
    else setHistoryNotice("");
    return Boolean(reply.data.path);
  }, [t]);

  const installSkill = useCallback(async () => {
    const selectFolder = window.electron?.selectFolder;
    if (!selectFolder) return;
    const rootPath = await selectFolder();
    if (!rootPath) return;
    setInstallingSkill(true);
    setError("");
    setPrepareError("");
    try {
      const preview = await window.api.promptKnowledge.previewPack({ rootPath });
      if (preview.ok !== true) throw new Error(preview.error.message);
      const committed = await window.api.promptKnowledge.commitImport({ preview: preview.data });
      if (committed.ok !== true) throw new Error(committed.error.message);
      const data = await loadSkills();
      const installedId = committed.data.packIds[0];
      if (!installedId) throw new Error("The selected folder did not contain an installable skill");
      const cardReply = await window.api.promptSession.skillCard(installedId);
      if (cardReply.ok !== true) throw new Error(cardReply.error.message);
      // A new skill starts a fresh conversation; saves and the old run are stale.
      sessionGenerationRef.current += 1;
      loadRequestRef.current += 1;
      cancelActiveChat();
      activeSessionIdRef.current = null;
      sessionTitleRef.current = "";
      setActiveSessionId(null);
      setSessionTitle("");
      setSelectedSkillId(installedId);
      setCard(cardReply.data);
      setPrepared(null);
      setMessages([]);
      setDraftAttachments([]);
      setContextTokensState(maxContextTokensRef.current);
      setStreamStats(null);
      setFirstTokenMs(null);
      setTruncatedMessageIds({});
      if (!data.some((skill) => skill.id === installedId)) {
        setSkills((current) => [
          ...current,
          { id: installedId, name: cardReply.data.name, sourcePath: cardReply.data.sourcePath },
        ]);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setInstallingSkill(false);
    }
  }, [cancelActiveChat, loadSkills]);

  const selectSkill = useCallback((id: string) => {
    if (id === selectedSkillId) return;
    setSelectedSkillId(id);
    setCard(null);
    setPrepared(null);
    setMessages([]);
    setDraftAttachments([]);
    setContextTokensState(maxContextTokensRef.current);
    setStreamStats(null);
    setFirstTokenMs(null);
    setTruncatedMessageIds({});
    // Switching skill starts a fresh conversation; saves and the old run are stale.
    sessionGenerationRef.current += 1;
    loadRequestRef.current += 1;
    cancelActiveChat();
    activeSessionIdRef.current = null;
    sessionTitleRef.current = "";
    setActiveSessionId(null);
    setSessionTitle("");
    setError("");
    setPrepareError("");
  }, [cancelActiveChat, selectedSkillId]);

  useEffect(() => {
    if (!selectedSkillId) {
      setCard(null);
      return;
    }
    let active = true;
    void window.api.promptSession.skillCard(selectedSkillId)
      .then((reply) => {
        if (!active) return;
        if (reply.ok === true) setCard(reply.data);
        else setError(reply.error.message);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      active = false;
    };
  }, [selectedSkillId]);

  // The GPU pool is a fast cache, not the logical window: host KV carries the
// overflow, so the routed skill and history may use the whole window.
  const effectiveBudgetTokens = contextTokens;
  const skillTokens = prepared?.promptTokens ?? prepared?.file.tokens ?? 0;
  const draftAttachmentTokens = useMemo(
    () => estimatePromptTokens(composeSessionAttachmentNote(draftAttachments)),
    [draftAttachments],
  );
  const messageTokens = useMemo(
    () =>
      (prepared ? messages.slice(1) : messages).reduce(
        (sum, message) => sum + estimatePromptTokens(message.text),
        0,
      ) + draftAttachmentTokens,
    [draftAttachmentTokens, messages, prepared],
  );
  const estimatedPromptTokens = skillTokens + messageTokens + materialTokens;
  const hostKvActive =
    llmModelId === LOCAL_LLAMA_MODEL_ID &&
    Boolean(kvPoolTokens) &&
    estimatedPromptTokens > (kvPoolTokens ?? 0);
  const budget = {
    contextTokens: effectiveBudgetTokens,
    kvPoolTokens,
    fastPoolTokens: kvPoolTokens,
    hostKvActive,
    skillTokens,
    messageTokens,
    materialTokens,
    outputReserve: OUTPUT_RESERVE_TOKENS,
    total: estimatedPromptTokens + OUTPUT_RESERVE_TOKENS,
  };
  const overBudget = Boolean(prepared) && budget.total > effectiveBudgetTokens;

  const setContextTokens = useCallback((next: number) => {
    if (!contextTiers.includes(next)) {
      setError(t("session.context.unsupported"));
      return false;
    }
    if (next < budget.total) {
      setError(
        t("session.context.tooSmall", {
          used: budget.total,
          tier: contextTierLabel(next),
        }),
      );
      return false;
    }
    setContextTokensState(next);
    setContextNotice("");
    setError("");
    return true;
  }, [budget.total, contextTiers, t]);

  useEffect(() => {
    if (running || messages.length === 0 || !selectedSkillId || !llmModelId) return;
    const save = window.api.promptSession.saveHistory;
    if (!save) return;
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      const route = prepared
        ? {
            filePath: prepared.file.path,
            plan: prepared.plan,
            routeSource: prepared.routeSource,
            warnings: prepared.warnings,
            promptTokens: prepared.promptTokens,
            tokenMethod: prepared.tokenMethod,
          }
        : undefined;
      const request: PromptSessionSaveRequest = {
        ...(activeSessionIdRef.current ? { id: activeSessionIdRef.current } : {}),
        title: sessionTitleRef.current.trim() || titleFromMessages(messages, t("session.untitled")),
        skillPackId: selectedSkillId,
        llmModelId,
        messages: messages.map((message) => ({
          id: message.id,
          role: message.role,
          content: message.text,
          ...(truncatedMessageIds[message.id] ? { truncated: true } : {}),
          ...(message.attachments?.length ? { attachments: message.attachments } : {}),
        })),
        materials: materialsSnapshot,
        ...(route ? { route } : {}),
        contextTokens,
      };
      // Capture both facts before the await: a creation is a request that had no
      // id, and the reply is only current while the generation is unchanged.
      const requestGeneration = sessionGenerationRef.current;
      const createdThisRequest = activeSessionIdRef.current === null;
      void save(request)
        .then((reply) => {
          if (reply.ok !== true) {
            setSaveError(
              t("session.saveFailed", { message: reply.error.message }),
            );
            return;
          }
          setSaveError("");
          const saved = reply.data;
          const stillCurrent = sessionGenerationRef.current === requestGeneration;
          // A save that resolves after the conversation was left keeps its history
          // entry but must not rebind the view to the abandoned session.
          if (stillCurrent) {
            activeSessionIdRef.current = saved.id;
            sessionTitleRef.current = saved.title;
            setActiveSessionId(saved.id);
            setSessionTitle(saved.title);
          }
          setHistory((current) => [
            {
              id: saved.id,
              title: saved.title,
              skillPackId: saved.skillPackId,
              llmModelId: saved.llmModelId,
              messageCount: saved.messages.length,
              createdAt: saved.createdAt,
              updatedAt: saved.updatedAt,
            },
            ...current.filter((entry) => entry.id !== saved.id),
          ]);
          setHistoryError("");
          // An unsaved conversation just became a session: the draft flow now
          // belongs to it. A stale reply from a left conversation must not fire.
          if (createdThisRequest && stillCurrent) onSessionCreatedRef.current?.(saved.id);
        })
        .catch((cause: unknown) => {
          setSaveError(
            t("session.saveFailed", {
              message: cause instanceof Error ? cause.message : String(cause),
            }),
          );
        });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [
    running,
    messages,
    selectedSkillId,
    llmModelId,
    prepared,
    materialsSnapshot,
    truncatedMessageIds,
    contextTokens,
    t,
  ]);

  /** Stage cards prepare the selected skill without requiring a chat turn first. */
  const prepareForStage = useCallback(async (
    userMessage: string,
  ): Promise<PromptSessionSkillPrepareResult | null> => {
    if (prepared) return prepared;
    if (!selectedSkillId || !llmModelId) {
      const message = "Choose a skill and a text model before running this stage.";
      setError(message);
      setPrepareError(message);
      return null;
    }
    setRouting(true);
    setError("");
    setPrepareError("");
    try {
      const reply = await window.api.promptSession.prepareSkill({
        packId: selectedSkillId,
        userMessage,
        llmModelId,
        contextTokens: effectiveBudgetTokens,
      });
      if (reply.ok !== true) {
        setError(reply.error.message);
        setPrepareError(reply.error.message);
        return null;
      }
      setPrepared(reply.data);
      setCard(reply.data.card);
      return reply.data;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(message);
      setPrepareError(message);
      return null;
    } finally {
      setRouting(false);
    }
  }, [effectiveBudgetTokens, llmModelId, prepared, selectedSkillId]);

  const sendMessage = useCallback(async (
    text: string,
    attachments: PromptSessionAttachment[] = [],
  ) => {
    const userText = text.trim();
    if (!userText || running || !llmModelId || !selectedSkillId) return;
    const runGeneration = sessionGenerationRef.current;
    setError("");
    let nextPrepared = prepared;
    if (!nextPrepared) {
      setRouting(true);
      try {
        const reply = await window.api.promptSession.prepareSkill({
          packId: selectedSkillId,
          userMessage: userText,
          llmModelId,
          contextTokens: effectiveBudgetTokens,
        });
        if (reply.ok !== true) {
          setError(reply.error.message);
          return;
        }
        if (sessionGenerationRef.current !== runGeneration) return;
        nextPrepared = reply.data;
        setPrepared(nextPrepared);
        setCard(nextPrepared.card);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        return;
      } finally {
        setRouting(false);
      }
    }
    const turnAttachments = attachments.length
      ? attachments.map((attachment) => ({ ...attachment }))
      : [];
    const nextMessages: SessionMessage[] = [
      ...messages,
      {
        id: crypto.randomUUID(),
        role: "user",
        text: userText,
        ...(turnAttachments.length ? { attachments: turnAttachments } : {}),
      },
    ];
    const chatMessages = nextMessages.map((message) => ({
      role: message.role,
      content: message.text,
    }));
    const attachmentNote = composeSessionAttachmentNote(turnAttachments);
    const priorAttachments = [
      ...new Map(
        messages
          .flatMap((message) => message.attachments ?? [])
          .map((attachment) => [attachment.id, attachment]),
      ).values(),
    ].filter(
      (attachment) =>
        attachment.description &&
        !turnAttachments.some((current) => current.id === attachment.id),
    );
    const historyNote = composeHistoricalAttachmentNote(priorAttachments);
    const system = [
      composeSessionSystem(nextPrepared.content, materialsText),
      historyNote,
      attachmentNote,
    ].filter(Boolean).join("\n\n");
    let promptTokens =
      nextPrepared.promptTokens +
      nextMessages.slice(1).reduce(
        (sum, message) => sum + estimatePromptTokens(message.text),
        0,
      ) +
      materialTokens +
      estimatePromptTokens(attachmentNote) +
      estimatePromptTokens(historyNote);
    try {
      const counted = await window.api.promptSession.countTokens({
        llmModelId,
        system,
        messages: chatMessages,
      });
      if (counted.ok === true) promptTokens = counted.data.tokens;
    } catch {
      // Keep the conservative estimate when the provider has no tokenizer route.
    }
    if (sessionGenerationRef.current !== runGeneration) return;
    if (promptTokens + OUTPUT_RESERVE_TOKENS > effectiveBudgetTokens) {
      setError(
        `Prompt needs ${promptTokens} tokens plus a ${OUTPUT_RESERVE_TOKENS}-token reply reserve, but the context window is ${effectiveBudgetTokens}. Use a smaller skill, free VRAM, or switch to a cloud model.`,
      );
      return;
    }
    if (turnAttachments.length > 0) {
      const sentIds = new Set(turnAttachments.map((attachment) => attachment.id));
      setDraftAttachments((current) =>
        current.filter((attachment) => !sentIds.has(attachment.id)),
      );
    }
    const assistantId = crypto.randomUUID();
    const runId = crypto.randomUUID();
    const startedAt = Date.now();
    let firstDeltaSeen = false;
    setStreamStats(null);
    setFirstTokenMs(null);
    setMessages([
      ...nextMessages,
      {
        id: assistantId,
        role: "assistant",
        text: "",
        ...(turnAttachments.length ? { attachments: turnAttachments } : {}),
      },
    ]);
    setRunning(true);
    activeChatRunRef.current = runId;
    try {
      const reply = await window.api.promptSession.chat(
        {
          llmModelId,
          system,
          messages: chatMessages,
          maxTokens: OUTPUT_RESERVE_TOKENS,
          runId,
        },
        {
          onEvent: (event) => {
            if (sessionGenerationRef.current !== runGeneration) return;
            if (event.type === "delta") {
              if (!firstDeltaSeen) {
                firstDeltaSeen = true;
                setFirstTokenMs(Date.now() - startedAt);
              }
              setMessages((current) =>
                current.map((message) =>
                  message.id === assistantId
                    ? { ...message, text: `${message.text}${event.delta}` }
                    : message,
                ),
              );
            } else {
              setStreamStats(event.stats);
              if (event.stats.firstTokenMs !== undefined) {
                setFirstTokenMs(event.stats.firstTokenMs);
              }
              if (event.stats.truncated) {
                setTruncatedMessageIds((current) => ({ ...current, [assistantId]: true }));
              }
            }
          },
        },
      );
      if (sessionGenerationRef.current !== runGeneration) return;
      if (reply.ok === true) {
        if (reply.data.stats) setStreamStats(reply.data.stats);
        if (reply.data.truncated) {
          setTruncatedMessageIds((current) => ({ ...current, [assistantId]: true }));
        }
        setMessages((current) =>
          current.map((message) =>
            message.id === assistantId && !message.text
              ? { ...message, text: reply.data.content }
              : message,
          ),
        );
      } else {
        setMessages((current) => current.filter((message) => message.id !== assistantId));
        setError(reply.error.message);
      }
    } catch (cause) {
      if (sessionGenerationRef.current === runGeneration) {
        setMessages((current) => current.filter((message) => message.id !== assistantId));
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (activeChatRunRef.current === runId) activeChatRunRef.current = null;
      if (sessionGenerationRef.current === runGeneration) setRunning(false);
    }
  }, [
    effectiveBudgetTokens,
    llmModelId,
    materialTokens,
    materialsText,
    messages,
    prepared,
    running,
    selectedSkillId,
  ]);

  const canSend = useCallback(
    (text: string) =>
      Boolean(text.trim()) && !running && !routing && Boolean(llmModelId) && Boolean(selectedSkillId),
    [llmModelId, routing, running, selectedSkillId],
  );

  const saveMessageAsPrompt = useCallback(async (message: SessionMessage) => {
    if (!message.text.trim() || savedPromptIds[message.id] || savingMessageId) return;
    setSavingMessageId(message.id);
    setError("");
    try {
      const firstLine = message.text
        .split(/\r?\n/)
        .map((line) => line.replace(/^#+\s*/, "").trim())
        .find(Boolean) ?? "";
      const selectedModel = chatModels.find((model) => model.id === llmModelId);
      const created = await createPrompt({
        title: firstLine.slice(0, 32) || t("session.savedPromptDefaultTitle"),
        description: t("session.savedPromptDescription", {
          skill: card?.name ?? "",
          model: selectedModel?.name || selectedModel?.model || "",
        }),
        userPrompt: message.text,
        tags: ["session", ...(card?.name ? [card.name] : [])],
        folderId: null,
        source: "prompt-session",
        ...(message.attachments?.length
          ? { images: message.attachments.map((attachment) => attachment.fileName) }
          : {}),
      });
      setSavedPromptIds((current) => ({ ...current, [message.id]: created.id }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSavingMessageId(null);
    }
  }, [card?.name, chatModels, createPrompt, llmModelId, savedPromptIds, savingMessageId, t]);

  return {
    skills,
    installingSkill,
    installSkill,
    selectedSkillId,
    selectSkill,
    card,
    prepared,
    plan: prepared?.plan ?? "",
    skillFile: prepared?.file ?? null,
    skillWarnings: prepared?.warnings ?? [],
    routeSource: prepared?.routeSource ?? null,
    messages,
    draftAttachments,
    addAttachmentFiles,
    removeDraftAttachment,
    setDraftAttachmentRole,
    describeAttachment,
    describeImageFile,
    describingAttachmentId,
    llmModelId,
    setLlmModelId,
    chatModels,
    running,
    routing,
    error,
    prepareError,
    budget,
    overBudget,
    contextTokens,
    contextTiers,
    setContextTokens,
    contextNotice,
    streamStats,
    firstTokenMs,
    canSend,
    sendMessage,
    prepareForStage,
    savingMessageId,
    savedPromptIds,
    truncatedMessageIds,
    history,
    historyLoading,
    historyError,
    saveError,
    historyNotice,
    activeSessionId,
    sessionTitle,
    loadSession,
    startNewSession,
    deleteSession,
    renameSession,
    exportSession,
    saveMessageAsPrompt,
    localModelId: LOCAL_LLAMA_MODEL_ID,
  };
}