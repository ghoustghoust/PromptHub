/**
 * Read-only public image-prompt corpus imported from community pack JSON.
 * Entries are display material: the UI copies or inserts text into the
 * composer, and never injects the whole record into the model context.
 */
export interface PromptCorpusCharacterPrompt {
  label: string;
  prompt: string;
  negative?: string;
}

export interface PromptCorpusEntry {
  id: string;
  sourceId: string;
  sourceTitle: string;
  title: string;
  positive: string;
  negative: string;
  rating: string;
  categoryPath: string;
  serialTitle?: string;
  note: string;
  characterPrompts: PromptCorpusCharacterPrompt[];
  imageName?: string;
  width?: number;
  height?: number;
  importedAt: number;
}

export interface PromptCorpusQuery {
  query?: string;
  rating?: string;
  sourceId?: string;
  categoryPath?: string;
  limit?: number;
  offset?: number;
}

export interface PromptCorpusListResult {
  items: PromptCorpusEntry[];
  total: number;
}

export interface PromptCorpusSourceSummary {
  sourceId: string;
  sourceTitle: string;
  count: number;
}

export interface PromptCorpusRatingSummary {
  rating: string;
  count: number;
}

export interface PromptCorpusCategorySummary {
  categoryPath: string;
  count: number;
}

export interface PromptCorpusStats {
  total: number;
  ratings: PromptCorpusRatingSummary[];
  sources: PromptCorpusSourceSummary[];
  categories: PromptCorpusCategorySummary[];
}

export interface PromptCorpusImportSkip {
  file: string;
  reason: string;
}

export interface PromptCorpusImportSourceResult {
  sourceId: string;
  sourceTitle: string;
  count: number;
}

export interface PromptCorpusImportResult {
  imported: number;
  skippedEntries: number;
  sources: PromptCorpusImportSourceResult[];
  skipped: PromptCorpusImportSkip[];
}

/** One term occurrence in a corpus prompt; the link powers real examples. */
export interface PromptCorpusTermLink {
  entryId: string;
  termId: string;
  weight?: number;
  position: number;
}

export interface DesktopPromptCorpusImportRequest {
  folderPath: string;
}

export interface DesktopPromptCorpusTermExamplesRequest {
  termId: string;
  limit?: number;
}