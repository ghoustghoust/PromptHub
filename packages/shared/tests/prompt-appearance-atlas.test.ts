import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  APPEARANCE_ATLAS_SERIES,
  APPEARANCE_ATLAS_SOURCE,
  appearanceAtlasDomain,
  buildAppearanceAtlasImport,
  mapAppearanceAtlasCategory,
  resolveAppearanceAtlasCategory,
} from "@prompthub/shared/utils/prompt-appearance-atlas";
import type { AppearanceAtlasDataset } from "@prompthub/shared/types";

describe("appearance atlas category mapping", () => {
  it("maps representative atlas categories onto picker fields", () => {
    assert.equal(mapAppearanceAtlasCategory("hair_cut"), "hair");
    assert.equal(mapAppearanceAtlasCategory("anime_face_types"), "face");
    assert.equal(mapAppearanceAtlasCategory("face_hands"), "expression");
    assert.equal(mapAppearanceAtlasCategory("anthro_species"), "body");
    assert.equal(mapAppearanceAtlasCategory("photo_poses"), "pose");
    assert.equal(mapAppearanceAtlasCategory("fashion_outfits"), "clothing");
    assert.equal(mapAppearanceAtlasCategory("watch"), "character");
    assert.equal(mapAppearanceAtlasCategory("earrings"), "accessory");
    assert.equal(mapAppearanceAtlasCategory("scene_campus"), "environment");
    assert.equal(mapAppearanceAtlasCategory("camera_heights"), "camera");
    assert.equal(mapAppearanceAtlasCategory("portrait_lighting"), "lighting");
    assert.equal(mapAppearanceAtlasCategory("art_watercolor"), "style");
    assert.equal(mapAppearanceAtlasCategory("comic_panel_effects"), "effect");
  });

  it("keeps unknown categories visible through the character fallback", () => {
    const resolved = resolveAppearanceAtlasCategory("not-a-real-category");
    assert.deepEqual(resolved, { field: "character", known: false });
  });

  it("marks anime, real and 3d source categories", () => {
    assert.equal(appearanceAtlasDomain("anime_face_types"), "anime");
    assert.equal(appearanceAtlasDomain("art_photography"), "real");
    assert.equal(appearanceAtlasDomain("art_craft_3d"), "3d");
    assert.equal(appearanceAtlasDomain("hair_cut"), "shared");
  });
});

function dataset(): AppearanceAtlasDataset {
  return {
    boards: [
      { id: "faces", imageFile: "faces.png", width: 100, height: 100, columns: 2, rows: 2 },
      { id: "outfits", imageFile: "outfits.png", width: 100, height: 100, columns: 1, rows: 1 },
    ],
    entries: [
      {
        id: "AF001",
        category: "anime_face_types",
        dimension: "角色设计参考",
        name: "圆润日常动画脸",
        en: "soft round everyday anime face",
        aliases: ["京阿尼脸", "soft round everyday anime face", "京阿尼脸"],
        visual: { board: "faces", label: "AF001", crop: { x: 0, y: 0, width: 50, height: 50 } },
      },
      {
        id: "TO001",
        category: "tops",
        dimension: "常用上装",
        name: "圆领T恤",
        en: "crew-neck T-shirt",
        visual: { board: "outfits", label: "TO001", crop: { x: 90, y: 90, width: 20, height: 20 } },
      },
      {
        id: "ZZ999",
        category: "brand_new_family",
        dimension: "未知",
        name: "未知外观",
        en: "unknown appearance",
        visual: { board: "missing", label: null, crop: { x: 0, y: 0, width: 10, height: 10 } },
      },
    ],
  };
}

describe("appearance atlas import rows", () => {
  it("builds terms, aliases and visuals with stable identities", () => {
    const result = buildAppearanceAtlasImport(dataset());
    assert.equal(result.terms.length, 3);
    assert.deepEqual(result.terms[0], {
      id: "fa:AF001",
      category: "face",
      subcategory: "角色设计参考",
      en: "soft round everyday anime face",
      zh: "圆润日常动画脸",
      series: APPEARANCE_ATLAS_SERIES,
      source: APPEARANCE_ATLAS_SOURCE,
      domain: "anime",
    });
    assert.deepEqual(result.aliases, [
      { termId: "fa:AF001", alias: "京阿尼脸", kind: "curated", origin: "curated" },
    ]);
    assert.deepEqual(result.visuals.map((visual) => visual.termId), ["fa:AF001"]);
  });

  it("drops crops that fall outside the declared board", () => {
    const result = buildAppearanceAtlasImport(dataset());
    assert.equal(result.visuals.length, 1);
  });

  it("reports unmapped categories and falls back to character", () => {
    const result = buildAppearanceAtlasImport(dataset());
    assert.deepEqual(result.unmappedCategories, ["brand_new_family"]);
    assert.equal(result.terms.find((term) => term.id === "fa:ZZ999")?.category, "character");
  });

  it("skips duplicate entry ids and empty prompts", () => {
    const input = dataset();
    input.entries.push({ ...input.entries[0], en: "" });
    input.entries.push({ ...input.entries[0] });
    const result = buildAppearanceAtlasImport(input);
    assert.equal(result.terms.filter((term) => term.id === "fa:AF001").length, 1);
  });
});