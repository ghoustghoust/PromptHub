import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  PromptReferenceItem,
  PromptSessionMaterialsSnapshot,
  PromptVocabularySearchItem,
} from "@prompthub/shared/types";
import { estimatePromptTokens } from "@prompthub/shared/utils/prompt-token-estimate";
import {
  MAX_SESSION_REFERENCES,
  buildSessionMaterialsText,
  buildSessionReferenceText,
  nextReferenceIds,
  type SessionTermState,
} from "./session-materials";

type SessionMaterialTerm = PromptVocabularySearchItem & { state?: SessionTermState };

/**
 * Session materials are optional direction: terms the user controls directly
 * and up to three atomic reference cards. They are injected after the skill and
 * never replace the skill's method.
 */
export function useSessionMaterials() {
  const { t } = useTranslation();
  const [referenceItems, setReferenceItems] = useState<PromptReferenceItem[]>([]);
  const [referenceIds, setReferenceIds] = useState<string[]>([]);
  // Toggles can land in one React batch; the ref keeps the cap check on the
  // latest selection instead of a render-time closure.
  const referenceIdsRef = useRef<string[]>([]);
  const [seriesOptions, setSeriesOptions] = useState<string[]>([]);
  const [series, setSeries] = useState("");
  const [terms, setTerms] = useState<SessionMaterialTerm[]>([]);
  const [error, setError] = useState("");
  const [importingReferences, setImportingReferences] = useState(false);
  const [referenceImportNote, setReferenceImportNote] = useState("");

  const loadReferences = useCallback(async (): Promise<PromptReferenceItem[]> => {
    const reply = await window.api.promptReference.list();
    if (reply.ok !== true) throw new Error(reply.error.message);
    setReferenceItems(reply.data);
    return reply.data;
  }, []);

  const refreshReferences = useCallback(async (): Promise<void> => {
    try {
      await loadReferences();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [loadReferences]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      loadReferences(),
      window.api.promptOrchestrator.listSeries(),
    ])
      .then(([, seriesReply]) => {
        if (!active) return;
        if (seriesReply.ok === true) setSeriesOptions(seriesReply.data);
        else setError(seriesReply.error.message);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      active = false;
    };
  }, [loadReferences]);

  useEffect(() => {
    referenceIdsRef.current = referenceIds;
  }, [referenceIds]);

  const toggleReference = useCallback(
    (id: string) => {
      const next = nextReferenceIds(referenceIdsRef.current, id);
      if (!next) {
        setError(t("session.materials.referenceLimit", { max: MAX_SESSION_REFERENCES }));
        return;
      }
      referenceIdsRef.current = next;
      setError("");
      setReferenceIds(next);
    },
    [t],
  );

  const addTerm = useCallback((term: PromptVocabularySearchItem) => {
    setError("");
    setTerms((current) => {
      const existing = current.find((item) => item.id === term.id);
      if (existing) {
        return existing.state === "excluded"
          ? current.map((item) =>
              item.id === term.id ? { ...item, state: "recommended" } : item,
            )
          : current;
      }
      return [...current, { ...term, state: "recommended" }];
    });
  }, []);

  const removeTerm = useCallback((id: string) => {
    setTerms((current) => current.filter((term) => term.id !== id));
  }, []);

  const setTermState = useCallback((id: string, state: SessionTermState) => {
    setTerms((current) =>
      current.map((term) => (term.id === id ? { ...term, state } : term)),
    );
  }, []);

  const clearTerms = useCallback(() => setTerms([]), []);

  const restore = useCallback((snapshot: PromptSessionMaterialsSnapshot) => {
    setTerms(snapshot.terms.map((term) => ({
      ...term,
      state: term.state ?? "recommended",
    })));
    const ids = snapshot.referenceIds.slice(0, MAX_SESSION_REFERENCES);
    referenceIdsRef.current = ids;
    setReferenceIds(ids);
    setError("");
  }, []);

  const importReferences = useCallback(async () => {
    const rootPath = await window.electron?.selectFolder?.();
    if (!rootPath) return;
    setImportingReferences(true);
    setError("");
    setReferenceImportNote("");
    try {
      const preview = await window.api.promptReference.preview({ rootPath });
      if (preview.ok !== true) throw new Error(preview.error.message);
      const committed = await window.api.promptReference.commit({ preview: preview.data });
      if (committed.ok !== true) throw new Error(committed.error.message);
      await loadReferences();
      setReferenceImportNote(
        t("session.materials.importedReferences", { count: committed.data.itemIds.length }),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setImportingReferences(false);
    }
  }, [loadReferences, t]);

  const selectedReferences = useMemo(
    () => referenceItems.filter((item) => referenceIds.includes(item.id)),
    [referenceIds, referenceItems],
  );
  const referenceTokens = useMemo(
    () => estimatePromptTokens(buildSessionReferenceText(selectedReferences)),
    [selectedReferences],
  );
  const materialsText = useMemo(
    () => buildSessionMaterialsText(selectedReferences, terms),
    [selectedReferences, terms],
  );
  const materialTokens = useMemo(
    () => estimatePromptTokens(materialsText),
    [materialsText],
  );
  const usableTermCount = terms.filter((term) => term.state !== "excluded").length;
  const snapshot = useMemo<PromptSessionMaterialsSnapshot>(
    () => ({ terms, referenceIds }),
    [terms, referenceIds],
  );

  return {
    referenceItems,
    referenceIds,
    selectedReferences,
    referenceTokens,
    toggleReference,
    refreshReferences,
    snapshot,
    restore,
    importingReferences,
    referenceImportNote,
    importReferences,
    series,
    setSeries,
    seriesOptions,
    terms,
    usableTermCount,
    addTerm,
    removeTerm,
    setTermState,
    clearTerms,
    materialsText,
    materialTokens,
    error,
  };
}