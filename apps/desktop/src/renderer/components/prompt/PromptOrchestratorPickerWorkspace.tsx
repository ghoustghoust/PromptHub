import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  PromptCorpusEntry,
  PromptVocabularySearchItem,
} from "@prompthub/shared/types";
import { CheckIcon, ClipboardCopyIcon, XIcon } from "lucide-react";
import { Button } from "../ui/Button";
import { PromptCorpusPicker } from "./PromptCorpusPicker";
import { PromptTermPicker } from "./PromptTermPicker";
import type {
  PrefabTerm,
  PrefabTermState,
} from "./usePromptOrchestratorWorkbench";

interface Props {
  prompt: string;
  onPromptChange: (value: string) => void;
  prefabTerms: PrefabTerm[];
  series: string;
  seriesOptions: string[];
  disabled: boolean;
  pickerExpanded: boolean;
  onToggleExpanded: () => void;
  onSeriesChange: (value: string) => void;
  onAdd: (term: PromptVocabularySearchItem) => void;
  onRemove: (id: string) => void;
  onStateChange: (id: string, state: PrefabTermState) => void;
  onClear: () => void;
}

interface TermExamplesState {
  term: PromptVocabularySearchItem;
  loading: boolean;
  error: string | null;
  items: PromptCorpusEntry[];
}

/** Corpus and vocabulary share one workspace: a base draft plus term additions. */
export function PromptOrchestratorPickerWorkspace({
  prompt,
  onPromptChange,
  prefabTerms,
  series,
  seriesOptions,
  disabled,
  pickerExpanded,
  onToggleExpanded,
  onSeriesChange,
  onAdd,
  onRemove,
  onStateChange,
  onClear,
}: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<{ id: string; title: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [examples, setExamples] = useState<TermExamplesState | null>(null);

  const merged = useMemo(() => {
    const base = prompt.trim();
    const additions = prefabTerms
      .filter((term) => term.state !== "excluded")
      .map((term) => term.template?.trim() || term.en);
    return [base, additions.join(", ")].filter(Boolean).join(base && additions.length ? "\n" : "");
  }, [prompt, prefabTerms]);

  function applyDraft(entry: PromptCorpusEntry): void {
    onPromptChange(entry.positive);
    setDraft({ id: entry.id, title: entry.title });
  }

  function insert(text: string): void {
    onPromptChange(prompt.trim() ? `${prompt.trimEnd()}\n${text}` : text);
  }

  function showExamples(term: PromptVocabularySearchItem): void {
    setExamples({ term, loading: true, error: null, items: [] });
    void window.api.builtinTool
      .run<PromptCorpusEntry[]>({
        id: "corpus.examples",
        input: { termId: term.id, limit: 5 },
      })
      .then((reply) => {
        if (reply.ok === false) {
          const message = reply.error.message;
          setExamples((current) =>
            current && current.term.id === term.id
              ? { ...current, loading: false, error: message }
              : current,
          );
          return;
        }
        const items = reply.data;
        setExamples((current) =>
          current && current.term.id === term.id
            ? { ...current, loading: false, items }
            : current,
        );
      })
      .catch((error: unknown) => {
        setExamples((current) =>
          current && current.term.id === term.id
            ? {
                ...current,
                loading: false,
                error: error instanceof Error ? error.message : String(error),
              }
            : current,
        );
      });
  }

  function applyExample(entry: PromptCorpusEntry, mode: "draft" | "append"): void {
    if (mode === "draft") applyDraft(entry);
    else insert(entry.positive);
    setExamples(null);
  }

  async function copyMerged(): Promise<void> {
    await navigator.clipboard.writeText(merged);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col gap-3 lg:flex-row"
      data-testid="orchestrator-corpus-workspace"
    >
      <div className="min-h-0 max-h-[45vh] shrink-0 overflow-hidden border-b border-border/60 pb-2 lg:max-h-none lg:w-[400px] lg:border-b-0 lg:border-r lg:pb-0 lg:pr-3">
        <PromptCorpusPicker onInsert={insert} onUseAsDraft={applyDraft} />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        {draft && (
          <div
            className="flex shrink-0 items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-2 py-1.5 text-[11px]"
            data-testid="orchestrator-draft-bar"
          >
            <span className="min-w-0 flex-1 truncate text-primary">
              {t("session.corpus.draftTitle", { title: draft.title })}
            </span>
            <button
              type="button"
              className="shrink-0 text-muted-foreground hover:text-foreground"
              onClick={() => {
                onPromptChange("");
                setDraft(null);
              }}
              aria-label={t("session.corpus.draftClear")}
            >
              <XIcon className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1">
          {examples ? (
            <section
              className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-card/20"
              data-testid="term-examples-panel"
            >
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-foreground">
                    {examples.term.zh
                      ? `${examples.term.zh} · ${examples.term.en}`
                      : examples.term.en}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {t("orchestrator.picker.examples")}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setExamples(null)}
                  aria-label={t("common.close")}
                  data-testid="term-examples-close"
                >
                  <XIcon className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {examples.loading && (
                  <p className="p-2 text-[11px] text-muted-foreground">
                    {t("orchestrator.picker.examplesLoading")}
                  </p>
                )}
                {examples.error && (
                  <p role="alert" className="p-2 text-[11px] text-destructive">
                    {t("orchestrator.picker.examplesFailed")}
                  </p>
                )}
                {!examples.loading && !examples.error && examples.items.length === 0 && (
                  <p className="p-2 text-[11px] text-muted-foreground">
                    {t("orchestrator.picker.examplesEmpty")}
                  </p>
                )}
                {!examples.loading &&
                  examples.items.map((entry) => (
                    <article
                      key={entry.id}
                      className="mb-2 rounded-lg border border-border/70 bg-card p-2"
                      data-testid={`term-example-${entry.id}`}
                    >
                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                        <span className="shrink-0 rounded border border-border px-1 tabular-nums">
                          {entry.rating || "—"}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                      </div>
                      <p className="mt-1 line-clamp-3 break-all font-mono text-[10px] leading-4 text-foreground/90">
                        {entry.positive}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => applyExample(entry, "draft")}
                          data-testid={`term-example-draft-${entry.id}`}
                        >
                          {t("orchestrator.picker.examplesAsDraft")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => applyExample(entry, "append")}
                          data-testid={`term-example-append-${entry.id}`}
                        >
                          {t("orchestrator.picker.examplesAppend")}
                        </Button>
                      </div>
                    </article>
                  ))}
              </div>
            </section>
          ) : (
            <PromptTermPicker
              series={series}
              seriesOptions={seriesOptions}
              selectedTerms={prefabTerms}
              onSeriesChange={onSeriesChange}
              onAdd={onAdd}
              onRemove={onRemove}
              onStateChange={onStateChange}
              onClear={onClear}
              onShowExamples={showExamples}
              expanded={pickerExpanded}
              onToggleExpanded={onToggleExpanded}
            />
          )}
        </div>
        <section
          className="shrink-0 rounded-lg border border-border/70 bg-muted/20 p-2"
          data-testid="orchestrator-merged-preview"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">
              {t("session.corpus.mergedPreview")}
            </span>
            <button
              type="button"
              onClick={() => void copyMerged()}
              disabled={!merged || disabled}
              className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              {copied ? (
                <CheckIcon className="h-3 w-3" aria-hidden="true" />
              ) : (
                <ClipboardCopyIcon className="h-3 w-3" aria-hidden="true" />
              )}
              {copied ? t("session.corpus.copied") : t("session.corpus.copyMerged")}
            </button>
          </div>
          {merged ? (
            <pre className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-4 text-foreground/90">
              {merged}
            </pre>
          ) : (
            <p className="mt-1 text-[10px] text-muted-foreground">
              {t("session.corpus.previewEmpty")}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}