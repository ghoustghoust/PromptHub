import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  PromptSessionAttachment,
  PromptSessionAttachmentRole,
} from "@prompthub/shared/types";
import { MAX_SESSION_ATTACHMENTS } from "@prompthub/shared/utils/session-attachments";
import { useSettingsStore } from "../../stores/settings.store";
import { chatCompletion } from "../../services/ai";
import { resolveImagePromptReverseConfig } from "./image-prompt-reverse-utils";

function imageMimeType(fileName: string): string {
  const extension = fileName.split(".").pop()?.toLowerCase();
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "webp") return "image/webp";
  if (extension === "gif") return "image/gif";
  if (extension === "bmp") return "image/bmp";
  return "image/png";
}

/** Draft attachments and the one-shot vision description used by Session. */
export function useSessionAttachments(setError: (message: string) => void) {
  const { t } = useTranslation();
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
  const [draftAttachments, setDraftAttachments] = useState<PromptSessionAttachment[]>([]);
  const [describingAttachmentId, setDescribingAttachmentId] = useState<string | null>(null);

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
  }, [draftAttachments.length, setError, t]);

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
  }, [describeImageFile, describingAttachmentId, draftAttachments, setError, t]);

  return {
    draftAttachments,
    setDraftAttachments,
    addAttachmentFiles,
    removeDraftAttachment,
    setDraftAttachmentRole,
    describeAttachment,
    describeImageFile,
    describingAttachmentId,
  };
}