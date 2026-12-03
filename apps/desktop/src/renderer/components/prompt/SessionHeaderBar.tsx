import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import {
  ClapperboardIcon,
  FolderPlusIcon,
  HistoryIcon,
  LoaderCircleIcon,
  PlayIcon,
  Settings2Icon,
  SquareIcon,
} from "lucide-react";
import type { PromptSessionSkill } from "@prompthub/shared/types";
import { contextTierLabel } from "@prompthub/shared/utils/context-tiers";
import { Button } from "../ui/Button";
import { Select } from "../ui/Select";
import { SessionModeTabs } from "./SessionModeTabs";
import type { SessionMode } from "./session-flow-availability";

/** The local engine fields the header shows; no other engine state belongs here. */
export interface SessionLocalEngineView {
  selected: boolean;
  running: boolean;
  starting: boolean;
  /** Engine phase, so the status label matches the engine state, not just text. */
  phase: string | null;
  error: string;
  poolTokens: number | null;
  poolRequestedTokens: number | null;
}

/** One selectable chat model; the Select only needs these three fields. */
export interface SessionChatModelOption {
  id: string;
  name?: string;
  model: string;
}

export interface SessionHeaderBarProps {
  sessionTitle: string;
  mode: SessionMode;
  hasFlow: boolean;
  skills: PromptSessionSkill[];
  selectedSkillId: string;
  llmModelId: string;
  chatModels: SessionChatModelOption[];
  contextTokens: number;
  contextTiers: number[];
  running: boolean;
  installingSkill: boolean;
  localEngine: SessionLocalEngineView;
  onlyLocalModel: boolean;
  /** Reasons the chat composer is disabled, shown under the header. */
  blockers: string[];
  onModeChange: (mode: SessionMode) => void;
  onSkillChange: (id: string) => void;
  onModelChange: (id: string) => void;
  onContextChange: (tokens: number) => void;
  onOpenHistory: () => void;
  onInstallSkill: () => void;
  onOpenModelSettings: () => void;
  onStartLocalEngine: () => void;
}

/**
 * The Session header: title, mode tabs, Skill/model selectors and the local
 * engine status. It only reports user choices; the workbench owns the state.
 */
export function SessionHeaderBar({
  sessionTitle,
  mode,
  hasFlow,
  skills,
  selectedSkillId,
  llmModelId,
  chatModels,
  contextTokens,
  contextTiers,
  running,
  installingSkill,
  localEngine,
  onlyLocalModel,
  blockers,
  onModeChange,
  onSkillChange,
  onModelChange,
  onContextChange,
  onOpenHistory,
  onInstallSkill,
  onOpenModelSettings,
  onStartLocalEngine,
}: SessionHeaderBarProps): ReactElement {
  const { t } = useTranslation();
  const localStatusLabel = localEngine.running
    ? t("session.localEngine.running")
    : localEngine.starting
      ? t("session.localEngine.starting")
      : localEngine.phase === "error"
        ? t("session.localEngine.error")
        : t("session.localEngine.stopped");

  return (
    <>
      <header
        className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3"
        data-testid="session-header"
      >
        <div className="flex min-w-0 items-center gap-2">
          <ClapperboardIcon
            className="h-5 w-5 shrink-0 text-primary"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold">
              {t("session.title")}
            </h1>
            <p className="truncate text-[11px] text-muted-foreground">
              {sessionTitle || t("session.skillFlowHint")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SessionModeTabs
            mode={mode}
            hasFlow={hasFlow}
            onModeChange={onModeChange}
          />
          <Select
            value={selectedSkillId}
            onChange={onSkillChange}
            options={skills.map((skill) => ({
              value: skill.id,
              label: skill.name,
            }))}
            placeholder={t("session.noSkill")}
            ariaLabel={t("session.skill")}
            presentation="compact"
            disabled={running || skills.length === 0 || mode === "flow"}
          />
          <Select
            value={llmModelId}
            onChange={onModelChange}
            options={chatModels.map((model) => ({
              value: model.id,
              label: model.name || model.model,
            }))}
            placeholder={t("session.noModel")}
            ariaLabel={t("session.model")}
            presentation="compact"
            disabled={running}
          />
          {contextTiers.length > 1 && (
            <Select
              value={String(contextTokens)}
              onChange={(value) => onContextChange(Number(value))}
              options={contextTiers.map((tokens) => ({
                value: String(tokens),
                label: contextTierLabel(tokens),
              }))}
              ariaLabel={t("session.context.label")}
              presentation="compact"
              disabled={running}
            />
          )}
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("session.historyTitle")}
            title={t("session.historyTitle")}
            onClick={onOpenHistory}
            data-testid="session-history-open"
          >
            <HistoryIcon className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("session.installSkill")}
            title={t("session.installSkill")}
            onClick={onInstallSkill}
            disabled={installingSkill || running || mode === "flow"}
            data-testid="session-install-skill"
          >
            {installingSkill ? (
              <LoaderCircleIcon
                className="h-3.5 w-3.5 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <FolderPlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("session.modelSettings")}
            title={t("session.modelSettings")}
            onClick={onOpenModelSettings}
            data-testid="session-model-settings"
          >
            <Settings2Icon className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {running && (
            <Button
              size="sm"
              variant="secondary"
              disabled
              data-testid="session-stop"
            >
              <SquareIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t("session.thinking")}
            </Button>
          )}
        </div>
      </header>

      {localEngine.selected && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/20 px-4 py-1.5 text-[11px]">
          <span className="font-medium">{t("session.localEngine.label")}</span>
          <span
            className={
              localEngine.running
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-amber-700 dark:text-amber-400"
            }
            data-testid="session-local-engine-status"
          >
            {localStatusLabel}
          </span>
          {!localEngine.running && (
            <Button
              size="sm"
              variant="secondary"
              onClick={onStartLocalEngine}
              disabled={localEngine.starting}
              data-testid="session-local-engine-start"
            >
              {localEngine.starting ? (
                <LoaderCircleIcon
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <PlayIcon className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {t("session.localEngine.start")}
            </Button>
          )}
          {localEngine.poolTokens && (
            <span
              className="text-muted-foreground"
              data-testid="session-kv-pool"
            >
              {t("session.kvPool", {
                pool: localEngine.poolTokens,
                requested:
                  localEngine.poolRequestedTokens ?? localEngine.poolTokens,
              })}
            </span>
          )}
          {localEngine.error && (
            <span
              className="text-destructive"
              data-testid="session-local-engine-error"
            >
              {localEngine.error}
            </span>
          )}
          {onlyLocalModel && (
            <span className="text-muted-foreground">
              {t("session.onlyLocalModel")}
            </span>
          )}
        </div>
      )}

      {blockers.length > 0 && (
        <p className="border-b border-border bg-amber-500/10 px-4 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">
          {blockers.join(" · ")}
        </p>
      )}
    </>
  );
}
