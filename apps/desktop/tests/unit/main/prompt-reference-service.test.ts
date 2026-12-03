import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PromptReferenceDB, migratePromptReference } from "@prompthub/db";
import DatabaseAdapter from "../../../src/main/database/sqlite";
import {
  commitReferenceImport,
  commitReferenceLibrary,
  previewReferenceLibrary,
} from "../../../src/main/services/prompt-reference-service";

let root: string;
let rawDb: DatabaseAdapter.Database;
let references: PromptReferenceDB;

function write(relativePath: string, content: string | Buffer): void {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-reference-"));
  rawDb = new DatabaseAdapter(":memory:");
  migratePromptReference(rawDb);
  references = new PromptReferenceDB(rawDb);
});

afterEach(() => {
  rawDb.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("director color card import", () => {
  function seedDirector(): void {
    write(
      "01_黑色悬疑与冷调惊悚/001_Test_测试导演/assets/color_palettes/palette.json",
      JSON.stringify({
        director: {
          id: "001",
          name_en: "Test Director",
          name_zh: "测试导演",
          category: "01_黑色悬疑与冷调惊悚",
          nationality: "中国",
          active_years: "2000-至今",
        },
        palette: {
          primary: [
            { hex: "#112233" },
            { hex: "#445566" },
            { hex: "not-a-color" },
          ],
        },
      }),
    );
    write(
      "01_黑色悬疑与冷调惊悚/001_Test_测试导演/assets/references/reference_director_manifest.json",
      JSON.stringify({
        director: { zh: "测试导演", en: "Test Director" },
        style_profile: {
          definition: "低饱和冷调，硬光切分空间。",
          lighting: "侧逆硬光",
          framing: "对称固定机位",
          grading: "去饱和冷灰",
          avoid: ["暖色滤镜"],
        },
      }),
    );
    write(
      "01_黑色悬疑与冷调惊悚/001_Test_测试导演/assets/color_palettes/palette_main.png",
      Buffer.from("png"),
    );
    write(
      "01_黑色悬疑与冷调惊悚/001_Test_测试导演/色卡主文档.md",
      "# 测试导演\n\n> 备用简介\n",
    );
    // A folder without palette.json must be reported as skipped.
    write("01_黑色悬疑与冷调惊悚/002_NoPalette_缺色卡/色卡主文档.md", "# 缺色卡\n");
  }

  it("reads palette metadata, style profile and a thumbnail", () => {
    seedDirector();
    const preview = previewReferenceLibrary(root);

    expect(preview.items).toHaveLength(1);
    expect(preview.skipped).toHaveLength(1);
    expect(preview.skipped[0].path).toContain("缺色卡");
    const [item] = preview.items;
    expect(item).toMatchObject({
      nameZh: "测试导演",
      nameEn: "Test Director",
      category: "黑色悬疑与冷调惊悚",
      nationality: "中国",
      era: "2000-至今",
      summary: "低饱和冷调，硬光切分空间。",
      palette: ["#112233", "#445566"],
      style: {
        lighting: "侧逆硬光",
        framing: "对称固定机位",
        grading: "去饱和冷灰",
        avoid: ["暖色滤镜"],
      },
    });
    expect(item.thumbnailPath).toContain("palette_main.png");
    expect(preview.categories).toEqual([{ name: "黑色悬疑与冷调惊悚", count: 1 }]);
  });

  it("falls back to the main document when the manifest is missing", () => {
    write(
      "01_黑色悬疑与冷调惊悚/003_NoManifest_无清单/assets/color_palettes/palette.json",
      JSON.stringify({
        director: { name_zh: "无清单导演", category: "01_黑色悬疑与冷调惊悚" },
        palette: { primary: [{ hex: "#010203" }] },
      }),
    );
    write(
      "01_黑色悬疑与冷调惊悚/003_NoManifest_无清单/色卡主文档.md",
      [
        "# 无清单导演",
        "> **分类**：01 黑色悬疑",
        "",
        "## 一、核心风格一句话",
        "",
        "> 冷白与深黑对切，空间像手术室。",
        "",
        "## 二、色板构成",
        "",
        "### 光影特征",
        "- **主光方向**：顶光",
        "- **对比度**：高",
        "",
        "### 构图与运镜",
        "固定机位 · 对称构图",
        "",
        "### 色彩与光影",
        "冷白 · 深黑 · 低饱和",
      ].join("\n"),
    );

    const preview = previewReferenceLibrary(root);
    const item = preview.items.find((entry) => entry.nameZh === "无清单导演");
    expect(item).toMatchObject({
      summary: "冷白与深黑对切，空间像手术室。",
      palette: ["#010203"],
      style: {
        framing: "固定机位 · 对称构图",
      },
    });
    expect(item?.style.lighting).toContain("顶光");
    expect(item?.style.lighting).toContain("冷白 · 深黑 · 低饱和");
    expect(item?.style.grading).toContain("高");
  });

  it("prefers a designed tone card over a flat palette strip", () => {
    write(
      "01_黑色悬疑与冷调惊悚/004_Thumb_缩略图/assets/color_palettes/palette.json",
      JSON.stringify({
        director: { id: "004", name_zh: "缩略图导演", category: "01_黑色悬疑与冷调惊悚" },
        palette: { primary: [{ hex: "#123456" }] },
      }),
    );
    write(
      "01_黑色悬疑与冷调惊悚/004_Thumb_缩略图/色卡主文档.md",
      "# 缩略图导演\n> 冷调缩略图测试\n",
    );
    write(
      "01_黑色悬疑与冷调惊悚/004_Thumb_缩略图/assets/color_palettes/palette_main.png",
      Buffer.alloc(10),
    );
    write(
      "01_黑色悬疑与冷调惊悚/004_Thumb_缩略图/assets/color_palettes/影调色卡.png",
      Buffer.alloc(200),
    );

    const preview = previewReferenceLibrary(root);
    const item = preview.items.find((entry) => entry.nameZh === "缩略图导演");
    expect(item?.thumbnailPath).toContain("影调色卡.png");
  });

  it("parses weighted composition and tone sections from the main document", () => {
    write(
      "04_极简冷构/005_Weighted_权重卡/assets/color_palettes/palette.json",
      JSON.stringify({
        director: { id: "005", name_zh: "权重卡导演", category: "04_极简冷构" },
        palette: { primary: [{ hex: "#7d8a8f" }] },
      }),
    );
    write(
      "04_极简冷构/005_Weighted_权重卡/色卡主文档.md",
      [
        "# 权重卡导演",
        "> 雾灰长镜头与边境冷调。",
        "### 光影特征",
        "- **主光**：阴散射光",
        "- **高光色偏**：雾气弥漫",
        "- **阴影色偏**：黄昏微光",
        "- **对比度**：中高对比",
        "- **整体色调**：冷调",
        "### 构图运镜（按权重排序）",
        "1. 超长镜头",
        "2. 横向移动",
        "3. 废墟构图",
        "### 色彩光影（按权重排序）",
        "1. 雾灰蓝调",
        "2. 希腊冷光",
      ].join("\n"),
    );

    const preview = previewReferenceLibrary(root);
    const item = preview.items.find((entry) => entry.nameZh === "权重卡导演");
    expect(item?.style.lighting).toContain("阴散射光");
    expect(item?.style.lighting).toContain("雾灰蓝调");
    expect(item?.style.framing).toContain("超长镜头");
    expect(item?.style.framing).toContain("废墟构图");
    expect(item?.style.grading).toContain("雾气弥漫");
    expect(item?.style.grading).toContain("中高对比");
    expect(item?.style.grading).toContain("冷调");
  });

  it("commits only a fresh scan of the chosen root", () => {
    seedDirector();

    const result = commitReferenceLibrary(references, root);

    expect(result.itemIds).toHaveLength(1);
    expect(references.list()).toHaveLength(1);
    expect(references.list()[0].sourcePath.startsWith(root)).toBe(true);
  });

  it("commits metadata and replaces the same source on re-import", () => {
    seedDirector();
    const preview = previewReferenceLibrary(root);
    const first = commitReferenceImport(references, preview);
    expect(first.itemIds).toHaveLength(1);
    expect(references.list()[0].palette).toEqual(["#112233", "#445566"]);

    const second = commitReferenceImport(references, preview);
    expect(second.itemIds).toHaveLength(1);
    expect(references.list()).toHaveLength(1);
    expect(references.list()[0].id).toBe(second.itemIds[0]);
  });
});

describe("director identity in the color card library", () => {
  let secondRoot: string;

  function writeIn(target: string, relativePath: string, content: string | Buffer): void {
    const file = path.join(target, relativePath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  function writeCard(
    directory: string,
    director: Record<string, unknown>,
    summary: string,
    options: { target?: string; palette?: unknown; thumbnail?: string } = {},
  ): void {
    const target = options.target ?? root;
    writeIn(
      target,
      `${directory}/assets/color_palettes/palette.json`,
      JSON.stringify({
        director: {
          name_zh: "测试导演",
          category: "01_黑色悬疑与冷调惊悚",
          ...director,
        },
        palette: options.palette ?? { primary: [{ hex: "#112233" }] },
      }),
    );
    writeIn(
      target,
      `${directory}/assets/references/reference_director_manifest.json`,
      JSON.stringify({
        director: { zh: "测试导演" },
        style_profile: { definition: summary },
      }),
    );
    if (options.thumbnail) {
      writeIn(target, `${directory}/assets/color_palettes/${options.thumbnail}`, Buffer.from("png"));
    }
  }

  beforeEach(() => {
    secondRoot = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-reference-b-"));
  });

  afterEach(() => {
    fs.rmSync(secondRoot, { recursive: true, force: true });
  });

  it("reads the director id declared by the source card", () => {
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。");
    const preview = previewReferenceLibrary(root);
    expect(preview.items).toHaveLength(1);
    expect(preview.items[0].directorId).toBe("001");
    expect(preview.conflicts).toEqual([]);
  });

  it("reports a card without a director id instead of guessing one", () => {
    writeCard("01_黑色悬疑与冷调惊悚/002_NoId_无编号", {}, "冷调。");
    const preview = previewReferenceLibrary(root);
    expect(preview.items).toHaveLength(1);
    expect(preview.items[0].directorId).toBeUndefined();
    expect(preview.conflicts).toEqual([
      { path: expect.stringContaining("无编号"), reason: "missing-director-id" },
    ]);
  });

  it("merges one director found in two roots into a single card", () => {
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。");
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。", {
      target: secondRoot,
    });

    const preview = previewReferenceLibrary([root, secondRoot]);
    expect(preview.items).toHaveLength(1);
    expect(preview.items[0].directorId).toBe("001");
    expect(preview.items[0].sourcePaths).toHaveLength(2);
    expect(preview.conflicts).toEqual([]);
  });

  it("reports a director whose content differs between the roots", () => {
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。");
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "暖调。", {
      target: secondRoot,
    });

    const preview = previewReferenceLibrary([root, secondRoot]);
    expect(preview.items).toHaveLength(1);
    expect(preview.conflicts).toEqual([
      {
        path: expect.stringContaining(secondRoot),
        reason: "divergent-director-content",
        directorId: "001",
      },
    ]);
  });

  it("treats a formatting-only difference as the same content", () => {
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。");
    // The same card written with another key order and line endings.
    writeIn(
      secondRoot,
      "01_黑色悬疑与冷调惊悚/001_Test_测试导演/assets/color_palettes/palette.json",
      JSON.stringify(
        {
          palette: { primary: [{ hex: "#112233" }] },
          director: {
            category: "01_黑色悬疑与冷调惊悚",
            name_zh: "测试导演",
            id: "001",
          },
        },
        null,
        2,
      ).replace(/\n/g, "\r\n"),
    );
    writeIn(
      secondRoot,
      "01_黑色悬疑与冷调惊悚/001_Test_测试导演/assets/references/reference_director_manifest.json",
      JSON.stringify({
        style_profile: { definition: "冷调。" },
        director: { zh: "测试导演" },
      }),
    );

    const preview = previewReferenceLibrary([root, secondRoot]);
    expect(preview.conflicts).toEqual([]);
    expect(preview.items).toHaveLength(1);
  });

  it("picks the thumbnail by the fixed priority across the roots", () => {
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。", {
      thumbnail: "影调色卡.png",
    });
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。", {
      target: secondRoot,
      thumbnail: "palette_main.png",
    });

    const preview = previewReferenceLibrary([root, secondRoot]);
    expect(preview.items).toHaveLength(1);
    expect(preview.items[0].thumbnailPath).toContain("palette_main.png");
  });

  it("reads the alternate director-manifest.json spelling", () => {
    const directory = "01_黑色悬疑与冷调惊悚/006_Alt_备用清单";
    writeCard(directory, { id: "006" }, "标准清单简介。");
    fs.rmSync(
      path.join(root, directory, "assets/references/reference_director_manifest.json"),
    );
    writeIn(
      root,
      `${directory}/assets/references/director-manifest.json`,
      JSON.stringify({
        director: { zh: "测试导演" },
        style_profile: { definition: "备用清单简介。", lighting: "窗边散射光" },
      }),
    );

    const preview = previewReferenceLibrary(root);
    const item = preview.items.find((entry) => entry.directorId === "006");
    expect(item?.summary).toBe("备用清单简介。");
    expect(item?.style.lighting).toBe("窗边散射光");
  });

  it("keeps the record id when only the new root is scanned", () => {
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。", {
      target: secondRoot,
    });
    commitReferenceImport(references, previewReferenceLibrary(secondRoot));
    const stored = references.list()[0];

    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。");
    commitReferenceImport(references, previewReferenceLibrary(root));

    const rows = references.list();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(stored.id);
    expect(rows[0].createdAt).toBe(stored.createdAt);
    expect(rows[0].sourcePath).toContain(root);
  });

  it("stores the managed thumbnail returned by the encoder", () => {
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。", {
      thumbnail: "palette_main.png",
    });
    const managed = path.join(root, "managed", "thumb.jpg");
    fs.mkdirSync(path.dirname(managed), { recursive: true });
    fs.writeFileSync(managed, Buffer.from("jpg"));
    const encoded: string[] = [];

    commitReferenceImport(references, previewReferenceLibrary(root), {
      materializeThumbnail: (item) => {
        encoded.push(item.thumbnailPath ?? "");
        return managed;
      },
    });

    expect(encoded).toHaveLength(1);
    expect(encoded[0]).toContain("palette_main.png");
    expect(references.list()[0].thumbnailPath).toBe(managed);
  });

  it("falls back to the scanned image when the encoder declines", () => {
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。", {
      thumbnail: "palette_main.png",
    });

    commitReferenceImport(references, previewReferenceLibrary(root), {
      materializeThumbnail: () => undefined,
    });

    expect(references.list()[0].thumbnailPath).toContain("palette_main.png");
  });

  it("keeps the record id and creation time across a same-source re-import", () => {
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。");
    const first = commitReferenceImport(references, previewReferenceLibrary(root));
    const stored = references.list()[0];
    expect(first.itemIds).toEqual([stored.id]);

    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "暖调，改写后的简介。");
    const second = commitReferenceImport(references, previewReferenceLibrary(root));
    const updated = references.list()[0];
    expect(second.itemIds).toEqual([stored.id]);
    expect(updated.id).toBe(stored.id);
    expect(updated.createdAt).toBe(stored.createdAt);
    expect(updated.summary).toBe("暖调，改写后的简介。");
    expect(updated.sourceHash).not.toBe(stored.sourceHash);
    expect(updated.updatedAt).toBeGreaterThanOrEqual(stored.updatedAt);
  });

  it("leaves other directors untouched and keeps saved selections resolvable", () => {
    writeCard("01_黑色悬疑与冷调惊悚/001_First_第一位", { id: "001" }, "冷调。");
    writeCard("01_黑色悬疑与冷调惊悚/002_Second_第二位", { id: "002" }, "暖调。");
    commitReferenceImport(references, previewReferenceLibrary(root));
    const [first, second] = references.list();
    const savedSelection = first.id;

    writeCard("01_黑色悬疑与冷调惊悚/001_First_第一位", { id: "001" }, "冷调，改写。");
    commitReferenceImport(references, previewReferenceLibrary(root));

    const rows = references.list();
    expect(rows).toHaveLength(2);
    const updatedFirst = rows.find((row) => row.id === savedSelection);
    expect(updatedFirst).toBeDefined();
    expect(updatedFirst?.summary).toBe("冷调，改写。");
    expect(rows.find((row) => row.id === second.id)?.createdAt).toBe(second.createdAt);
    expect(rows.find((row) => row.id === second.id)?.summary).toBe(second.summary);
    // A selection stored in the workspace still resolves to the same record.
    expect(references.get(savedSelection)?.id).toBe(savedSelection);
  });

  it("keeps the record id when the card is later imported from another source", () => {
    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。", {
      target: secondRoot,
    });
    const first = commitReferenceImport(references, previewReferenceLibrary(secondRoot));
    const stored = references.list()[0];
    expect(first.itemIds).toEqual([stored.id]);

    writeCard("01_黑色悬疑与冷调惊悚/001_Test_测试导演", { id: "001" }, "冷调。");
    const second = commitReferenceImport(references, previewReferenceLibrary([root, secondRoot]));
    const rows = references.list();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(stored.id);
    expect(rows[0].createdAt).toBe(stored.createdAt);
    expect(rows[0].sourcePath).toContain(root);
  });
});