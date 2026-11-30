/** Local appearance-atlas data imported from the female-appearance-atlas release. */
export type AppearanceAtlasDomain = "shared" | "anime" | "real" | "3d";

export interface AppearanceAtlasCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AppearanceAtlasEntry {
  id: string;
  category: string;
  dimension: string;
  name: string;
  en: string;
  description?: string;
  aliases?: string[];
  visual?: {
    board: string;
    label?: string | null;
    column?: number | null;
    row?: number | null;
    crop?: AppearanceAtlasCrop | null;
  } | null;
}

export interface AppearanceAtlasBoard {
  id: string;
  imageFile: string;
  width: number;
  height: number;
  columns?: number | null;
  rows?: number | null;
}

export interface AppearanceAtlasDataset {
  entries: AppearanceAtlasEntry[];
  boards: AppearanceAtlasBoard[];
}

export interface AppearanceAtlasTermRow {
  id: string;
  category: string;
  subcategory: string;
  en: string;
  zh: string;
  series: string;
  source: string;
  domain: AppearanceAtlasDomain;
}

export interface AppearanceAtlasAliasRow {
  termId: string;
  alias: string;
  kind: "curated";
  origin: "curated";
}

export interface AppearanceAtlasVisualRow {
  termId: string;
  boardId: string;
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
  label: string | null;
}

export interface AppearanceAtlasImport {
  terms: AppearanceAtlasTermRow[];
  aliases: AppearanceAtlasAliasRow[];
  visuals: AppearanceAtlasVisualRow[];
  unmappedCategories: string[];
}