import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  PromptReferenceItem,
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

  useEffect(() => {
    let active = true;
    void Promise.all([
      window.api.promptReference.list(),
      window.api.promptOrchestrator.listSeries(),
    ])
      .then(([referenceReply, seriesReply]) => {
        if (!active) return;
        if (referenceReply.ok === true) setReferenceItems(referenceReply.data);
        else setError(referenceReply.error.message);
        if (seriesReply.ok === true) setSeriesOptions(seriesReply.data);
        else setError(seriesReply.error.message);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      active = false;
    };
  }, []);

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

  return {
    referenceItems,
    referenceIds,
    selectedReferences,
    referenceTokens,
    toggleReference,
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