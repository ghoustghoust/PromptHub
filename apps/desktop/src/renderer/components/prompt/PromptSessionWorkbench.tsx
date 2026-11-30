import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ClapperboardIcon,
  LoaderCircleIcon,
  PlayIcon,
  Settings2Icon,
  SquareIcon,
} from "lucide-react";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { Select } from "../ui/Select";
import { Textarea } from "../ui/Textarea";
import { useUIStore } from "../../stores/ui.store";
import { useLocalLlamaEngine } from "../settings/useLocalLlamaEngine";
import { usePromptSession } from "./usePromptSession";

/** One skill, one free conversation; references and saving land in later batches. */
export function PromptSessionWorkbench() {
  const { t } = useTranslation();
  const engine = useLocalLlamaEngine();
  const session = usePromptSession(
    engine.config?.contextSize ?? 32768,
    engine.status?.kvPoolTokens ?? engine.config?.inferPoolTokens ?? null,
  );
  const requestSettingsSection = useUIStore((state) => state.requestSettingsSection);
  const [composer, setComposer] = useState("");
  const [showOriginal, setShowOriginal] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const localSelected = session.llmModelId === session.localModelId;
  const localRunning = engine.status?.phase === "running";
  const localStarting = engine.status?.phase === "starting" || engine.busy;
  const localBlocked = localSelected && !localRunning;
  const canSend = session.canSend(composer) && !session.overBudget && !localBlocked;
  const localStatusLabel = localRunning
    ? t("session.localEngine.running")
    : localStarting
      ? t("session.localEngine.starting")
      : engine.status?.phase === "error"
        ? t("session.localEngine.error")
        : t("session.localEngine.stopped");
  const blockerText = [
    ...(session.llmModelId ? [] : [t("session.blocker.model")]),
    ...(session.selectedSkillId ? [] : [t("session.blocker.skill")]),
    ...(localBlocked ? [t("session.blocker.localEngine")] : []),
    ...(session.overBudget ? [t("session.blocker.budget")] : []),
  ];

  useEffect(() => {
    const timer = window.setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ block: "end" });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [session.messages.length, session.running, session.routing]);

  async function send(): Promise<void> {
    if (!canSend) return;
    const text = composer;
    setComposer("");
    await session.sendMessage(text);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <ClapperboardIcon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold">{t("session.title")}</h1>
            <p className="truncate text-[11px] text-muted-foreground">{t("session.skillFlowHint")}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={session.selectedSkillId}
            onChange={session.selectSkill}
            options={session.skills.map((skill) => ({ value: skill.id, label: skill.name }))}
            placeholder={t("session.noSkill")}
            ariaLabel={t("session.skill")}
            presentation="compact"
            disabled={session.running || session.skills.length === 0}
          />
          <Select
            value={session.llmModelId}
            onChange={session.setLlmModelId}
            options={session.chatModels.map((model) => ({
              value: model.id,
              label: model.name || model.model,
            }))}
            placeholder={t("session.noModel")}
            ariaLabel={t("session.model")}
            presentation="compact"
            disabled={session.running}
          />
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("session.modelSettings")}
            title={t("session.modelSettings")}
            onClick={() => requestSettingsSection("ai")}
            data-testid="session-model-settings"
          >
            <Settings2Icon className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {session.running && (
            <Button size="sm" variant="secondary" disabled data-testid="session-stop">
              <SquareIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t("session.thinking")}
            </Button>
          )}
        </div>
      </header>

      {localSelected && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/20 px-4 py-1.5 text-[11px]">
          <span className="font-medium">{t("session.localEngine.label")}</span>
          <span
            className={localRunning ? "text-emerald-600 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}
            data-testid="session-local-engine-status"
          >
            {localStatusLabel}
          </span>
          {!localRunning && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void engine.start()}
              disabled={localStarting}
              data-testid="session-local-engine-start"
            >
              {localStarting ? (
                <LoaderCircleIcon className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <PlayIcon className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {t("session.localEngine.start")}
            </Button>
          )}
          {engine.status?.kvPoolTokens && (
            <span className="text-muted-foreground" data-testid="session-kv-pool">
              {t("session.kvPool", {
                pool: engine.status.kvPoolTokens,
                requested: engine.status.kvPoolRequestedTokens ?? engine.status.kvPoolTokens,
              })}
            </span>
          )}
          {engine.error && (
            <span className="text-destructive" data-testid="session-local-engine-error">
              {engine.error}
            </span>
          )}
          {session.chatModels.length <= 1 && (
            <span className="text-muted-foreground">{t("session.onlyLocalModel")}</span>
          )}
        </div>
      )}

      {blockerText.length > 0 && (
        <p className="border-b border-border bg-amber-500/10 px-4 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">
          {blockerText.join(" · ")}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="shrink-0 space-y-3 overflow-y-auto border-b border-border p-3 lg:w-[280px] lg:border-b-0 lg:border-r">
          <div className="space-y-1">
            <p className="text-xs font-medium">{t("session.skillCard")}</p>
            {session.card ? (
              <>
                <p className="text-sm font-medium">{session.card.name}</p>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {session.card.description}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {t("session.skillFiles", {
                    count: session.card.files.length,
                    tokens: session.card.totalTokens,
                  })}
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setShowOriginal(true)}
                  data-testid="session-view-original"
                >
                  {t("session.viewOriginal")}
                </Button>
              </>
            ) : (
              <p className="text-[11px] text-muted-foreground">{t("session.noSkill")}</p>
            )}
          </div>
          <div className="rounded-md border border-dashed border-border/60 p-2 text-[11px] text-muted-foreground">
            {t("session.referencesLater")}
          </div>
        </aside>

        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto p-4" data-testid="session-messages">
            {session.plan && (
              <div
                className="mx-auto mb-3 max-w-3xl rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-[11px] text-primary"
                data-testid="session-skill-plan"
              >
                {session.plan}
              </div>
            )}
            {session.messages.length === 0 ? (
              <div className="mx-auto max-w-2xl rounded-lg border border-dashed border-border/60 p-6 text-center">
                <p className="text-sm font-medium">{t("session.emptyChat")}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t("session.emptyChatHint")}
                </p>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-3">
                {session.messages.map((message) => (
                  <div
                    key={message.id}
                    className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
                    data-testid={`session-message-${message.role}`}
                  >
                    <div
                      className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-xs leading-relaxed ${
                        message.role === "user"
                          ? "bg-primary text-primary-foreground"
                          : "border border-border/60 bg-muted/20"
                      }`}
                    >
                      <span data-testid="session-message-text">{message.text}</span>
                    </div>
                  </div>
                ))}
                {(session.running || session.routing) && (
                  <p className="text-[11px] text-muted-foreground" data-testid="session-thinking">
                    {session.routing ? t("session.routing") : t("session.thinking")}
                  </p>
                )}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          <div className="border-t border-border p-3">
            {session.error && (
              <p className="mb-2 text-xs text-destructive" data-testid="session-error">
                {session.error}
              </p>
            )}
            <div className="mx-auto flex w-full max-w-3xl items-end gap-2">
              <div className="min-w-0 flex-1">
                <Textarea
                  value={composer}
                  onChange={(event) => setComposer(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                  placeholder={t("session.composerPlaceholder")}
                  rows={2}
                  disabled={session.running}
                  data-testid="session-composer"
                />
              </div>
              <Button
                size="sm"
                onClick={() => void send()}
                disabled={!canSend}
                title={blockerText.join(" · ") || undefined}
                data-testid="session-send"
              >
                <PlayIcon className="h-3.5 w-3.5" aria-hidden="true" />
                {t("session.send")}
              </Button>
            </div>
          </div>
        </main>

        <aside className="shrink-0 space-y-3 overflow-y-auto border-t border-border p-3 lg:w-[340px] lg:border-l lg:border-t-0">
          <section className="space-y-1" data-testid="session-budget">
            <p className="text-xs font-medium">{t("session.budgetTitle")}</p>
            <p className="text-[11px] text-muted-foreground">
              {t("session.budgetLine", {
                skill: session.budget.skillTokens,
                chat: session.budget.messageTokens,
                context: session.budget.contextTokens,
              })}
            </p>
            {engine.status?.kvPoolDegraded && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400" data-testid="session-kv-degraded">
                {t("session.kvPoolDegraded", {
                  pool: engine.status.kvPoolTokens ?? 0,
                  requested: engine.status.kvPoolRequestedTokens ?? 0,
                })}
              </p>
            )}
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full ${session.overBudget ? "bg-destructive" : "bg-primary"}`}
                style={{ width: `${Math.min(100, Math.round((session.budget.total / session.budget.contextTokens) * 100))}%` }}
              />
            </div>
            {session.overBudget && (
              <p className="text-[11px] text-destructive">{t("session.budgetOver")}</p>
            )}
            {(session.firstTokenMs !== null || session.streamStats) && (
              <p className="text-[11px] text-muted-foreground" data-testid="session-stream-stats">
                {session.firstTokenMs !== null
                  ? t("session.firstToken", { seconds: (session.firstTokenMs / 1000).toFixed(2) })
                  : ""}
                {session.streamStats?.tokensPerSecond
                  ? ` · ${session.streamStats.tokensPerSecond.toFixed(1)} ${t("session.tokensPerSecond")}`
                  : ""}
                {session.running ? ` · ${t("session.generating")}` : ""}
              </p>
            )}
          </section>

          {session.prepared && (
            <section className="space-y-1" data-testid="session-skill-route">
              <p className="text-xs font-medium">{t("session.routeTitle")}</p>
              <p className="text-[11px] text-muted-foreground">
                {t("session.routeFile", {
                  file: session.skillFile?.path ?? "",
                  tokens: session.skillFile?.tokens ?? 0,
                })}
              </p>
              {session.routeSource === "fallback" && (
                <p className="text-[11px] text-amber-700 dark:text-amber-400">
                  {session.skillWarnings.join(" · ")}
                </p>
              )}
            </section>
          )}
        </aside>
      </div>

      <Modal
        isOpen={showOriginal}
        onClose={() => setShowOriginal(false)}
        title={t("session.viewOriginal")}
        size="lg"
      >
        <div className="max-h-[70vh] overflow-y-auto" data-testid="session-original">
          {session.prepared ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">
              {session.prepared.content}
            </pre>
          ) : (
            <ul className="space-y-1 text-[11px]">
              {(session.card?.files ?? []).map((file) => (
                <li key={file.path} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{file.path}</span>
                  <span className="shrink-0 text-muted-foreground">{file.tokens}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>
    </div>
  );
}