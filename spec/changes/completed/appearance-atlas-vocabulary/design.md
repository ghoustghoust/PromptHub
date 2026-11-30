# 外观图鉴词条与参考图接入设计

## Product

Shared

受影响产品：Shared（词库/DB/共享类型）、Desktop（选材台 IPC 与界面）。CLI/Web 不改界面，但复用同一词库与绑定表。

## 状态

- 状态：completed（实现、隔离验收与正式库导入完成）
- 确认日期：2026-11-30
- 数据来源：`https://gladosai.github.io/female-appearance-atlas/`（GladosAI/female-appearance-atlas，内容版本 80.0）
- 本地统一位置：`prompt/library/female-appearance-atlas/`

## 目标

把外观图鉴的 7,389 条带图词条接入选材台：

- 词条可搜索、按字段/子类筛选、选中后按现有规则写入提示词。
- 每条词条显示对应参考缩略图；图片只作视觉参考，不进入提示词、不作为参考图发送给模型。
- 不把整库图片送入模型，不做无目标勾选。

## 数据与许可边界

- 图鉴代码 MIT；图片、编辑内容、AI 配图、提示词文本为 **CC BY-NC 4.0（仅非商业）**。
- 数据与图片只落本机 `/prompt/`（已 gitignore），不打包、不进仓库、不默认云同步。
- 与 014 四库一致：索引保存分类、图板、裁剪和来源关系；源文件保持原位。
- 许可文件随数据一起移动到统一位置，保留来源与审核记录。
- 若未来需要商业分发，必须改用自己生成的图或取得额外授权；本次不做。

## 统一本地位置

```text
prompt/library/female-appearance-atlas/
├── data/
│   └── atlas.json          # 词条 + 图板 + 裁剪（由提取脚本生成）
├── images/                 # 746 个图板（PNG，含 126 个 -v2 版本）
├── source/                 # 权利与来源记录（来自原图鉴包）
├── docs/                   # 权利审核说明（来自原图鉴包）
├── CONTENT-LICENSE
├── LICENSE
├── LICENSE-SCOPE.md
├── NOTICE.md
└── THIRD_PARTY_NOTICES.md
```

- 现有 `prompt/new/female-appearance-atlas-images/female-appearance-atlas/` 整体移动到上述位置；旧父目录确认空后移除。
- 不复制 1.5GB 图片；同盘移动。
- 图片根目录通过设置项解析，默认按以下顺序：已保存设置 → `prompt/library/female-appearance-atlas/images` → 旧路径（迁移兼容，只读探测）。
- `data/atlas.json` 只由提取脚本写入；应用运行时不访问网站。

## 词条导入

来源 `female-appearance-atlas`，可重复导入且不重复：

- `id`: `fa:<图鉴ID>`（如 `fa:AF001`）
- `en`: 英文提示词（图鉴 `en`）
- `zh`: 中文名（图鉴 `name`）
- `subcategory`: 中文维度（图鉴 `dimension`）
- `series`: `appearance-atlas`（界面显示“外观图鉴”，由 `orchestrator.seriesNames.appearanceAtlas` 翻译）
- `source`: `female-appearance-atlas`
- `domain`: `anime_face_types`、`art_animation`、`art_comics`、`game_*` 等归 `anime`；`art_photography` 归 `real`；`art_craft_3d` 归 `3d`；其余 `shared`
- `validation_status`: `unvalidated`
- 图鉴 `aliases` 写入 `term_aliases`：`kind=curated`、`origin=curated`

### 字段映射

图鉴 213 个分类映射到现有选材台字段。规则优先，显式覆盖表兜底；未命中的分类归入 `character`，并在导入日志列出，保证不丢词条。

| 字段 | 分类 |
| --- | --- |
| hair | `hair_cut`、`hair_bangs`、`hair_surface`、`hair_tie`、`hair_states`、`hair_combinations`、`hair_details`、`hair_with_accessories`、`cosplay_wigs` |
| face | `face`、`features`、`eyes`、`skin`、`skin_details`、`nose_ear_teeth`、`lips`、`face_views`、`face_augments`、`face_overlays`、`lip_makeup`、`eyeshadow`、`eyeliner`、`eye_makeup`、`body_art` |
| expression | `expression`、`face_emotions`、`face_states`、`mouth_actions`、`face_hands` |
| body | `body`、`feet`、`hands`、`nails`、`leg_shapes`、`hybrid_body_forms`、`prosthetic_styling`、`anthro_levels`、`anthro_heads`、`anthro_parts`、`anthro_species`、`quadruped_forms`、`liquid_humanoids` |
| pose | `pose`、`photo_poses`、`flexibility_poses`、`cosplay_presentation`、`covered_body_views` |
| clothing | 所有服装/鞋袜/泳装/内衣/睡衣/制服/礼服/传统/幻想/历史/舞台/角色服装分类，含 `construction`、`materials`、`hosiery`、`footwear`、`swimwear`、`underwear`、`sleepwear`、`wedding_attire`、`bridal_gowns`、`armor` 等 |
| accessory | `accessories`、`hair_accessories`、`hats`、`bags`、`gloves`、`jewelry`、`earrings`、`studs`、`pendants`、`bracelets`、`bead_bracelets`、`anklets`、`watches`、`rings`、`belts`、`leg_straps`、`neck_collars`、`brooches`、`scarves_neckerchiefs`、`ribbons`、`insignia_badges`、`cords_tassels`、`masks`、`eyewear`、`headphones`、`gear`、`cosplay_accessories`、`cosplay_headgear`、`cosplay_build` |
| character | `persona_looks`、`female_life_stages`、`fashion_history`、`cosplay_looks`、`identity_*`、`mythic_personifications`、未命中分类 |
| style | `style`、`palettes`、`print_styles`、`art_*` |
| environment | `scene_*` |
| camera | `camera_movement`、`camera_directions`、`camera_heights`、`camera_optics_time`、`lens_perspective`、`depth_focus` |
| composition | `shot_sizes`、`camera_composition`、`narrative_shots`、`editing_language`、`storyboard_drafts`、`film_keyframes` |
| lighting | `portrait_lighting` |
| effect | `comic_panel_effects`、`liquid_stained_outfits` 以外的特效类 |

映射实现放在共享纯函数中，导入脚本与测试共用；不把 213 条分类硬编码进 React 组件。

## 存储

SQLite 仍是结构化真源；图片留在本机目录。

```sql
CREATE TABLE IF NOT EXISTS visual_boards (
  id TEXT PRIMARY KEY,
  image_file TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  columns INTEGER,
  rows INTEGER,
  source TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS term_visuals (
  term_id TEXT PRIMARY KEY REFERENCES prompt_terms(id) ON DELETE CASCADE,
  board_id TEXT NOT NULL REFERENCES visual_boards(id) ON DELETE CASCADE,
  crop_x INTEGER NOT NULL,
  crop_y INTEGER NOT NULL,
  crop_width INTEGER NOT NULL,
  crop_height INTEGER NOT NULL,
  label TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_term_visuals_board ON term_visuals(board_id);
```

- 新表加入 `PROMPT_VOCAB_SCHEMA`；`CREATE ... IF NOT EXISTS` 同时覆盖新装与已有数据库。
- 重建导入：先按 `source` 删除旧词条（别名、绑定随外键级联），再删除该来源的 `visual_boards`，随后重新插入。
- 回滚：删除该来源的 `prompt_terms` 即可移除词条、别名和绑定；不动其他词库、用户选择或图片文件。
- 图片文件缺失或损坏不回滚词条；缩略图返回空，词条仍可用。

## 缩略图服务

- 新 IPC：`prompt:visual:thumbnail`，入参 `termId`。
- 主进程按 `term_visuals → visual_boards → 图片根目录` 解析文件；只接受数据库中的文件名，校验 `basename` 与根目录包含关系，防止路径穿越。
- `nativeImage` 裁剪 `crop` 区域并缩放到约 96px 宽，返回小 JPEG data URL；LRU 缓存（约 600 条）。
- 文件缺失、解码失败或根目录不存在时返回 `null`，不抛错、不影响选词。
- 图片只用于展示；不进入提示词、参考图槽位或模型输入。

## 选材台界面

- 词条行左侧显示 40×40 圆角缩略图；仅在词条有绑定且图片可用时出现。
- 缩略图按需加载：词条挂载后请求，渲染层并发限制 4，模块级缓存；失败静默隐藏。
- 通过 `series=appearance-atlas` 选择图鉴词条时，同时附带 `source=female-appearance-atlas` 过滤，避免仅按 series 过滤时混入 `series IS NULL` 的其他词条。界面把该 series 显示为“外观图鉴”。
- 不新增无目标的全库图片勾选；不把整库图片送入模型。

## 验收

- 统一位置存在 `data/atlas.json`、746 个图板；JSON 中 7,389 条词条，图板宽高与本地 PNG 一致。
- 导入后 `prompt_terms` 新增 7,389 条、`term_visuals` 7,389 条、别名按图鉴数据写入；重复导入不增加行。
- 选材台按“外观图鉴”系列（`series=appearance-atlas`）能看到图鉴词条与缩略图；选中词条只写入英文提示词。
- 图板缺失时词条仍可选择，缩略图隐藏。
- 测试覆盖：分类映射、词条/别名/绑定构建、DB 迁移与级联、搜索/浏览返回 `hasVisual`、路径安全与裁剪几何、词条行有图/无图渲染。
- 真实数据在隔离数据库副本上导入并核对计数；不改正式库。

## 实施记录（2026-11-30）

- 数据已统一到 `prompt/library/female-appearance-atlas/`；746 个图板全部命中本地 PNG，无需下载，其中 126 个为 `-vN` 版本并按宽高校验。
- 提取结果：7,389 条词条、7,389 条图板裁剪、746 个图板、27,195 条别名；213 个分类全部映射到现有字段，未命中列表为空。
- 隔离数据库导入：总词条 98,466；图鉴词条 7,389；连续导入两次，词条、绑定、图板和别名计数不变。
- 缩略图：Electron `nativeImage` 对 AF001、`-v2` 图板和 `face.png` 实际裁剪并输出 96px JPEG；路径安全与越界裁剪有单测。
- 类型检查：shared、db、desktop、desktop tests 通过；lint 与文件行数检查通过。
- 真实窗口（隔离 profile，复制正式库后导入）：系列“外观图鉴”下 120 个词条、60 个缩略图实际渲染为 JPEG data URL；截图见 `C:\Users\ghous\AppData\Local\Temp\ph-atlas-e2e\result.png`。
- 迁移修复：`migratePromptVocabSchema` 现在会为旧词库创建 `visual_boards` / `term_visuals`，并补了旧库回归测试。
- 正式库导入：导入前备份为 `%APPDATA%/PromptHub/data/prompthub.db.bak-20261130-atlas`；导入后总词条 98,514，图鉴 7,389，绑定 7,389，图板 746，别名 36,656；提示词与版本表未变化。

## 范围外

- 完整复刻图鉴浏览面（图板网格、点格子选词）。
- 用生图工作台为无图词条生成自己的参考图。
- 自定义图片根目录选择界面、云同步、打包分发。