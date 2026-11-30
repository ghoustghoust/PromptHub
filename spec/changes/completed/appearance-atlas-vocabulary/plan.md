# 外观图鉴词条与缩略图实施计划

## Product

Shared

## Status

completed

## 目标

把外观图鉴数据统一到 `prompt/library/female-appearance-atlas/`，导入 7,389 条带图词条，并在选材台显示参考缩略图。

## 权威需求

[design.md](./design.md)

## 实施状态

- Task 1–6 已完成；正式库已备份并导入。
- 746 个图板已在本地，提取脚本未触发下载；126 个 `-vN` 图板按宽高匹配。
- 隔离库导入与重复导入计数已核对；类型检查、lint、目标单测、真实窗口缩略图验收通过。
- 正式库导入后：总词条 98,514，图鉴词条 7,389，绑定 7,389，图板 746；备份 `prompthub.db.bak-20261130-atlas`。

## 约束

- 图鉴图片与文本为 CC BY-NC 4.0：只落本机 `/prompt/`，不提交、不打包、不默认云同步。
- 图片只作展示，不进入提示词、参考图或模型输入。
- 选材台仍只写文本；不恢复无目标的全库图片勾选。
- 图片根目录不硬编码文件名，不从渲染层传任意路径。
- 先写回归测试再实现；每个任务结束运行对应测试。

## 任务

### Task 1：统一本地位置并提取数据

**Files**
- Move: `prompt/new/female-appearance-atlas-images/female-appearance-atlas/` → `prompt/library/female-appearance-atlas/`
- Create: `prompt/library/female-appearance-atlas/data/atlas.json`（脚本生成）
- Create: `scripts/fetch-female-appearance-atlas.ts`
- Modify: `package.json`（加 `sharp` devDependency 与 `atlas:fetch` 脚本）

**Steps**
1. 确认目标目录不存在或为空；同盘移动整个图鉴目录，保留许可、来源、图片。
2. 确认旧父目录为空后移除；在新位置创建 `data/`。
3. 安装 `sharp`（仅导入工具使用）：`pnpm add -D sharp -w`。
4. 实现提取脚本：
   - 读取站点首页，匹配 `assets/runtime-<hash>.js`。
   - 下载运行时 JS，解析 `window.ATLAS_WEB` 的平衡花括号 JSON。
   - 写入 `data/atlas.json`：`meta`、`boards`（id、image 文件名、宽高、行列）、`entries`（id、category、dimension、name、en、description、aliases、visual.board、visual.label、visual.crop）。
   - 图板解析：`images/<stem>.png` 精确匹配；否则匹配 `<stem>-vN.png`；否则下载站点 `images/<stem>.webp`，用 sharp 转为 PNG 写入 `images/<stem>.png`，并校验宽高等于图板声明值。
   - 幂等：已存在且尺寸正确的 PNG 跳过；数据文件每次重写。
   - 输出覆盖率：图板总数、已有、下载、失败；词条总数与有图词条数。
5. 运行：`pnpm atlas:fetch`。
6. 验收：746 个图板全部可用，7,389 条词条中 7,389 条有图；`atlas.json` 可解析。

### Task 2：共享映射与词条构建

**Files**
- Create: `packages/shared/types/prompt-appearance-atlas.ts`
- Create: `packages/shared/utils/prompt-appearance-atlas.ts`
- Create: `packages/shared/tests/prompt-appearance-atlas.test.ts`
- Modify: `packages/shared/types/index.ts`、`packages/shared/utils/index.ts`（如使用 barrel 导出）

**Interfaces**
```ts
export interface AppearanceAtlasEntry {
  id: string;
  category: string;
  dimension: string;
  name: string;
  en: string;
  description?: string;
  aliases?: string[];
  visual?: { board: string; label?: string; crop: { x: number; y: number; width: number; height: number } };
}
export interface AppearanceAtlasBoard {
  id: string;
  imageFile: string;
  width: number;
  height: number;
  columns?: number;
  rows?: number;
}
export interface AppearanceAtlasDataset {
  entries: AppearanceAtlasEntry[];
  boards: AppearanceAtlasBoard[];
}
export interface AppearanceAtlasTermRow {
  id: string;               // fa:<entry.id>
  category: string;
  subcategory: string;      // dimension
  en: string;
  zh: string;
  series: string;           // appearance-atlas
  source: string;           // female-appearance-atlas
  domain: "shared" | "anime" | "real" | "3d";
}
export interface AppearanceAtlasVisualRow {
  termId: string;
  boardId: string;
  cropX: number; cropY: number; cropWidth: number; cropHeight: number;
  label: string | null;
}
export function buildAppearanceAtlasImport(dataset: AppearanceAtlasDataset): {
  terms: AppearanceAtlasTermRow[];
  aliases: Array<{ termId: string; alias: string; kind: "curated"; origin: "curated" }>;
  visuals: AppearanceAtlasVisualRow[];
  unmappedCategories: string[];
};
export function mapAppearanceAtlasCategory(category: string): string;
```
- 映射规则与显式覆盖按 design.md；未命中归 `character` 并收集。
- 构建时过滤空 `en`、重复 id、裁剪越界（宽高 ≤0 或非整数）。
- 测试：脸/发/服装/配饰/姿势/表情/环境/镜头各一例；未命中回退；别名与绑定；越界裁剪被丢弃。

### Task 3：DB 表、绑定与查询

**Files**
- Modify: `packages/db/src/prompt-vocab-schema.ts`（新表与索引）
- Modify: `packages/db/src/prompt-vocab.ts`（新方法、搜索/浏览返回 visual）
- Modify: `packages/shared/types/prompt-orchestrator.ts`（`PromptVocabularySearchItem.visual?`；搜索/浏览输入加 `source?`）
- Modify: `packages/db/tests/prompt-vocab*.test.ts`（新增测试）

**Interfaces**
```ts
// PromptVocabularySearchItem
visual?: { boardId: string; label: string | null } | null;

// PromptVocabDB
upsertVisualBoard(row: { id: string; imageFile: string; width: number; height: number; columns?: number|null; rows?: number|null; source: string }): void;
upsertTermVisual(row: AppearanceAtlasVisualRow): void;
deleteVisualsBySource(source: string): void;
getTermVisual(termId: string): {
  termId: string; boardId: string; imageFile: string;
  boardWidth: number; boardHeight: number;
  cropX: number; cropY: number; cropWidth: number; cropHeight: number;
  label: string | null;
} | null;
```
- 搜索/浏览/解析 SQL 使用 `LEFT JOIN term_visuals v ON v.term_id = prompt_terms.id`，返回 `v.board_id`、`v.label`；计数查询不 join。
- `source` 过滤加入 `buildVocabularyFilter` 与 `searchTerms`。
- 测试：新库创建两表；重复 upsert 不增行；级联删除；browse/search/resolve 返回 visual；source 过滤生效；旧库迁移后表存在。

### Task 4：导入脚本

**Files**
- Modify: `scripts/import-vocabulary.ts`

**Steps**
1. 常量 `ATLAS_DATA = prompt/library/female-appearance-atlas/data/atlas.json`。
2. `fromFemaleAppearanceAtlas()` 读取 JSON，调用共享构建器；数据文件不存在时返回空并打印提示。
3. purge 列表加入 `female-appearance-atlas`；purge 后调用 `deleteVisualsBySource`。
4. 插入 terms；按 400 条分批 `addTermAliases`；分批 `upsertVisualBoard` / `upsertTermVisual`。
5. 输出新增/跳过计数、未命中分类列表、有图词条数。
6. 在隔离 DB 副本运行导入，核对 7,389 条与重复导入幂等。

### Task 5：缩略图 IPC、preload 与选材台

**Files**
- Modify: `packages/shared/constants/ipc-channels.ts`（`PROMPT_VISUAL_THUMBNAIL: "prompt:visual:thumbnail"`）
- Create: `apps/desktop/src/main/services/prompt-visual-crop.ts`（纯几何/路径安全）
- Create: `apps/desktop/src/main/ipc/prompt-visual.ipc.ts`
- Modify: `apps/desktop/src/main/ipc/index.ts`
- Create: `apps/desktop/src/preload/api/prompt-visual.ts`
- Modify: `apps/desktop/src/preload/index.ts`
- Create: `apps/desktop/src/renderer/components/prompt/useTermThumbnail.ts`
- Modify: `apps/desktop/src/renderer/components/prompt/PromptTermChip.tsx`
- Create: `apps/desktop/tests/unit/prompt-visual-crop.test.ts`
- Create/Modify: `apps/desktop/tests/unit/prompt-term-chip.test.tsx`

**Steps**
1. 纯函数：`isPathInside(root, file)`、`clampCrop(crop, board)`；测试路径穿越与越界裁剪。
2. IPC：解析根目录（设置 → 统一位置 → 旧路径），按 termId 查绑定，`nativeImage` 裁剪 + 缩放 96px + JPEG 70，LRU 600，返回 data URL 或 null。
3. preload：`promptVisual.thumbnail(termId)`。
4. 渲染层 hook：可见时请求，并发 4，缓存 + in-flight 去重，失败 null。
5. `PromptTermChip`：有 `term.visual` 时左侧显示 40×40 图片，`alt=""`、`aria-hidden`；无图保持原布局。
6. 测试：有图渲染 img、无图不渲染、失败隐藏。

### Task 6：验证与收口

1. `pnpm test:run`（相关包/桌面单测）。
2. `pnpm lint`、类型检查/构建（按项目脚本）。
3. 隔离数据库导入核对：词条 7,389、绑定 7,389、别名数量、重复导入不增。
4. 真实窗口检查（隔离 profile）：系列“外观图鉴”（appearance-atlas）可见缩略图，选中只写英文提示词。
5. 更新 `design.md` 状态与验证结果；必要时补 `implementation.md`。
6. 提交前遵循提交规则；不在未授权时提交。