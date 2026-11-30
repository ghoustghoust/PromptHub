import { normalizeEntityKey } from "@prompthub/shared/utils/prompt-entity-key";
import type {
  AppearanceAtlasDataset,
  AppearanceAtlasDomain,
  AppearanceAtlasImport,
  AppearanceAtlasTermRow,
} from "../types/prompt-appearance-atlas";

export const APPEARANCE_ATLAS_SOURCE = "female-appearance-atlas";
/** Stable machine key; the picker translates it through `orchestrator.seriesNames`. */
export const APPEARANCE_ATLAS_SERIES = "appearance-atlas";

const asSet = (values: string[]): ReadonlySet<string> => new Set(values);

const HAIR = asSet([
  "hair_cut",
  "hair_bangs",
  "hair_surface",
  "hair_tie",
  "hair_states",
  "hair_combinations",
  "hair_details",
  "hair_with_accessories",
  "cosplay_wigs",
]);

const FACE = asSet([
  "face",
  "anime_face_types",
  "features",
  "eyes",
  "skin",
  "skin_details",
  "nose_ear_teeth",
  "lips",
  "face_views",
  "face_augments",
  "face_overlays",
  "lip_makeup",
  "eyeshadow",
  "eyeliner",
  "eye_makeup",
  "body_art",
  "cosplay_looks",
]);

const EXPRESSION = asSet([
  "expression",
  "face_emotions",
  "face_states",
  "mouth_actions",
  "face_hands",
]);

const BODY = asSet([
  "body",
  "feet",
  "hands",
  "nails",
  "leg_shapes",
  "hybrid_body_forms",
  "prosthetic_styling",
  "anthro_levels",
  "anthro_heads",
  "anthro_parts",
  "anthro_species",
  "quadruped_forms",
  "liquid_humanoids",
  "fantasy",
  "age",
]);

const POSE = asSet([
  "pose",
  "photo_poses",
  "flexibility_poses",
  "cosplay_presentation",
  "covered_body_views",
]);

const ACCESSORY = asSet([
  "accessories",
  "hair_accessories",
  "hats",
  "bags",
  "gloves",
  "jewelry",
  "earrings",
  "studs",
  "pendants",
  "bracelets",
  "bead_bracelets",
  "anklets",
  "watches",
  "rings",
  "belts",
  "leg_straps",
  "neck_collars",
  "brooches",
  "scarves_neckerchiefs",
  "ribbons",
  "insignia_badges",
  "cords_tassels",
  "masks",
  "eyewear",
  "headphones",
  "cosplay_accessories",
  "cosplay_headgear",
  "cosplay_build",
]);

const PROPS = asSet(["gear", "cosplay_props", "plush_holds"]);

const CHARACTER = asSet([
  "persona_looks",
  "female_life_stages",
  "identity_duties",
  "identity_status",
  "identity_classic",
  "mythic_personifications",
  "game_concept_exploration",
  "game_otome_design",
  "game_production_sheets",
]);

const STYLE = asSet(["style", "palettes", "print_styles"]);

const CAMERA = asSet([
  "camera_movement",
  "camera_directions",
  "camera_heights",
  "camera_optics_time",
  "lens_perspective",
  "depth_focus",
]);

const COMPOSITION = asSet([
  "shot_sizes",
  "camera_composition",
  "narrative_shots",
  "editing_language",
  "storyboard_drafts",
  "film_keyframes",
  "comic_panel_art",
]);

const LIGHTING = asSet(["portrait_lighting"]);
const EFFECT = asSet(["comic_panel_effects"]);

const CLOTHING = asSet([
  "tops",
  "bottoms",
  "onepiece",
  "outerwear",
  "construction",
  "materials",
  "clothing_prints",
  "hosiery",
  "footwear",
  "swimwear",
  "underwear",
  "sleepwear",
  "uniforms",
  "traditional",
  "sports",
  "armor",
  "space_suits",
  "wedding_attire",
  "bridal_gowns",
  "fashion_history",
  "academic_research",
  "regional_cultures",
  "prehistoric_fantasy",
  "western_cowgirls",
  "biome_expeditions",
  "nordic_looks",
  "game_aaa_design",
  "towel_wraps",
  "coverage_looks",
  "garment_dynamics",
  "schoolwear",
  "youthwear",
]);

/** Outfit and garment families that share the same machine field. */
const CLOTHING_SUFFIXES = [
  "outfits",
  "costumes",
  "wear",
  "attire",
  "gowns",
  "lingerie",
  "hosiery",
  "footwear",
  "swimwear",
  "underwear",
  "sleepwear",
  "uniforms",
  "suits",
  "armor",
] as const;

const CATEGORY_FIELDS: Array<[ReadonlySet<string>, string]> = [
  [HAIR, "hair"],
  [FACE, "face"],
  [EXPRESSION, "expression"],
  [BODY, "body"],
  [POSE, "pose"],
  [ACCESSORY, "accessory"],
  [PROPS, "props"],
  [CHARACTER, "character"],
  [STYLE, "style"],
  [CAMERA, "camera"],
  [COMPOSITION, "composition"],
  [LIGHTING, "lighting"],
  [EFFECT, "effect"],
  [CLOTHING, "clothing"],
];

export interface ResolvedAppearanceAtlasCategory {
  field: string;
  known: boolean;
}

/** Maps one atlas category onto an existing picker field. Unknown categories stay visible. */
export function resolveAppearanceAtlasCategory(category: string): ResolvedAppearanceAtlasCategory {
  const key = category.trim();
  for (const [set, field] of CATEGORY_FIELDS) {
    if (set.has(key)) return { field, known: true };
  }
  if (key.startsWith("scene_")) return { field: "environment", known: true };
  if (key.startsWith("camera_")) return { field: "camera", known: true };
  if (key.startsWith("art_")) return { field: "style", known: true };
  if (key.startsWith("game_")) return { field: "character", known: true };
  if (key.startsWith("identity_")) return { field: "character", known: true };
  if (key.startsWith("hair")) return { field: "hair", known: true };
  if (key.startsWith("face")) return { field: "face", known: true };
  if (CLOTHING_SUFFIXES.some((suffix) => key.endsWith(`_${suffix}`))) {
    return { field: "clothing", known: true };
  }
  return { field: "character", known: false };
}

export function mapAppearanceAtlasCategory(category: string): string {
  return resolveAppearanceAtlasCategory(category).field;
}

const ANIME_CATEGORIES = asSet([
  "anime_face_types",
  "art_animation",
  "art_comics",
  "art_game",
  "game_concept_exploration",
  "game_aaa_design",
  "game_otome_design",
  "game_production_sheets",
  "comic_panel_art",
  "comic_panel_effects",
]);

const REAL_CATEGORIES = asSet(["art_photography"]);
const THREE_D_CATEGORIES = asSet(["art_craft_3d"]);

export function appearanceAtlasDomain(category: string): AppearanceAtlasDomain {
  if (ANIME_CATEGORIES.has(category)) return "anime";
  if (REAL_CATEGORIES.has(category)) return "real";
  if (THREE_D_CATEGORIES.has(category)) return "3d";
  return "shared";
}

function validCrop(crop: { x: number; y: number; width: number; height: number }, width: number, height: number): boolean {
  return (
    Number.isInteger(crop.x) &&
    Number.isInteger(crop.y) &&
    Number.isInteger(crop.width) &&
    Number.isInteger(crop.height) &&
    crop.x >= 0 &&
    crop.y >= 0 &&
    crop.width > 0 &&
    crop.height > 0 &&
    crop.x + crop.width <= width &&
    crop.y + crop.height <= height
  );
}

/**
 * Turns the extracted atlas JSON into term, alias and visual rows. The function
 * is pure so the importer and tests share the exact same identity rules.
 */
export function buildAppearanceAtlasImport(dataset: AppearanceAtlasDataset): AppearanceAtlasImport {
  const boards = new Map(dataset.boards.map((board) => [board.id, board]));
  const seenTerms = new Set<string>();
  const terms: AppearanceAtlasTermRow[] = [];
  const aliases: AppearanceAtlasImport["aliases"] = [];
  const visuals: AppearanceAtlasImport["visuals"] = [];
  const unmappedCategories = new Set<string>();

  for (const entry of dataset.entries) {
    const id = entry.id?.trim();
    const en = entry.en?.trim();
    if (!id || !en) continue;
    const termId = `fa:${id}`;
    if (seenTerms.has(termId)) continue;
    seenTerms.add(termId);

    const resolved = resolveAppearanceAtlasCategory(entry.category);
    if (!resolved.known) unmappedCategories.add(entry.category);
    const zh = entry.name?.trim() || en;
    terms.push({
      id: termId,
      category: resolved.field,
      subcategory: entry.dimension?.trim() || resolved.field,
      en,
      zh,
      series: APPEARANCE_ATLAS_SERIES,
      source: APPEARANCE_ATLAS_SOURCE,
      domain: appearanceAtlasDomain(entry.category),
    });

    const reserved = new Set([normalizeEntityKey(en), normalizeEntityKey(zh)]);
    const seenAliases = new Set<string>();
    for (const raw of entry.aliases ?? []) {
      const alias = raw.trim();
      if (!alias) continue;
      const key = normalizeEntityKey(alias);
      if (!key || reserved.has(key) || seenAliases.has(key)) continue;
      seenAliases.add(key);
      aliases.push({ termId, alias, kind: "curated", origin: "curated" });
    }

    const visual = entry.visual;
    const board = visual ? boards.get(visual.board) : undefined;
    const crop = visual?.crop;
    if (visual && board && crop && validCrop(crop, board.width, board.height)) {
      visuals.push({
        termId,
        boardId: board.id,
        cropX: crop.x,
        cropY: crop.y,
        cropWidth: crop.width,
        cropHeight: crop.height,
        label: visual.label ?? null,
      });
    }
  }

  return {
    terms,
    aliases,
    visuals,
    unmappedCategories: [...unmappedCategories].sort(),
  };
}