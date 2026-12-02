import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PromptReferenceItem } from "@prompthub/shared/types";
import { CheckIcon, PlusIcon, XIcon } from "lucide-react";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { Select } from "../ui/Select";
import { LocalImage } from "../ui/LocalImage";

const MAX_REFERENCES = 3;
const PAGE_SIZE = 40;

interface Props {
  items: PromptReferenceItem[];
  selectedIds: string[];
  disabled?: boolean;
  error?: string;
  referenceTokens?: number;
  onToggle: (id: string) => void;
}

interface DetailRow {
  label: string;
  value: string;
}

/** Director color cards: a reference library, separate from knowledge modules. */
export function PromptReferencePicker({
  items,
  selectedIds,
  disabled = false,
  error = "",
  referenceTokens = 0,
  onToggle,
}: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(0);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const categories = useMemo(
    () => [...new Set(items.map((item) => item.category))].sort(),
    [items],
  );
  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      if (category && item.category !== category) return false;
      if (terms.length === 0) return true;
      const haystack =
        `${item.nameZh} ${item.nameEn ?? ""} ${item.summary} ${item.nationality ?? ""}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [items, category, query]);
  const selectedItems = useMemo(
    () =>
      selectedIds
        .map((id) => items.find((item) => item.id === id))
        .filter((item): item is PromptReferenceItem => Boolean(item)),
    [items, selectedIds],
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageItems = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const previewItem = useMemo(
    () =>
      items.find((item) => item.id === previewId) ??
      pageItems[0] ??
      filtered[0] ??
      null,
    [items, previewId, pageItems, filtered],
  );
  const full = selectedIds.length >= MAX_REFERENCES;
  const details = (item: PromptReferenceItem): DetailRow[] =>
    [
      { label: t("orchestrator.reference.lighting"), value: item.style.lighting ?? "" },
      { label: t("orchestrator.reference.framing"), value: item.style.framing ?? "" },
      { label: t("orchestrator.reference.grading"), value: item.style.grading ?? "" },
      { label: t("orchestrator.reference.avoid"), value: item.style.avoid.join(", ") },
    ].filter((row) => row.value);

  return (
    <div className="space-y-2 rounded-lg border border-border/70 p-3" data-testid="orchestrator-reference-picker">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium">{t("orchestrator.reference.title")}</span>
          <span className="text-[11px] text-muted-foreground" data-testid="reference-total-count">
            {t("orchestrator.reference.total", { count: filtered.length })}
          </span>
        </div>
        <span className="text-[11px] text-muted-foreground" data-testid="reference-selected-count">
          {t("orchestrator.reference.selected", {
            count: selectedIds.length,
            max: MAX_REFERENCES,
          })}
        </span>
        <span className="text-[11px] text-muted-foreground" data-testid="reference-tokens">
          {t("orchestrator.reference.tokens", { tokens: referenceTokens })}
        </span>
      </div>
      <p className="text-[11px] text-muted-foreground">{t("orchestrator.reference.hint")}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <Input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPreviewId(null);
              setPage(0);
            }}
            placeholder={t("orchestrator.reference.search")}
            aria-label={t("orchestrator.reference.search")}
            variant="outlined"
            data-testid="reference-search"
          />
        </div>
        <div className="sm:w-44">
          <Select
            value={category}
            options={[
              { value: "", label: t("orchestrator.reference.allCategories") },
              ...categories.map((name) => ({ value: name, label: name })),
            ]}
            onChange={(value) => {
              setCategory(value);
              setPreviewId(null);
              setPage(0);
            }}
            disabled={disabled}
            presentation="compact"
            ariaLabel={t("orchestrator.reference.category")}
          />
        </div>
      </div>

      {selectedItems.length > 0 && (
        <div
          className="flex items-center gap-2 overflow-x-auto rounded-md border border-primary/30 bg-primary/5 p-1.5"
          data-testid="reference-selected-chips"
        >
          <span className="shrink-0 px-1 text-[10px] font-medium text-primary">
            {t("orchestrator.reference.selectedTray")}
          </span>
          {selectedItems.map((item) => (
            <span
              key={item.id}
              className="flex shrink-0 items-center gap-1.5 rounded border border-primary/30 bg-card px-1.5 py-0.5"
            >
              <LocalImage
                src={item.thumbnailPath ?? ""}
                alt={item.nameZh}
                sourceProtocol="local-reference-image"
                className="h-8 w-10 rounded object-cover"
                fallbackClassName="h-8 w-10 rounded"
              />
              <span className="max-w-28 truncate text-[11px] text-foreground">{item.nameZh}</span>
              <button
                type="button"
                onClick={() => onToggle(item.id)}
                disabled={disabled}
                aria-label={`${t("orchestrator.reference.remove")} ${item.nameZh}`}
                className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                data-testid={`reference-chip-${item.id}`}
              >
                <XIcon className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}

      {items.length === 0 ? (
        <p className="text-[11px] text-muted-foreground" data-testid="reference-empty">
          {t("orchestrator.reference.empty")}
        </p>
      ) : (
        <div className="flex min-h-0 flex-col gap-3 lg:flex-row">
          <div className="min-w-0 flex-1">
            {filtered.length > 0 && pageCount > 1 && (
              <div
                className="mb-2 flex items-center justify-between gap-2"
                data-testid="reference-pagination"
              >
                <span className="text-[11px] text-muted-foreground">
                  {t("orchestrator.reference.pageOf", {
                    page: safePage + 1,
                    pages: pageCount,
                  })}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={safePage === 0}
                    onClick={() => {
                      setPreviewId(null);
                      setPage(safePage - 1);
                    }}
                    data-testid="reference-page-prev"
                  >
                    {t("orchestrator.reference.prev")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={safePage >= pageCount - 1}
                    onClick={() => {
                      setPreviewId(null);
                      setPage(safePage + 1);
                    }}
                    data-testid="reference-page-next"
                  >
                    {t("orchestrator.reference.next")}
                  </Button>
                </div>
              </div>
            )}
            <div
              className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 lg:max-h-[26rem] xl:grid-cols-4"
              data-testid="reference-grid"
            >
              {pageItems.map((item) => {
                const selected = selectedIds.includes(item.id);
                const previewed = previewItem?.id === item.id;
                return (
                  <div
                    key={item.id}
                    data-testid={`reference-card-${item.id}`}
                    className={`overflow-hidden rounded-md border text-left transition-colors ${
                      selected
                        ? "border-primary ring-2 ring-primary/40"
                        : previewed
                          ? "border-primary/50"
                          : "border-border"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewId(item.id)}
                      aria-label={`${t("orchestrator.reference.preview")} ${item.nameZh}`}
                      className="block w-full text-left"
                      data-testid={`reference-preview-${item.id}`}
                    >
                      <LocalImage
                        src={item.thumbnailPath ?? ""}
                        alt={item.nameZh}
                        sourceProtocol="local-reference-image"
                        className="h-20 w-full object-cover"
                        fallbackClassName="h-20 w-full"
                      />
                      <span className="block truncate px-2 pt-1 text-[11px] font-medium" title={item.nameZh}>
                        {item.nameZh}
                      </span>
                      <span className="block truncate px-2 text-[10px] text-muted-foreground">
                        {item.nameEn ?? item.category}
                      </span>
                      <span className="line-clamp-2 block px-2 pb-1 text-[10px] leading-4 text-muted-foreground/80">
                        {item.summary}
                      </span>
                    </button>
                    <div className="flex items-center justify-between border-t border-border/60 px-2 py-1">
                      <span className="truncate text-[10px] text-muted-foreground">
                        {item.category}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggle(item.id)}
                        disabled={disabled || (full && !selected)}
                        aria-pressed={selected}
                        className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
                          selected
                            ? "bg-primary/10 text-primary"
                            : "text-muted-foreground hover:text-foreground"
                        } disabled:cursor-not-allowed disabled:opacity-50`}
                        data-testid={`reference-toggle-${item.id}`}
                      >
                        {selected ? (
                          <CheckIcon className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <PlusIcon className="h-3 w-3" aria-hidden="true" />
                        )}
                        {selected
                          ? t("orchestrator.reference.selectedLabel")
                          : t("orchestrator.reference.add")}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            {filtered.length === 0 && (
              <p className="p-2 text-[11px] text-muted-foreground" data-testid="reference-filter-empty">
                {t("orchestrator.reference.filterEmpty")}
              </p>
            )}
          </div>

          <aside
            className="shrink-0 rounded-lg border border-border/70 bg-card/40 p-2 lg:w-72"
            data-testid="reference-preview-panel"
          >
            {previewItem ? (
              <div className="space-y-1.5">
                <LocalImage
                  src={previewItem.thumbnailPath ?? ""}
                  alt={previewItem.nameZh}
                  sourceProtocol="local-reference-image"
                  className="h-32 w-full rounded object-contain"
                  fallbackClassName="h-32 w-full rounded"
                />
                <p className="text-xs font-medium" data-testid="reference-preview-name">
                  {previewItem.nameZh}
                  {previewItem.nameEn ? ` · ${previewItem.nameEn}` : ""}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {[previewItem.category, previewItem.nationality, previewItem.era]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="line-clamp-3 text-[11px] leading-4 text-foreground/90">
                  {previewItem.summary}
                </p>
                {details(previewItem).map((row) => (
                  <p key={row.label} className="text-[10px] leading-4 text-muted-foreground">
                    <span className="font-medium text-foreground/80">{row.label}: </span>
                    {row.value}
                  </p>
                ))}
                {previewItem.palette.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5" data-testid="reference-preview-palette">
                    {previewItem.palette.slice(0, 8).map((hex, index) => (
                      <span
                        key={`${hex}-${index}`}
                        className="rounded border border-border px-1 font-mono text-[9px] text-muted-foreground"
                      >
                        {hex}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="p-2 text-[11px] text-muted-foreground">
                {t("orchestrator.reference.previewEmpty")}
              </p>
            )}
          </aside>
        </div>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}