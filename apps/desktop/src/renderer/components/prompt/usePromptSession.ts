import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  PromptSessionSkill,
  PromptSessionSkillCard,
  PromptSessionSkillPrepareResult,
  PromptSessionStreamStats,
} from "@prompthub/shared/types";
import { estimatePromptTokens } from "@prompthub/shared/utils/prompt-token-estimate";
import { useSettingsStore } from "../../stores/settings.store";
import { usePromptStore } from "../../stores/prompt.store";
import { LOCAL_LLAMA_MODEL_ID } from "../../stores/settings/settings-ai-actions";
import type { SessionMessage } from "./session-conversation";
import { composeSessionSystem } from "./session-materials";

const OUTPUT_RESERVE_TOKENS = 4096;

/** Skill-driven session: one skill, free conversation, explicit save later. */
export function usePromptSession(
  contextTokens = 32768,
  kvPoolTokens: number | null = null,
  materialsText = "",
  materialTokens = 0,
) {
  const { t } = useTranslation();
  const createPrompt = usePromptStore((state) => state.createPrompt);
  const aiModels = useSettingsStore((state) => state.aiModels);
  const routeDefaults = useSettingsStore((state) => state.modelRouteDefaults);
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
  const [selectedSkillId, setSelectedSkillId] = useState("");
  const [card, setCard] = useState<PromptSessionSkillCard | null>(null);
  const [prepared, setPrepared] = useState<PromptSessionSkillPrepareResult | null>(null);
  const [messages, setMessages] = useState<SessionMessage[]>([]);
  const [llmModelId, setLlmModelId] = useState("");
  const [streamStats, setStreamStats] = useState<PromptSessionStreamStats | null>(null);
  const [firstTokenMs, setFirstTokenMs] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [routing, setRouting] = useState(false);
  const [error, setError] = useState("");
  const [savingMessageId, setSavingMessageId] = useState<string | null>(null);
  const [savedPromptIds, setSavedPromptIds] = useState<Record<string, string>>({});
  const [truncatedMessageIds, setTruncatedMessageIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    void window.api.promptSession.listSkills()
      .then((reply) => {
        if (!active) return;
        if (reply.ok !== true) {
          setError(reply.error.message);
          return;
        }
        setSkills(reply.data);
        if (reply.data[0]) setSelectedSkillId(reply.data[0].id);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (chatModels.some((model) => model.id === llmModelId)) return;
    const routedId = routeDefaults.mainText ?? routeDefaults.fastText;
    const next =
      chatModels.find((model) => model.id === routedId) ??
      chatModels.find((model) => model.isDefault) ??
      chatModels[0];
    setLlmModelId(next?.id ?? "");
  }, [chatModels, routeDefaults, llmModelId]);

  const selectSkill = useCallback((id: string) => {
    if (id === selectedSkillId) return;
    setSelectedSkillId(id);
    setCard(null);
    setPrepared(null);
    setMessages([]);
    setStreamStats(null);
    setFirstTokenMs(null);
    setTruncatedMessageIds({});
    setError("");
  }, [selectedSkillId]);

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
  const messageTokens = useMemo(
    () =>
      (prepared ? messages.slice(1) : messages).reduce(
        (sum, message) => sum + estimatePromptTokens(message.text),
        0,
      ),
    [messages, prepared],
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

  const sendMessage = useCallback(async (text: string) => {
    const userText = text.trim();
    if (!userText || running || !llmModelId || !selectedSkillId) return;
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
    const nextMessages: SessionMessage[] = [
      ...messages,
      { id: crypto.randomUUID(), role: "user", text: userText },
    ];
    const chatMessages = nextMessages.map((message) => ({
      role: message.role,
      content: message.text,
    }));
    const system = composeSessionSystem(nextPrepared.content, materialsText);
    let promptTokens =
      nextPrepared.promptTokens +
      nextMessages.slice(1).reduce(
        (sum, message) => sum + estimatePromptTokens(message.text),
        0,
      ) +
      materialTokens;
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
    if (promptTokens + OUTPUT_RESERVE_TOKENS > effectiveBudgetTokens) {
      setError(
        `Prompt needs ${promptTokens} tokens plus a ${OUTPUT_RESERVE_TOKENS}-token reply reserve, but the context window is ${effectiveBudgetTokens}. Use a smaller skill, free VRAM, or switch to a cloud model.`,
      );
      return;
    }
    const assistantId = crypto.randomUUID();
    const runId = crypto.randomUUID();
    const startedAt = Date.now();
    let firstDeltaSeen = false;
    setStreamStats(null);
    setFirstTokenMs(null);
    setMessages([...nextMessages, { id: assistantId, role: "assistant", text: "" }]);
    setRunning(true);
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
      setMessages((current) => current.filter((message) => message.id !== assistantId));
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRunning(false);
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
    selectedSkillId,
    selectSkill,
    card,
    prepared,
    plan: prepared?.plan ?? "",
    skillFile: prepared?.file ?? null,
    skillWarnings: prepared?.warnings ?? [],
    routeSource: prepared?.routeSource ?? null,
    messages,
    llmModelId,
    setLlmModelId,
    chatModels,
    running,
    routing,
    error,
    budget,
    overBudget,
    streamStats,
    firstTokenMs,
    canSend,
    sendMessage,
    savingMessageId,
    savedPromptIds,
    truncatedMessageIds,
    saveMessageAsPrompt,
    localModelId: LOCAL_LLAMA_MODEL_ID,
  };
}