import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  PromptCorpusEntry,
  PromptCorpusStats,
} from "@prompthub/shared/types";
import {
  CheckIcon,
  ChevronDownIcon,
  ClipboardCopyIcon,
  FileInputIcon,
  FolderPlusIcon,
  LoaderCircleIcon,
  PlusIcon,
} from "lucide-react";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { Select } from "../ui/Select";

const PAGE_SIZE = 20;

function ratingClass(rating: string): string {
  if (rating === "safe") return "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  if (rating === "r18g" || rating === "restricted") return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400";
  if (rating === "r18") return "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400";
  return "border-border bg-muted text-muted-foreground";
}

interface Props {
  onInsert: (text: string) => void;
  /** Keeps the whole positive prompt as the base draft. */
  onUseAsDraft?: (entry: PromptCorpusEntry) => void;
  allowImport?: boolean;
}

/**
 * Read-only community prompt packs. The user browses and copies, inserts, or
 * keeps a positive prompt as the base draft; nothing is attached automatically.
 */
export function PromptCorpusPicker({
  onInsert,
  onUseAsDraft,
  allowImport = true,
}: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [rating, setRating] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [categoryPath, setCategoryPath] = useState("");
  const [stats, setStats] = useState<PromptCorpusStats | null>(null);
  const [items, setItems] = useState<PromptCorpusEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [copied, setCopied] = useState("");
  const requestRef = useRef(0);

  const loadStats = useCallback(async (): Promise<void> => {
    const reply = await window.api.promptCorpus.stats();
    if (reply.ok !== true) throw new Error(reply.error.message);
    setStats(reply.data);
  }, []);

  const loadList = useCallback(
    async (offset: number, append: boolean): Promise<void> => {
      const seq = ++requestRef.current;
      setLoading(true);
      setError("");
      try {
        const reply = await window.api.promptCorpus.list({
          ...(query.trim() ? { query: query.trim() } : {}),
          ...(rating ? { rating } : {}),
          ...(sourceId ? { sourceId } : {}),
          ...(categoryPath ? { categoryPath } : {}),
          limit: PAGE_SIZE,
          offset,
        });
        if (seq !== requestRef.current) return;
        if (reply.ok !== true) throw new Error(reply.error.message);
        setTotal(reply.data.total);
        setItems((current) =>
          append ? [...current, ...reply.data.items] : reply.data.items,
        );
      } catch (cause) {
        if (seq === requestRef.current) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      } finally {
        if (seq === requestRef.current) setLoading(false);
      }
    },
    [query, rating, sourceId, categoryPath],
  );

  useEffect(() => {
    let active = true;
    void loadStats().catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => {
      active = false;
    };
  }, [loadStats]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadList(0, false);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [loadList]);

  const importPacks = useCallback(async (): Promise<void> => {
    setError("");
    setNote("");
    let folderPath: string | null | undefined;
    try {
      folderPath = await window.electron?.selectFolder?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }
    if (!folderPath) return;
    setImporting(true);
    let importError = "";
    try {
      const reply = await window.api.promptCorpus.importFolder({ folderPath });
      if (reply.ok !== true) throw new Error(reply.error.message);
      const link = reply.data.link;
      setNote(
        [
          t("session.corpus.imported", {
            count: reply.data.imported,
            sources: reply.data.sources.length,
          }),
          reply.data.skippedEntries > 0
            ? t("session.corpus.skippedEntries", { count: reply.data.skippedEntries })
            : "",
          link.linkedEntries > 0
            ? t("session.corpus.linked", {
                prompts: link.linkedEntries,
                matches: link.links,
              })
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (cause) {
      importError = cause instanceof Error ? cause.message : String(cause);
    } finally {
      // A failed link pass still leaves the imported entries committed, so the
      // stats and list always reload to show whatever the import stored.
      try {
        await loadStats();
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : String(cause);
        importError = importError || reason;
      }
      await loadList(0, false);
      // The refresh clears the error state, so the import failure is restored
      // last and stays visible next to the reloaded entries.
      if (importError) setError(importError);
      setImporting(false);
    }
  }, [loadStats, loadList, t]);

  const copy = useCallback(async (key: string, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => {
        setCopied((current) => (current === key ? "" : current));
      }, 1200);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  const ratingOptions = useMemo(
    () => [
      { value: "", label: t("session.corpus.allRatings") },
      ...(stats?.ratings ?? []).map((entry) => ({
        value: entry.rating,
        label: entry.rating || "—",
      })),
    ],
    [stats, t],
  );
  const sourceOptions = useMemo(
    () => [
      { value: "", label: t("session.corpus.allSources") },
      ...(stats?.sources ?? []).map((entry) => ({
        value: entry.sourceId,
        label: `${entry.sourceTitle} (${entry.count})`,
      })),
    ],
    [stats, t],
  );
  const categoryOptions = useMemo(
    () => [
      { value: "", label: t("session.corpus.allCategories") },
      ...(stats?.categories ?? []).map((entry) => ({
        value: entry.categoryPath,
        label: `${entry.categoryPath} (${entry.count})`,
      })),
    ],
    [stats, t],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-2" data-testid="session-corpus-picker">
      <div className="flex flex-wrap items-center gap-2">
        {allowImport && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void importPacks()}
            disabled={importing}
            data-testid="session-corpus-import"
          >
            {importing ? (
              <LoaderCircleIcon className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FolderPlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {importing ? t("session.corpus.importing") : t("session.corpus.import")}
          </Button>
        )}
        {note && <span className="text-[11px] text-muted-foreground">{note}</span>}
        <span className="ml-auto text-[11px] text-muted-foreground" data-testid="session-corpus-total">
          {t("session.corpus.total", { total })}
        </span>
      </div>
      <p className="text-[11px] text-muted-foreground">{t("session.corpus.hint")}</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("session.corpus.search")}
            aria-label={t("session.corpus.search")}
            variant="outlined"
            data-testid="corpus-search"
          />
        </div>
        <div className="w-36" data-testid="corpus-rating">
          <Select
            value={rating}
            options={ratingOptions}
            onChange={setRating}
            presentation="compact"
            ariaLabel={t("session.corpus.rating")}
          />
        </div>
        <div className="w-52" data-testid="corpus-source">
          <Select
            value={sourceId}
            options={sourceOptions}
            onChange={setSourceId}
            presentation="compact"
            ariaLabel={t("session.corpus.source")}
          />
        </div>
        <div className="w-60" data-testid="corpus-category">
          <Select
            value={categoryPath}
            options={categoryOptions}
            onChange={setCategoryPath}
            presentation="compact"
            ariaLabel={t("session.corpus.category")}
          />
        </div>
      </div>
      {error && <p className="text-[11px] text-destructive">{error}</p>}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
        {!loading && (stats?.total ?? 0) === 0 ? (
          <div className="space-y-2" data-testid="corpus-empty">
            <p className="text-[11px] text-muted-foreground">{t("session.corpus.empty")}</p>
            {allowImport && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void importPacks()}
                disabled={importing}
                data-testid="corpus-empty-import"
              >
                <FolderPlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                {t("session.corpus.import")}
              </Button>
            )}
          </div>
        ) : !loading && items.length === 0 ? (
          <p className="text-[11px] text-muted-foreground" data-testid="corpus-no-results">
            {t("session.corpus.noResults")}
          </p>
        ) : (
          items.map((item) => {
            const open = expanded === item.id;
            return (
              <article
                key={item.id}
                className="min-w-0 rounded-lg border border-border/70 bg-card p-2.5"
                data-testid={`corpus-card-${item.id}`}
              >
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : item.id)}
                    aria-expanded={open}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-medium">{item.title}</span>
                      <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] ${ratingClass(item.rating)}`}>
                        {item.rating || "—"}
                      </span>
                    </span>
                    <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                      {[item.categoryPath, item.serialTitle].filter(Boolean).join(" · ")}
                    </span>
                    {!open && (
                      <span className="mt-1 line-clamp-2 block text-[11px] text-muted-foreground">
                        {item.positive}
                      </span>
                    )}
                  </button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onInsert(item.positive)}
                    aria-label={t("session.corpus.insert")}
                    data-testid={`corpus-insert-${item.id}`}
                  >
                    <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : item.id)}
                    aria-label={open ? t("session.corpus.collapse") : t("session.corpus.expand")}
                    className="mt-1.5 text-muted-foreground"
                  >
                    <ChevronDownIcon
                      aria-hidden="true"
                      className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`}
                    />
                  </button>
                </div>
                {open && (
                  <div className="mt-2 space-y-2 border-t border-border/60 pt-2">
                    <CorpusBlock
                      label={t("session.corpus.positive")}
                      text={item.positive}
                      copyKey={`positive:${item.id}`}
                      copied={copied}
                      onCopy={copy}
                    />
                    {item.negative && (
                      <CorpusBlock
                        label={t("session.corpus.negative")}
                        text={item.negative}
                        copyKey={`negative:${item.id}`}
                        copied={copied}
                        onCopy={copy}
                      />
                    )}
                    {item.characterPrompts.map((character, index) => (
                      <CorpusBlock
                        key={`${item.id}:char:${index}`}
                        label={t("session.corpus.character", {
                          label: character.label || index + 1,
                        })}
                        text={[character.prompt, character.negative].filter(Boolean).join("\n\n")}
                        copyKey={`character:${item.id}:${index}`}
                        copied={copied}
                        onCopy={copy}
                      />
                    ))}
                    {item.note && (
                      <CorpusBlock
                        label={t("session.corpus.params")}
                        text={item.note}
                        copyKey={`note:${item.id}`}
                        copied={copied}
                        onCopy={copy}
                      />
                    )}
                    {onUseAsDraft && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => onUseAsDraft(item)}
                        data-testid={`corpus-draft-${item.id}`}
                      >
                        <FileInputIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        {t("session.corpus.useAsDraft")}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onInsert(item.positive)}
                      data-testid={`corpus-insert-expanded-${item.id}`}
                    >
                      <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("session.corpus.insert")}
                    </Button>
                  </div>
                )}
              </article>
            );
          })
        )}
        {loading && (
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <LoaderCircleIcon className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            {t("session.corpus.loading")}
          </p>
        )}
      </div>
      {items.length < total && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void loadList(items.length, true)}
          disabled={loading}
          data-testid="corpus-load-more"
        >
          {t("session.corpus.loadMore")}
        </Button>
      )}
    </div>
  );
}

function CorpusBlock({
  label,
  text,
  copyKey,
  copied,
  onCopy,
}: {
  label: string;
  text: string;
  copyKey: string;
  copied: string;
  onCopy: (key: string, text: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
        <button
          type="button"
          onClick={() => void onCopy(copyKey, text)}
          className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground"
          aria-label={t("session.corpus.copy")}
        >
          {copied === copyKey ? (
            <CheckIcon className="h-3 w-3" aria-hidden="true" />
          ) : (
            <ClipboardCopyIcon className="h-3 w-3" aria-hidden="true" />
          )}
          {copied === copyKey ? t("session.corpus.copied") : t("session.corpus.copy")}
        </button>
      </div>
      <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-muted/40 p-2 font-mono text-[10px] leading-4 text-foreground/90">
        {text}
      </pre>
    </div>
  );
}
