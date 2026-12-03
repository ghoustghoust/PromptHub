import { useCallback, useEffect, useRef, useState } from "react";
import type {
  LocalLlamaEngineConfig,
  LocalLlamaEngineStatus,
  LocalLlamaUnloadResult,
  LocalLlamaVramPreview,
} from "@prompthub/shared/types";
import { useSettingsStore } from "../../stores/settings.store";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useLocalLlamaEngine() {
  const connectModel = useSettingsStore(
    (state) => state.connectLocalLlamaModel,
  );
  const [status, setStatus] = useState<LocalLlamaEngineStatus | null>(null);
  const [config, setConfig] = useState<LocalLlamaEngineConfig | null>(null);
  const [vramPreview, setVramPreview] = useState<LocalLlamaVramPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Wall-clock anchor for the staged progress display; null when idle. */
  const [progressStartedAt, setProgressStartedAt] = useState<number | null>(null);
  const refreshing = useRef(false);
  /** Polling during start/stop only adds IPC churn while the engine is loading. */
  const busyRef = useRef(false);
  /** The start/stop progress poller; cleared when this hook unmounts. */
  const progressStopRef = useRef<(() => void) | null>(null);

  const loadConfig = useCallback(async () => {
    if (!window.api.localLlama) return null;
    try {
      const next = await window.api.localLlama.getConfig();
      setConfig(next);
      return next;
    } catch (cause) {
      setError(messageOf(cause));
      return null;
    }
  }, []);

  const loadVramPreview = useCallback(async () => {
    if (!window.api.localLlama?.getVramPreview) return null;
    try {
      const next = await window.api.localLlama.getVramPreview();
      setVramPreview(next);
      return next;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void loadConfig();
    void loadVramPreview();
  }, [loadConfig, loadVramPreview]);

  const refresh = useCallback(async () => {
    if (refreshing.current || busyRef.current || !window.api.localLlama) return;
    refreshing.current = true;
    try {
      setStatus(await window.api.localLlama.getStatus());
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      refreshing.current = false;
    }
  }, []);

  /**
   * The start IPC resolves only when the engine is ready, so a parallel poller
   * is what turns the wait into visible stages. The main process stays
   * responsive (measured p95 IPC round-trip was 3 ms during a 67 s load).
   */
  const beginProgressPolling = useCallback(() => {
    setProgressStartedAt(Date.now());
    const timer = window.setInterval(() => {
      void window.api.localLlama
        .getStatus()
        .then((next) => setStatus(next))
        .catch(() => undefined);
    }, 400);
    const clear = (): void => {
      window.clearInterval(timer);
      setProgressStartedAt(null);
    };
    progressStopRef.current = clear;
    return () => {
      clear();
      void refresh();
      if (progressStopRef.current === clear) progressStopRef.current = null;
    };
  }, [refresh]);

  useEffect(
    () => () => {
      progressStopRef.current?.();
      progressStopRef.current = null;
    },
    [],
  );

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const connect = useCallback(
    async (snapshot: LocalLlamaEngineStatus | null = status) => {
      try {
        if (!snapshot || snapshot.phase !== "running") {
          throw new Error("The local engine is not ready");
        }
        const model =
          snapshot.models.find((item) => item === "prompthub-local") ??
          snapshot.models[0];
        if (!model) throw new Error("The local engine reported no chat model");
        await connectModel({
          apiUrl: snapshot.endpoint,
          model,
          name: "Local NInfer",
          vision: snapshot.vision,
          verifiedAt: new Date().toISOString(),
        });
        setStatus(snapshot);
        setError("");
        return model;
      } catch (cause) {
        setError(messageOf(cause));
        return null;
      }
    },
    [connectModel, status],
  );

  const run = useCallback(
    async (operation: "start" | "stop" | "restart") => {
      if (busy) return null;
      setBusy(true);
      busyRef.current = true;
      setError("");
      const stopProgress = beginProgressPolling();
      try {
        const next = await window.api.localLlama[operation]();
        setStatus(next);
        if (operation !== "stop" && !(await connect(next))) return null;
        return next;
      } catch (cause) {
        const message = messageOf(cause);
        busyRef.current = false;
        await refresh();
        setError(message);
        return null;
      } finally {
        busyRef.current = false;
        setBusy(false);
        stopProgress();
        void loadVramPreview();
      }
    },
    [beginProgressPolling, busy, connect, loadVramPreview, refresh],
  );

  const start = useCallback(() => run("start"), [run]);
  const stop = useCallback(() => run("stop"), [run]);
  const restart = useCallback(() => run("restart"), [run]);

  /** Explicitly unload so infer-serve gives VRAM and RAM back to the desktop. */
  const unload = useCallback(async (): Promise<LocalLlamaUnloadResult | null> => {
    if (busy) return null;
    setBusy(true);
    busyRef.current = true;
    setError("");
    try {
      const result = await window.api.localLlama.unload();
      setStatus(result.status);
      return result;
    } catch (cause) {
      const message = messageOf(cause);
      busyRef.current = false;
      await refresh();
      setError(message);
      return null;
    } finally {
      busyRef.current = false;
      setBusy(false);
      void loadVramPreview();
    }
  }, [busy, loadVramPreview, refresh]);

  return {
    status,
    config,
    vramPreview,
    busy,
    error,
    progressStartedAt,
    setError,
    refresh,
    loadConfig,
    connect,
    start,
    stop,
    restart,
    unload,
  };
}
