import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PromptMossLayoutBox } from "@prompthub/shared/types";
import { downscaleImageToDataUrl } from "../../utils/image-downscale";
import { applyCaptionsToBoxes } from "./prompt-layout-assist";
import { requestConfirmation } from "../ui/confirmation";
import type { useMossLayoutEditor } from "./useMossLayoutEditor";

export interface LayoutAssistOptions {
  llmModelId: string;
  isRunning: boolean;
  mossLayout: ReturnType<typeof useMossLayoutEditor>;
  prompt: string;
  setPrompt: (value: string) => void;
  setError: (message: string) => void;
}

/** Caption refinement, reverse layout and the one-step reverse undo. */
export function useOrchestratorLayoutAssist(options: LayoutAssistOptions) {
  const { t } = useTranslation();
  const { llmModelId, isRunning, mossLayout, prompt, setPrompt, setError } = options;
  const [isAssistingLayout, setIsAssistingLayout] = useState(false);
  const [assistRunId, setAssistRunId] = useState<string | null>(null);
  const [layoutAssistNote, setLayoutAssistNote] = useState("");
  const [layoutUndo, setLayoutUndo] = useState<{
    boxes: PromptMossLayoutBox[];
    selectedBoxId: string | null;
  } | null>(null);
  /** Newest layout assist; a stopped or superseded reply must not apply. */
  const assistRequestRef = useRef(0);

  async function refineLayoutCaptions(): Promise<void> {
    if (!llmModelId || mossLayout.boxes.length === 0 || isAssistingLayout || isRunning) return;
    setIsAssistingLayout(true);
    setError("");
    setLayoutAssistNote("");
    const requestedIds = mossLayout.boxes.map((box) => box.id);
    const runId = crypto.randomUUID();
    const request = assistRequestRef.current + 1;
    assistRequestRef.current = request;
    setAssistRunId(runId);
    try {
      const reply = await window.api.promptOrchestrator.refineLayoutCaptions({
        runId,
        draft: {
          version: 1,
          canvas: { width: Number(mossLayout.width), height: Number(mossLayout.height) },
          boxes: mossLayout.boxes,
        },
        ...(prompt.trim() ? { intent: prompt.trim() } : {}),
        llmModelId,
      });
      if (assistRequestRef.current !== request) return;
      if (reply.ok !== true) {
        setError(
          reply.error.code === "CANCELLED"
            ? t("orchestrator.streaming.canceled")
            : reply.error.message,
        );
        return;
      }
      const { captions, status, warnings } = reply.data;
      mossLayout.setBoxes((current) => applyCaptionsToBoxes(current, requestedIds, captions));
      setLayoutAssistNote(
        status === "degraded"
          ? warnings.join(" ")
          : t("orchestrator.layout.captionRefined", { count: captions.length }),
      );
    } catch (cause) {
      if (assistRequestRef.current !== request) return;
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(/cancel/i.test(message) ? t("orchestrator.streaming.canceled") : message);
    } finally {
      if (assistRequestRef.current === request) {
        setIsAssistingLayout(false);
        setAssistRunId(null);
      }
    }
  }

  /** Stops a layout caption/reverse request; the request rejects as CANCELLED. */
  async function cancelAssistLayout(): Promise<void> {
    if (!assistRunId) return;
    try {
      const result = await window.api.promptOrchestrator.cancel(assistRunId);
      if (result.ok === true) {
        assistRequestRef.current += 1;
        setIsAssistingLayout(false);
        setAssistRunId(null);
        setLayoutAssistNote(t("orchestrator.layout.assistStopped"));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function reverseLayoutFromImage(file: File): Promise<void> {
    if (!llmModelId || isAssistingLayout || isRunning) return;
    if (mossLayout.boxes.length > 0) {
      const confirmed = await requestConfirmation({
        title: t("orchestrator.layout.reverseOverwriteTitle"),
        message: t("orchestrator.layout.reverseOverwriteMessage", {
          count: mossLayout.boxes.length,
        }),
        confirmText: t("orchestrator.layout.reverseOverwriteConfirm"),
        variant: "destructive",
      });
      if (!confirmed) return;
    }
    const previous = {
      boxes: mossLayout.boxes,
      selectedBoxId: mossLayout.selectedBoxId,
    };
    setIsAssistingLayout(true);
    setError("");
    setLayoutAssistNote("");
    const runId = crypto.randomUUID();
    const request = assistRequestRef.current + 1;
    assistRequestRef.current = request;
    setAssistRunId(runId);
    try {
      const dataUrl = await downscaleImageToDataUrl(file);
      if (assistRequestRef.current !== request) return;
      const reply = await window.api.promptOrchestrator.reverseLayout({
        runId,
        images: [dataUrl],
        canvas: { width: Number(mossLayout.width), height: Number(mossLayout.height) },
        ...(prompt.trim() ? { intent: prompt.trim() } : {}),
        llmModelId,
      });
      if (assistRequestRef.current !== request) return;
      if (reply.ok !== true) {
        setError(
          reply.error.code === "CANCELLED"
            ? t("orchestrator.streaming.canceled")
            : reply.error.message,
        );
        return;
      }
      const { draft, summary, status, warnings } = reply.data;
      if (draft.boxes.length === 0) {
        setLayoutAssistNote(warnings.join(" ") || t("orchestrator.layout.reverseEmpty"));
        return;
      }
      setLayoutUndo(previous.boxes.length > 0 ? previous : null);
      mossLayout.setBoxes(draft.boxes);
      mossLayout.setSelectedBoxId(draft.boxes[0].id);
      if (summary && !prompt.trim()) setPrompt(summary);
      const needsReview = draft.boxes.filter((box) => box.needsReview).length;
      setLayoutAssistNote(
        [
          t("orchestrator.layout.reverseDone", { count: draft.boxes.length }),
          ...(needsReview > 0
            ? [t("orchestrator.layout.reverseNeedsReview", { count: needsReview })]
            : []),
          ...(status === "degraded" ? warnings : []),
        ].join(" "),
      );
    } catch (cause) {
      if (assistRequestRef.current !== request) return;
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(/cancel/i.test(message) ? t("orchestrator.streaming.canceled") : message);
    } finally {
      if (assistRequestRef.current === request) {
        setIsAssistingLayout(false);
        setAssistRunId(null);
      }
    }
  }

  function undoReverseLayout(): void {
    if (!layoutUndo) return;
    mossLayout.setBoxes(layoutUndo.boxes);
    mossLayout.setSelectedBoxId(layoutUndo.selectedBoxId);
    setLayoutUndo(null);
    setLayoutAssistNote(t("orchestrator.layout.reverseUndone"));
  }

  async function clearLayoutCanvas(): Promise<void> {
    if (mossLayout.boxes.length === 0 || isAssistingLayout || isRunning) return;
    const confirmed = await requestConfirmation({
      title: t("orchestrator.layout.clearCanvasTitle"),
      message: t("orchestrator.layout.clearCanvasMessage", { count: mossLayout.boxes.length }),
      confirmText: t("orchestrator.layout.clearCanvasConfirm"),
      variant: "destructive",
    });
    if (!confirmed) return;
    mossLayout.clearBoxes();
    setLayoutUndo(null);
    setLayoutAssistNote("");
  }

  return {
    isAssistingLayout,
    layoutAssistNote,
    canUndoReverse: layoutUndo !== null,
    refineLayoutCaptions,
    cancelAssistLayout,
    reverseLayoutFromImage,
    undoReverseLayout,
    clearLayoutCanvas,
  };
}