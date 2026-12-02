import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpenIcon,
  BookOpenTextIcon,
  FolderPlusIcon,
  LoaderCircleIcon,
  Maximize2Icon,
  Minimize2Icon,
  XIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  APPEARANCE_ATLAS_SERIES,
  APPEARANCE_ATLAS_SOURCE,
} from "@prompthub/shared/utils/prompt-appearance-atlas";
import type {
  PromptTermDomain,
  PromptVocabularyBrowseResult,
  PromptVocabularySearchItem,
  PromptVocabularySourceCount,
} from "@prompthub/shared/types";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { Select } from "../ui/Select";
import { formatTermLabel, PromptTermChip } from "./PromptTermChip";
import { PromptVocabularyPackBrowser } from "./PromptVocabularyPackBrowser";
import { PromptVocabularyPresetBrowser } from "./PromptVocabularyPresetBrowser";
import { PromptVocabularyBrowserModal } from "./PromptVocabularyBrowserModal";
import { CATEGORY_ORDER } from "./prompt-vocabulary-categories";
import {
  MIN_PACK_TERMS,
  PACK_CATEGORIES,
  VOCABULARY_PACKS,
  VOCABULARY_PRESETS,
  resolvePackTerms,
  resolvePresets,
} from "./prompt-vocabulary-collections";

type PickerTermState = "locked" | "recommended" | "reference" | "excluded";

type PickerSelectedTerm = PromptVocabularySearchItem & { state?: PickerTermState };

interface PromptTermPickerProps {
  series: string;
  seriesOptions: readonly string[];
  selectedTerms: PickerSelectedTerm[];
  onSeriesChange: (value: string) => void;
  onAdd: (term: PromptVocabularySearchItem) => void;
  onRemove: (id: string) => void;
  onStateChange?: (id: string, state: PickerTermState) => void;
  onClear: () => void;
  onShowExamples?: (term: PromptVocabularySearchItem) => void;
  expanded?: boolean;
  onToggleExpanded?: () => void;
}

const TERM_STATES: readonly PickerTermState[] = [
  "locked",
  "recommended",
  "reference",
  "excluded",
];

const STATE_CHIP: Record<PickerTermState, string> = {
  locked: "border-primary/40 bg-primary/10 text-primary",
  recommended: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  reference: "border-border bg-muted text-muted-foreground",
  excluded: "border-border bg-transparent text-muted-foreground line-through",
};

const POOL_LIMIT = 5000;
const SEARCH_LIMIT = 200;
/** Terms per page: the top bar keeps filters, the bottom bar pages this set. */
const PAGE_SIZE = 60;

interface Pool {
  category: string;
  terms: PromptVocabularySearchItem[];
}

export function PromptTermPicker({
  series,
  seriesOptions,
  selectedTerms,
  onSeriesChange,
  onAdd,
  onRemove,
  onStateChange,
  onClear,
  onShowExamples,
  expanded = false,
  onToggleExpanded,
}: PromptTermPickerProps) {
  const { t } = useTranslation();
  const [pools, setPools] = useState<Pool[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>("style");
  const [activeSubcategory, setActiveSubcategory] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<"alpha" | "length" | "newest">("alpha");
  const [globalQuery, setGlobalQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"fields" | "packs" | "presets">("fields");
  const [domain, setDomain] = useState<"all" | PromptTermDomain>("all");
  const [source, setSource] = useState("");
  const [sources, setSources] = useState<PromptVocabularySourceCount[]>([]);
  const [packCatalog, setPackCatalog] = useState<PromptVocabularySearchItem[]>([]);
  const [presetRows, setPresetRows] = useState<PromptVocabularySearchItem[]>([]);
  const [browseResult, setBrowseResult] = useState<PromptVocabularyBrowseResult | null>(null);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState("");
  /** Bumped after a vocabulary import so the pool queries run again. */
  const [vocabularyRevision, setVocabularyRevision] = useState(0);

  // `series` alone also matches rows without a series, so the atlas series
  // additionally pins the import source to keep other vocabularies out.
  const sourceFilter =
    series === APPEARANCE_ATLAS_SERIES
      ? { source: APPEARANCE_ATLAS_SOURCE }
      : source
        ? { source }
        : {};

  const selectedIds = useMemo(
    () => new Set(selectedTerms.map((term) => term.id)),
    [selectedTerms],
  );

  useEffect(() => {
    let active = true;
    void window.api.promptOrchestrator
      .listVocabularySources()
      .then((reply) => {
        if (active && reply.ok === true) setSources(reply.data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [vocabularyRevision]);

  /** listSeries falls back to category names, so only keep genuine series here. */
  const realSeries = useMemo(
    () => seriesOptions.filter((value) => !(CATEGORY_ORDER as readonly string[]).includes(value)),
    [seriesOptions],
  );

  useEffect(() => {
    const query = globalQuery.trim();
    if (!query) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      const domainFilter = domain === "all" ? {} : { domain };
      void window.api.promptOrchestrator
        .searchTerms({ query, series: series || undefined, ...domainFilter, ...sourceFilter, limit: SEARCH_LIMIT })
        .then((reply) => {
          if (cancelled) return;
          const items = reply.ok === true ? reply.data : [];
          const grouped = new Map<string, PromptVocabularySearchItem[]>();
          for (const item of items) {
            const bucket = grouped.get(item.category) ?? [];
            bucket.push(item);
            grouped.set(item.category, bucket);
          }
          setPools(
            CATEGORY_ORDER.filter((category) => grouped.has(category))
              .map((category) => ({ category, terms: grouped.get(category) ?? [] })),
          );
          setError("");
        })
        .catch((cause) => {
          if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeCategory, domain, globalQuery, series, source, vocabularyRevision]);

  useEffect(() => {
    if (globalQuery.trim()) return;
    let cancelled = false;
    const domainFilter = domain === "all" ? {} : { domain };
    setLoading(true);
    void window.api.promptOrchestrator.browseTerms({
      category: activeCategory,
      subcategory: activeSubcategory ?? undefined,
      series: series || undefined,
      ...domainFilter,
      ...sourceFilter,
      sort,
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
    }).then((reply) => {
      if (cancelled) return;
      if (reply.ok === true) {
        setBrowseResult(reply.data);
        setError("");
      } else {
        setError(reply.error.message);
      }
    }).catch((cause) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [activeCategory, activeSubcategory, domain, globalQuery, series, source, sort, page, vocabularyRevision]);

  useEffect(() => {
    setActiveSubcategory(null);
  }, [activeCategory, domain, globalQuery, series, source]);

  // A new filter or order starts from the first page again.
  useEffect(() => {
    setPage(0);
  }, [activeCategory, activeSubcategory, domain, series, source, sort, globalQuery]);

  /**
   * Packs and presets are projections of the same vocabulary. Load the three
   * pack categories (again after a vocabulary import), then resolve the
   * reference preset tags by exact match; anything the local library lacks
   * simply never renders.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const catalogs = await Promise.all(
          PACK_CATEGORIES.map((category) =>
            window.api.promptOrchestrator
              .searchTerms({ category, limit: POOL_LIMIT })
              .then((reply) => (reply.ok === true ? reply.data : [])),
          ),
        );
        const unique = [...new Set(VOCABULARY_PRESETS.flatMap((preset) => preset.terms))];
        const resolved: PromptVocabularySearchItem[] = [];
        for (let index = 0; index < unique.length; index += 400) {
          const chunk = unique.slice(index, index + 400);
          const response = await window.api.promptOrchestrator.resolveTerms({ terms: chunk });
          if (cancelled) return;
          if (response.ok === true) resolved.push(...response.data);
        }
        if (cancelled) return;
        setPackCatalog(catalogs.flat());
        setPresetRows(resolved);
      } catch {
        // Collections are optional; the plain field picker stays usable.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [vocabularyRevision]);

  const importVocabulary = useCallback(async (): Promise<void> => {
    setError("");
    setImportNote("");
    let folderPath: string | null | undefined;
    try {
      folderPath = await window.electron?.selectFolder?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }
    if (!folderPath) return;
    setImporting(true);
    try {
      const reply = await window.api.promptVocab.importLexicon({ folderPath });
      if (reply.ok !== true) throw new Error(reply.error.message);
      const count = reply.data.inserted + reply.data.updatedZh;
      setImportNote(t("orchestrator.picker.importVocabularyDone", { count }));
      setVocabularyRevision((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setImporting(false);
    }
  }, [t]);

  const packs = useMemo(
    () =>
      VOCABULARY_PACKS.map((pack) => ({ pack, terms: resolvePackTerms(pack, packCatalog) })).filter(
        (entry) => entry.terms.length >= MIN_PACK_TERMS,
      ),
    [packCatalog],
  );

  const presets = useMemo(() => resolvePresets(VOCABULARY_PRESETS, presetRows), [presetRows]);

  useEffect(() => {
    if (mode === "packs" && packs.length === 0) setMode("fields");
    if (mode === "presets" && presets.length === 0) setMode("fields");
  }, [mode, packs.length, presets.length]);

  useEffect(() => {
    if (!globalQuery.trim() || pools.length === 0) return;
    if (!pools.some((pool) => pool.category === activeCategory)) {
      setActiveCategory(pools[0].category);
    }
  }, [activeCategory, globalQuery, pools]);

  const activePool = globalQuery.trim()
    ? pools.find((pool) => pool.category === activeCategory) ?? pools[0]
    : { category: activeCategory, terms: browseResult?.items ?? [] };
  const activeTotal = globalQuery.trim() ? activePool?.terms.length ?? 0 : browseResult?.total ?? 0;
  const allSubcategoriesTotal = globalQuery.trim()
    ? activeTotal
    : (browseResult?.subcategories.reduce((sum, row) => sum + row.count, 0) ?? activeTotal);

  const subcategories = useMemo(() => {
    if (!globalQuery.trim() && browseResult) {
      const counts = new Map(
        browseResult.subcategories.map((row) => [row.subcategory?.trim() ?? "", row.count]),
      );
      return {
        names: [...counts.keys()].filter(Boolean).sort((left, right) => left.localeCompare(right, "zh-CN")),
        uncategorized: counts.has(""),
        counts,
      };
    }
    const counts = new Map<string, number>();
    for (const term of activePool?.terms ?? []) {
      const value = term.subcategory?.trim() ?? "";
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return {
      names: [...counts.keys()].filter(Boolean).sort((left, right) => left.localeCompare(right, "zh-CN")),
      uncategorized: counts.has(""),
      counts,
    };
  }, [activePool, browseResult, globalQuery]);

  const searching = Boolean(globalQuery.trim());
  const visible = searching ? activePool?.terms ?? [] : browseResult?.items ?? [];
  const selectedInCategory = (category: string): number =>
    selectedTerms.reduce((count, term) => count + (term.category === category ? 1 : 0), 0);
  const chosen = selectedInCategory(activeCategory);
  const offset = searching ? 0 : browseResult?.offset ?? page * PAGE_SIZE;
  const totalPages = searching ? 1 : Math.max(1, Math.ceil((browseResult?.total ?? 0) / PAGE_SIZE));
  const rangeFrom = visible.length === 0 ? 0 : offset + 1;
  const rangeTo = offset + visible.length;

  const selectedGroups = useMemo(() => {
    const grouped = new Map<string, PickerSelectedTerm[]>();
    for (const term of selectedTerms) {
      const bucket = grouped.get(term.category) ?? [];
      bucket.push(term);
      grouped.set(term.category, bucket);
    }
    return [...grouped.entries()];
  }, [selectedTerms]);

  return (
    <section
      className="@container flex h-full min-h-0 min-w-0 flex-col overflow-y-auto rounded-lg border border-border bg-card/20"
      data-testid="term-picker"
    >
      <div className="sticky top-0 z-10 shrink-0 space-y-2.5 border-b border-border bg-card px-3 py-2.5" data-testid="term-picker-header">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{t("orchestrator.picker.title")}</h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
              {t("orchestrator.picker.hint")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <span className="px-1 text-[11px] text-muted-foreground" data-testid="term-picker-count">
              {t("orchestrator.picker.selected", { count: selectedTerms.length })}
            </span>
            {selectedTerms.length > 0 && (
              <Button size="sm" variant="ghost" onClick={onClear} data-testid="term-picker-clear">
                {t("orchestrator.picker.clear")}
              </Button>
            )}
            {mode === "fields" && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setBrowserOpen(true)}
                data-testid="term-picker-browse"
              >
                <BookOpenIcon className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                {t("orchestrator.picker.browseAll")}
              </Button>
            )}
            {onToggleExpanded && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={t(expanded ? "orchestrator.picker.collapse" : "orchestrator.picker.expand")}
                onClick={onToggleExpanded}
                data-testid="term-picker-expand"
              >
                {expanded ? (
                  <Minimize2Icon className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Maximize2Icon className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </Button>
            )}
          </div>
        </div>
        {(packs.length > 0 || presets.length > 0) && (
          <div
            className="flex items-center gap-1"
            role="tablist"
            aria-label={t("orchestrator.picker.mode.label")}
            data-testid="term-picker-modes"
          >
            {(
              [
                ["fields", "orchestrator.picker.mode.fields"],
                ["packs", "orchestrator.picker.mode.packs"],
                ["presets", "orchestrator.picker.mode.presets"],
              ] as const
            ).map(([value, labelKey]) => {
              const available =
                value === "fields" ||
                (value === "packs" ? packs.length > 0 : presets.length > 0);
              if (!available) return null;
              const active = mode === value;
              const count = value === "packs" ? packs.length : value === "presets" ? presets.length : 0;
              return (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMode(value)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                  data-testid={`term-picker-mode-${value}`}
                >
                  {t(labelKey)}
                  {count > 0 && <span className="ml-1 tabular-nums opacity-70">{count}</span>}
                </button>
              );
            })}
          </div>
        )}
        {mode === "fields" && (
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label={t("orchestrator.picker.domain.label")}
            data-testid="term-picker-domains"
          >
            {(["all", "shared", "real", "anime", "3d"] as const).map((value) => {
              const active = domain === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDomain(value)}
                  className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                    active
                      ? "border-primary/50 bg-primary/15 text-primary"
                      : "border-border text-muted-foreground hover:bg-muted"
                  }`}
                  data-testid={`term-picker-domain-${value}`}
                >
                  {t(`orchestrator.picker.domain.${value}`)}
                </button>
              );
            })}
          </div>
        )}
        {mode === "fields" && (
          <Input
            aria-label={t("orchestrator.picker.search")}
            placeholder={t("orchestrator.picker.searchPlaceholder")}
            value={globalQuery}
            onChange={(event) => setGlobalQuery(event.target.value)}
            variant="outlined"
            data-testid="term-picker-search"
          />
        )}
        {mode === "fields" && sources.length > 0 && series !== APPEARANCE_ATLAS_SERIES && (
          <div className="flex items-center gap-1.5" data-testid="term-picker-sources">
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {t("orchestrator.picker.source")}
            </span>
            <div className="w-full max-w-72">
              <Select
                value={source}
                options={[
                  { value: "", label: t("orchestrator.picker.allSources") },
                  ...sources.map((entry) => ({
                    value: entry.source,
                    label: `${entry.source.replace(/[-_]+/g, " ")} (${entry.count})`,
                  })),
                ]}
                onChange={(value) => {
                  setSource(value);
                  setPage(0);
                }}
                presentation="compact"
                ariaLabel={t("orchestrator.picker.source")}
              />
            </div>
          </div>
        )}
        {mode === "fields" && realSeries.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5" data-testid="term-picker-series">
            {["", ...realSeries].map((value) => {
              const active = series === value;
              return (
                <button
                  key={value || "all"}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSeriesChange(value)}
                  className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                    active
                      ? "border-primary/50 bg-primary/15 text-primary"
                      : "border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {value
                    ? value === APPEARANCE_ATLAS_SERIES
                      ? t("orchestrator.seriesNames.appearanceAtlas")
                      : value
                    : t("orchestrator.allSeries")}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {mode === "fields" && (
      <div
        className="flex flex-col"
        data-testid="term-picker-fields"
      >
        <nav
          aria-label={t("orchestrator.picker.fields")}
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-border/70 p-2"
          data-testid="term-picker-categories"
        >
          {CATEGORY_ORDER.map((category) => {
            const active = activeCategory === category;
            const count = selectedInCategory(category);
            return (
              <button
                key={category}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveCategory(category)}
                className={`flex shrink-0 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                  active
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
                data-testid={`term-category-${category}`}
              >
                <span className="whitespace-nowrap">
{String(t(`orchestrator.categories.${category}`, category))}
                </span>
                {count > 0 && (
                  <span className="rounded bg-primary/10 px-1.5 text-[10px] tabular-nums text-primary">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div
          className={`flex min-h-0 gap-1 overflow-x-auto border-b border-border/70 p-2`}
          data-testid="term-picker-subcategories"
        >
          <button
            type="button"
            aria-pressed={activeSubcategory === null}
            onClick={() => setActiveSubcategory(null)}
            className={`flex shrink-0 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs ${
              activeSubcategory === null
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted/60"
            }`}
          >
            <span>{t("orchestrator.picker.allSubcategories")}</span>
            <span className="text-[10px] tabular-nums opacity-70">{allSubcategoriesTotal}</span>
          </button>
          {subcategories.names.map((subcategory) => {
            const active = activeSubcategory === subcategory;
            const count = subcategories.counts.get(subcategory) ?? 0;
            return (
              <button
                key={subcategory}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveSubcategory(subcategory)}
                className={`flex shrink-0 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs ${
                  active
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted/60"
                }`}
                data-testid={`term-subcategory-${subcategory}`}
              >
                <span className="whitespace-nowrap">{subcategory}</span>
                <span className="text-[10px] tabular-nums opacity-70">{count}</span>
              </button>
            );
          })}
          {subcategories.uncategorized && (
            <button
              type="button"
              aria-pressed={activeSubcategory === ""}
              onClick={() => setActiveSubcategory("")}
              className={`flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs ${
                activeSubcategory === ""
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-muted/60"
              }`}
            >
              <span>{t("orchestrator.picker.uncategorized")}</span>
              <span className="text-[10px] tabular-nums opacity-70">{subcategories.counts.get("") ?? 0}</span>
            </button>
          )}
        </div>

        <section className="flex min-w-0 flex-col" aria-label={t("orchestrator.picker.terms")}>
          <div className="p-2" data-testid="term-picker-pool">
            {importNote && (
              <p
                className="px-1 pb-1.5 text-[11px] text-muted-foreground"
                data-testid="term-picker-import-note"
              >
                {importNote}
              </p>
            )}
            {loading && <p className="p-2 text-[11px] text-muted-foreground">{t("common.loading")}</p>}
            {error && (
              <p role="alert" className="p-2 text-[11px] text-destructive">
                {error}
              </p>
            )}
            {!loading && visible.length === 0 && (
              <div className="space-y-1.5 p-2" data-testid="term-picker-empty">
                <p className="text-[11px] text-muted-foreground">
                  {searching ? t("orchestrator.picker.empty") : t("orchestrator.picker.poolEmpty")}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {t("orchestrator.picker.importVocabularyHint")}
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={importing}
                  onClick={() => void importVocabulary()}
                  data-testid="term-picker-import-vocabulary"
                >
                  {importing ? (
                    <LoaderCircleIcon className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <FolderPlusIcon className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {importing
                    ? t("orchestrator.picker.importing")
                    : t("orchestrator.picker.importVocabulary")}
                </Button>
              </div>
            )}
            {!loading && !error && visible.length > 0 && (
              <div
                className="grid gap-1.5"
                style={{
                  gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 260px), 1fr))",
                }}
              >
                {visible.map((term) => {
                  const selected = selectedIds.has(term.id);
                  return (
                    <PromptTermChip
                      key={term.id}
                      term={term}
                      selected={selected}
                      hint={globalQuery.trim() ? term.subcategory : null}
                      testId={`term-chip-${term.id}`}
                      onToggle={() => (selected ? onRemove(term.id) : onAdd(term))}
                    />
                  );
                })}
              </div>
            )}
          </div>
          <div
            className="sticky bottom-0 z-10 flex shrink-0 flex-wrap items-center gap-2 border-t border-border/70 bg-card px-3 py-1.5 text-[11px] text-muted-foreground"
            data-testid="term-picker-footer"
          >
            <span className="tabular-nums" data-testid="term-picker-range">
              {searching
                ? t("orchestrator.picker.searchCount", { count: visible.length })
                : t("orchestrator.picker.range", {
                    from: rangeFrom,
                    to: rangeTo,
                    total: browseResult?.total ?? 0,
                  })}
            </span>
            {!searching && (
              <>
                <button
                  type="button"
                  className="rounded border border-border px-2 py-0.5 disabled:opacity-40"
                  disabled={page === 0 || loading}
                  onClick={() => setPage((value) => Math.max(0, value - 1))}
                  data-testid="term-picker-prev"
                >
                  {t("orchestrator.picker.prevPage")}
                </button>
                <button
                  type="button"
                  className="rounded border border-border px-2 py-0.5 disabled:opacity-40"
                  disabled={page + 1 >= totalPages || loading}
                  onClick={() => setPage((value) => Math.min(totalPages - 1, value + 1))}
                  data-testid="term-picker-next"
                >
                  {t("orchestrator.picker.nextPage")}
                </button>
                <label className="flex items-center gap-1">
                  <span>{t("orchestrator.picker.sortLabel")}</span>
                  <select
                    value={sort}
                    onChange={(event) => setSort(event.target.value as typeof sort)}
                    aria-label={t("orchestrator.picker.sortLabel")}
                    className="h-6 rounded border border-border bg-background px-1 text-[11px]"
                    data-testid="term-picker-sort"
                  >
                    <option value="alpha">{t("orchestrator.picker.sort.alpha")}</option>
                    <option value="length">{t("orchestrator.picker.sort.length")}</option>
                    <option value="newest">{t("orchestrator.picker.sort.newest")}</option>
                  </select>
                </label>
              </>
            )}
            <span className="ml-auto flex items-center gap-1">
              <button
                type="button"
                className="rounded px-1.5 py-1 hover:bg-muted"
                onClick={() => {
                  const fresh = visible.find((term) => !selectedIds.has(term.id));
                  if (fresh) onAdd(fresh);
                }}
                data-testid="term-picker-random"
              >
                {t("orchestrator.picker.random")}
              </button>
              <button
                type="button"
                className="rounded px-1.5 py-1 hover:bg-muted"
                onClick={() => {
                  for (const term of visible) {
                    if (!selectedIds.has(term.id)) onAdd(term);
                  }
                }}
                data-testid="term-picker-all"
              >
                {t("orchestrator.picker.all")}
              </button>
              <button
                type="button"
                className="rounded px-1.5 py-1 hover:bg-muted"
                onClick={() => {
                  for (const term of selectedTerms) {
                    if (term.category === activeCategory) onRemove(term.id);
                  }
                }}
                data-testid="term-picker-none"
              >
                {t("orchestrator.picker.none")}
              </button>
              <span className="tabular-nums" data-testid="term-picker-chosen">
                {chosen}/{searching ? visible.length : browseResult?.total ?? 0}
              </span>
            </span>
          </div>
        </section>
      </div>
      )}
      {mode === "packs" && (
        <PromptVocabularyPackBrowser
          packs={packs}
          selectedIds={selectedIds}
          onAdd={onAdd}
          onRemove={onRemove}
        />
      )}
      {mode === "presets" && (
        <PromptVocabularyPresetBrowser
          presets={presets}
          selectedIds={selectedIds}
          onAdd={onAdd}
        />
      )}

      {selectedTerms.length > 0 && (
        <div
          className="max-h-32 shrink-0 space-y-1.5 overflow-y-auto border-t border-border bg-background/60 p-2"
          data-testid="term-picker-selected"
        >
          {selectedGroups.map(([category, terms]) => (
            <div key={category} className="flex flex-wrap items-center gap-1.5">
              <span className="w-12 shrink-0 text-[10px] text-muted-foreground">
                {t(`orchestrator.categories.${category}`, category)}
              </span>
              {terms.map((term) => {
                const state = term.state ?? "locked";
                return (
                  <span
                    key={term.id}
                    className={`inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-1 text-[11px] ${STATE_CHIP[state]}`}
                  >
                    <select
                      value={state}
                      aria-label={`${t("orchestrator.picker.stateLabel")} ${term.en}`}
                      onChange={(event) =>
                        onStateChange?.(term.id, event.target.value as PickerTermState)}
                      disabled={!onStateChange}
                      className="shrink-0 cursor-pointer bg-transparent text-[10px] uppercase tracking-wide outline-none disabled:cursor-default"
                      data-testid={`term-state-${term.id}`}
                    >
                      {TERM_STATES.map((option) => (
                        <option key={option} value={option}>
                          {t(`orchestrator.picker.states.${option}`)}
                        </option>
                      ))}
                    </select>
                    <span className="truncate">{formatTermLabel(term)}</span>
                    {onShowExamples && (
                      <button
                        type="button"
                        aria-label={`${t("orchestrator.picker.examples")} ${term.en}`}
                        onClick={() => onShowExamples(term)}
                        className="shrink-0 opacity-70 hover:opacity-100"
                        data-testid={`term-examples-${term.id}`}
                      >
                        <BookOpenTextIcon className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`${t("orchestrator.picker.remove")} ${term.en}`}
                      onClick={() => onRemove(term.id)}
                      className="shrink-0 opacity-70 hover:opacity-100"
                      data-testid={`term-locked-${term.id}`}
                    >
                      <XIcon className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      )}
      <PromptVocabularyBrowserModal
        isOpen={browserOpen}
        onClose={() => setBrowserOpen(false)}
        initialCategory={activeCategory}
        initialSubcategory={activeSubcategory}
        initialDomain={domain}
        series={series}
        selectedTerms={selectedTerms}
        onAdd={onAdd}
        onRemove={onRemove}
      />
    </section>
  );
}
