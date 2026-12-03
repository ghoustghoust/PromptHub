import { useEffect, useState } from "react";
import { LoaderCircleIcon, PlayIcon, PowerOffIcon, Settings2Icon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../ui/Button";
import { LocalEngineProgress } from "../settings/LocalEngineProgress";
import type { useLocalLlamaEngine } from "../settings/useLocalLlamaEngine";
import { useUIStore } from "../../stores/ui.store";

export function LocalEngineQuickControl({
  engine,
  onConnected,
  onUnloaded,
}: {
  engine: ReturnType<typeof useLocalLlamaEngine>;
  onConnected: () => void;
  onUnloaded: () => void;
}) {
  const { t } = useTranslation();
  const requestSettingsSection = useUIStore(
    (state) => state.requestSettingsSection,
  );
  const running = engine.status?.phase === "running";
  const canUnload = running || engine.status?.phase === "error";
  const external = running && !engine.status?.managed;
  const [confirmExternal, setConfirmExternal] = useState(false);
  const [unloadNote, setUnloadNote] = useState("");

  useEffect(() => {
    if (!confirmExternal) return;
    const timer = window.setTimeout(() => setConfirmExternal(false), 5000);
    return () => window.clearTimeout(timer);
  }, [confirmExternal]);

  const start = async () => {
    setUnloadNote("");
    setConfirmExternal(false);
    if (await engine.start()) onConnected();
  };

  const unload = async () => {
    if (external && !confirmExternal) {
      setConfirmExternal(true);
      return;
    }
    setConfirmExternal(false);
    const result = await engine.unload();
    if (!result) return;
    setUnloadNote(
      result.freedGpuMb === null
        ? t("localModel.unloaded")
        : t("localModel.unloadedWithMemory", {
            size: `${(result.freedGpuMb / 1024).toFixed(1)} GB`,
          }),
    );
    onUnloaded();
  };

  const openComfy = async () => {
    const url = engine.config?.comfyUrl?.trim();
    if (!url) {
      setUnloadNote(t("localModel.comfyUrlMissing"));
      return;
    }
    if (running) {
      if (external && !confirmExternal) {
        setConfirmExternal(true);
        return;
      }
      setConfirmExternal(false);
      const result = await engine.unload();
      if (!result) return;
      setUnloadNote(
        result.freedGpuMb === null
          ? t("localModel.unloaded")
          : t("localModel.unloadedWithMemory", {
              size: `${(result.freedGpuMb / 1024).toFixed(1)} GB`,
            }),
      );
      onUnloaded();
    }
    const opened = await window.electron?.openExternal?.(url);
    if (opened !== true) {
      setUnloadNote(t("localModel.comfyOpenFailed"));
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3" data-testid="orchestrator-local-engine">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
          <span className={`h-2 w-2 shrink-0 rounded-full ${running ? "bg-emerald-500" : "bg-muted-foreground"}`} />
          <span className="truncate">
            {t("localModel.menu")} · {engine.status ? t(`localModel.phase.${engine.status.phase}`) : t("localModel.checking")}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1">
          {!running && (
            <Button size="sm" variant="secondary" onClick={() => void start()} disabled={engine.busy} data-testid="orchestrator-engine-start">
              <PlayIcon className="h-3.5 w-3.5" />{t("localModel.start")}
            </Button>
          )}
          <Button
            size="sm"
            variant={confirmExternal ? "danger" : "secondary"}
            onClick={() => void unload()}
            disabled={!canUnload || engine.busy}
            data-testid="orchestrator-engine-unload"
          >
            {engine.busy ? (
              <LoaderCircleIcon className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PowerOffIcon className="h-3.5 w-3.5" />
            )}
            {confirmExternal ? t("localModel.unloadConfirm") : t("orchestrator.localEngine.releaseMemory")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void openComfy()}
            disabled={engine.busy}
            data-testid="orchestrator-engine-open-comfy"
          >
            {t("orchestrator.localEngine.openComfy")}
          </Button>
          <Button size="sm" variant="ghost" aria-label={t("localModel.menu")} onClick={() => requestSettingsSection("localModel")}>
            <Settings2Icon className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      {(engine.busy || engine.status?.phase === "starting") && (
        <LocalEngineProgress
          phase={engine.status?.phase ?? "starting"}
          stage={engine.status?.stage ?? "spawn"}
          startedAt={engine.progressStartedAt}
          eventLoopDelayMs={engine.status?.eventLoopDelayMs}
        />
      )}
      {unloadNote && (
        <p className="text-[11px] text-emerald-600 dark:text-emerald-400" data-testid="orchestrator-engine-unloaded">
          {unloadNote}
        </p>
      )}
      {external && <p className="text-[11px] text-muted-foreground">{t("localModel.unloadExternalHint")}</p>}
      {external && (
        <p className="text-[11px] text-muted-foreground">{t("localModel.externalQuitHint")}</p>
      )}
      {canUnload && (
        <p className="text-[11px] text-muted-foreground">{t("orchestrator.localEngine.releaseHint")}</p>
      )}
      {engine.error && <p className="text-xs text-destructive">{engine.error}</p>}
      {running && engine.status?.onGpu === false && (
        <p className="text-[11px] text-destructive" data-testid="orchestrator-engine-cpu-fallback">
          {t("orchestrator.localEngine.cpuFallback")}
        </p>
      )}
    </div>
  );
}