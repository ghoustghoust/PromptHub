# 工具审查修复计划（P0/P1）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让内置工具契约与真实能力一致，修掉陈旧语料链接，把版面对齐提升到 MOSS 16px 硬约束，并让 200 张参考色卡与词表/语料进入可复现的用户路径。

**Architecture:** 先修数据与契约事实（状态语义、链接一致性），再修版面算法（像素空间吸附）与 UI 质量；最后做分发（参考目录随包 + 首启种子）与自服务导入（词表/语料）。不新增模型工具执行器；工具调用化另立计划。

**Tech Stack:** TypeScript, Vitest, Playwright, SQLite (`@prompthub/db`), Electron main/renderer, sharp (build scripts only), i18next (7 locales).

**Spec:**
- `spec/changes/active/prompt-orchestrator-assistant/design.md`（内置工具契约、参考库）
- `spec/changes/active/prompt-orchestrator-assistant/short-term-direction.md` 1.3（工具移植判断）
- `spec/changes/active/prompt-orchestrator-assistant/implementation.md` 5.57–5.59（现状）
- 本计划的审查依据：2026-12-01 工具系统性 review（独立 reviewer + 主代理核验）

## Global Constraints

- 不得自动 commit；每个“提交点”仅在用户明确同意后执行。
- 所有用户可见文案进入 7 个 locale：`en, zh, zh-TW, ja, fr, de, es`。
- TypeScript strict；禁止 `any`；导出函数显式返回类型；`as` 仅用于边界并注明原因。
- 真实库变更前先整库备份（`VACUUM INTO` 到 `%TEMP%/prompthub-<task>-<ts>/prompthub.db`），并记录核验计数。
- 不执行 Skill 内 Python；移植只写 TypeScript。
- 新文件默认 <1000 行；单文件硬上限 2000 行；改动后跑 `pnpm lint:file-size`。
- 测试优先：先写失败测试，再实现；不以 mock 调用或静态检查代替真实行为。

## 决策与默认（执行前需用户确认）

| 编号 | 决策 | 推荐默认 | 备选 |
| --- | --- | --- | --- |
| D1 | 工具契约如何“不假” | **建内置工具注册表 + 主进程执行器；UI 按工具 id 调用**；`status=available` 仅表示存在 handler 且有真实消费者；`lexicon.search`/`corpus.search` 因与现有 Quick 工具语义不同，保持 planned | 仅加 surface 字段做状态诚实（不解决可执行性） |
| D2 | 对齐语义 | 默认 16px 像素网格，保留绘制顺序，不自动重排背景；UI 可选 16/32 | 自动背景→前景重排（会改变用户绘制顺序，需二次确认） |
| D3 | 数据分发 | 随包 200 张参考目录 + 2.6MB 缩略图并首启种子；语料 81MB / 词表 46MB 不随包，改为应用内导入 + 语料导入后自动建链 | 随包压缩语料/词表（安装包显著增大） |

以下任务按推荐默认编写；若改选备选，相关任务替换为对应方案。

## 现状与基线

- HEAD：`205f6913`；工作区另有未提交的第 4 块改动（版面工具/UI/manifest/测试/文档），**执行前不要丢弃**。
- 已确认事实：
  - manifest 9 个工具 id 无运行时消费者；Quick 的工具循环只认 `resolve_vocabulary` / `search_vocabulary`（`packages/core/src/prompt-vocabulary-tools.ts:35`）。
  - `linkPromptCorpusTerms` 对零匹配 source 不清理旧链接（`packages/core/src/prompt-corpus-term-links.ts:163`）。
  - 对齐固定 grid 8（`PromptMossLayoutCanvas.tsx:150`），不保证 16px；Python 原工具以 `GRID=16` 为硬约束（`prompt/skills/prompt-craft/scripts/align_bboxes.py:37`）。
  - 参考卡只在本机真实库；内置资源 56 个文件，无语料/色卡种子；缩略图 200 张共 2.6MB。
  - 便携 `prompt-corpus.spec.ts:175` 已覆盖词条→例句；真实库 live spec 依赖 `%APPDATA%` 且默认跳过。

---

## 执行顺序与依赖

1. Task 2（陈旧链接，独立）→ 2. Task 3（16px 对齐核心 + UI 网格；此阶段 UI 仍可直接调用，Task 1 再迁移）→ 3. Task 1（注册表/执行器 + UI 按 id 迁移）→ 4. Task 4（诊断/i18n/e2e）→ 5. Task 5a/5b/5c（随包与种子）→ 6. Task 6（应用内导入）→ 7. Task 7（清理）。
   Task 1 的 `layout.align` handler 依赖 Task 3 的 `gridPx` 签名，所以先做 Task 3 核心。

## Phase 1：契约与数据一致性（P0）

### Task 1：内置工具注册表与执行器（P0）

**Files:**
- Create: `apps/desktop/src/main/services/builtin-tool-service.ts`
- Create: `apps/desktop/src/main/ipc/builtin-tool.ipc.ts`
- Modify: `apps/desktop/src/main/ipc/index.ts`（注册 IPC）
- Modify: `apps/desktop/src/preload/index.ts`、`apps/desktop/src/preload/api/builtin-tool.ts`
- Modify: `packages/shared/constants/ipc-channels.ts`
- Modify: `packages/shared/types/builtin-content.ts`（run 请求/结果类型）
- Modify: `scripts/prepare-builtin-resources.mjs`、`apps/desktop/resources/builtin/manifest.json`
- Modify: `apps/desktop/src/renderer/components/prompt/PromptMossLayoutCanvas.tsx`
- Modify: `apps/desktop/src/renderer/components/prompt/PromptOrchestratorPickerWorkspace.tsx`
- Modify/remove: `prompt:corpus:term-examples` IPC（改由 dispatcher 提供）
- Test: `apps/desktop/tests/unit/main/builtin-tool-service.test.ts`
- Test: `apps/desktop/tests/e2e/orchestrator-layout-canvas-ui.spec.ts`、`prompt-corpus.spec.ts`

**Interfaces:**
- Produces（shared）：

```ts
export interface BuiltinToolRunRequest { id: string; input: unknown }
export type BuiltinToolRunResult =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: "UNKNOWN_TOOL" | "INVALID_INPUT" | "TOOL_FAILED"; message: string } };
```

- Produces（main）：`runBuiltinTool(id: string, input: unknown): BuiltinToolRunResult`。
- 注册表 handler：`corpus.examples`、`moss.lint`、`layout.align`、`layout.preview`。
- 状态约定：`available` = 有 handler 且至少一个真实消费者；`planned` = 仅声明。

- [ ] **Step 1: 写失败测试（schema 校验 + 注册表）**

```ts
it("rejects unknown tools and inputs outside the declared schema", () => {
  const registry = createBuiltinToolRegistry({ corpus: fakeCorpus() });
  expect(registry.run("image.probe", {}).ok).toBe(false);
  expect(registry.run("corpus.examples", { limit: 5 }).ok).toBe(false);
  expect(registry.run("corpus.examples", { termId: "t1", limit: 99 }).ok).toBe(false);
  expect(registry.run("corpus.examples", { termId: "t1", limit: 5 })).toMatchObject({ ok: true });
});

it("dispatches layout lint/align/preview through the same registry", () => {
  const registry = createBuiltinToolRegistry({ corpus: fakeCorpus() });
  const draft = { version: 1, canvas: { width: 1024, height: 1024 }, boxes: [validBox()] };
  expect(registry.run("moss.lint", { draft }).ok).toBe(true);
  expect(registry.run("layout.align", { draft, gridPx: 16 }).ok).toBe(true);
  expect(registry.run("layout.preview", { draft }).ok).toBe(true);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `cd apps/desktop && pnpm exec vitest run --project unit tests/unit/main/builtin-tool-service.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 schema 校验与注册表**

`builtin-tool-service.ts`：

```ts
type ToolHandler = (input: unknown) => unknown;

export function createBuiltinToolRegistry(deps: { corpus: PromptCorpusDB }) {
  const tools = new Map<string, { schema: Record<string, unknown>; handler: ToolHandler }>();
  tools.set("corpus.examples", {
    schema: { type: "object", additionalProperties: false, required: ["termId"],
      properties: { termId: { type: "string" }, limit: { type: "number", minimum: 1, maximum: 20 } } },
    handler: (input) => {
      const { termId, limit } = input as { termId: string; limit?: number };
      return deps.corpus.examplesForTerm(termId, limit ?? 5);
    },
  });
  // moss.lint / layout.align / layout.preview 使用 core 纯函数，输入先过 mossLayoutValidationError
  return {
    run(id: string, input: unknown): BuiltinToolRunResult {
      const tool = tools.get(id);
      if (!tool) return { ok: false, error: { code: "UNKNOWN_TOOL", message: `Unknown built-in tool: ${id}` } };
      const invalid = validateToolInput(tool.schema, input);
      if (invalid) return { ok: false, error: { code: "INVALID_INPUT", message: `${id}: ${invalid}` } };
      try {
        return { ok: true, data: tool.handler(input) };
      } catch (error) {
        return { ok: false, error: { code: "TOOL_FAILED", message: error instanceof Error ? error.message : String(error) } };
      }
    },
  };
}
```

`validateToolInput` 支持本仓实际用到的子集：`type`（object/string/number/boolean/array）、`required`、`additionalProperties:false`、`properties`、`minimum`/`maximum`。未知关键字忽略，但在测试中固定。

`layout.align` schema 使用 `gridPx`：整数 16–256（Task 3 同步）。

- [ ] **Step 4: IPC 与 preload**

- 新通道 `builtin:tool:run`；handler 校验请求形状后调用 `runBuiltinTool`，返回 `BuiltinToolRunResult`。
- preload：`window.api.builtinTool.run({ id, input })`。

- [ ] **Step 5: 迁移 UI 到工具 id**

- `PromptMossLayoutCanvas`：删除 `@prompthub/core/prompt-moss-layout-tools` 导入；检查/对齐/预览改为：

```ts
const reply = await window.api.builtinTool.run({ id: "moss.lint", input: { draft: currentDraft() } });
if (!reply.ok) { setToolNote(t("orchestrator.layout.toolFailed")); return; }
setDiagnostics(reply.data as PromptMossLayoutDiagnosticsResult);
```

对齐/预览同法；对齐成功后用返回 draft 调 `editor.setBoxes`。
- `PromptOrchestratorPickerWorkspace`：`termExamples` 改为 `builtinTool.run({ id: "corpus.examples", input: { termId, limit: 5 } })`。
- 移除 `PROMPT_CORPUS_TERM_EXAMPLES` 通道、preload 方法与服务分支；更新引用测试。

- [ ] **Step 6: manifest 状态与同步测试**

- `moss.lint`、`layout.align`、`layout.preview`、`corpus.examples` → `available`；`lexicon.search`、`corpus.search`、三个 image 工具保持 `planned`。
- 新增测试：读取 manifest，断言 `available` 集合与注册表 id 集合完全一致；`planned` 不在注册表。

- [ ] **Step 7: 通过**

Run: `cd apps/desktop && pnpm exec vitest run --project unit tests/unit/main/builtin-tool-service.test.ts tests/unit/services/builtin-content-service.test.ts tests/unit/services/prompt-corpus-service.test.ts`
Run: `cd apps/desktop && pnpm build && pnpm exec playwright test tests/e2e/orchestrator-layout-canvas-ui.spec.ts tests/e2e/prompt-corpus.spec.ts`
Expected: PASS。

- [ ] **Step 8: 文档**

`design.md`：`available` = handler + 消费者；`planned` = 仅声明。注明 Quick 现有 `resolve_vocabulary/search_vocabulary` 暂不与 manifest id 合并，后续模型工具计划处理。

- [ ] **Step 9: 提交点（需用户同意）**

`feat(builtin): dispatch built-in tools through a validated registry`

### Task 2：清理陈旧语料链接

**Files:**
- Modify: `packages/core/src/prompt-corpus-term-links.ts`
- Test: `packages/core/tests/prompt-corpus-term-links.test.ts`
- Re-run: `scripts/link-prompt-craft-corpus.ts`（真实库，先备份）

**Interfaces:**
- `linkPromptCorpusTerms(db)` 对所有 source 调用 `replaceTermLinks`，零匹配 source 写入空数组。

- [ ] **Step 1: 写失败测试**

```ts
it("removes links when a source stops matching", () => {
  const { db, corpus } = seedLinkedCorpus();
  expect(corpus.examplesForTerm("term-backlight")).toHaveLength(1);
  db.prepare("UPDATE prompt_corpus_entries SET positive = 'portrait only' WHERE id = 'entry-1'").run();
  const result = linkPromptCorpusTerms(db);
  expect(corpus.examplesForTerm("term-backlight")).toHaveLength(0);
  expect(result.sources.find((s) => s.sourceId === "source-a")?.links).toBe(0);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `cd packages/core && pnpm exec vitest run tests/prompt-corpus-term-links.test.ts`
Expected: FAIL（旧链接仍在）。

- [ ] **Step 3: 实现**

```ts
for (const [sourceId, count] of sourceEntries) {
  if (bySource.has(sourceId)) continue;
  const inserted = corpus.replaceTermLinks(sourceId, []);
  sources.push({ sourceId, entries: count, linkedEntries: 0, links: inserted });
}
```

- [ ] **Step 4: 通过并回归**

Run: `cd packages/core && pnpm exec vitest run tests/prompt-corpus-term-links.test.ts tests/prompt-corpus.test.ts`
Expected: PASS。

- [ ] **Step 5: 真实库修正（先备份）**

```bash
# 备份
node -e "const {DatabaseSync}=require('node:sqlite');const p=process.env.APPDATA+'/PromptHub/data/prompthub.db';const d=new DatabaseSync(p,{readOnly:true});d.exec(`VACUUM INTO '${process.argv[1]}'`);d.close()" "$TEMP/prompthub-links-$(date +%Y%m%d-%H%M%S).db"
# 重建
cd apps/desktop && pnpm exec tsx ../../scripts/link-prompt-craft-corpus.ts
```

核验：`prompt_corpus_term_links` 总数、零匹配 source 的链接数、`backlighting` 例句数（应为 135）。

- [ ] **Step 6: 提交点（需用户同意）**

`fix(corpus): drop stale term links when a source no longer matches`

---

## Phase 2：版面算法与 UI 质量（P1）

### Task 3：16px 像素网格对齐

**Files:**
- Modify: `packages/core/src/prompt-moss-layout-tools.ts`
- Modify: `packages/shared/types/prompt-moss-layout.ts`（`PromptMossLayoutAlignment` 增加 `maxShiftPx`）
- Modify: `apps/desktop/src/renderer/components/prompt/PromptMossLayoutCanvas.tsx`（grid 选择 16/32）
- Modify: `scripts/prepare-builtin-resources.mjs`（`layout.align` 输入 schema：`gridPx` 整数 16–256）
- Modify: `apps/desktop/resources/builtin/manifest.json`（重新生成）
- Test: `packages/core/tests/prompt-moss-layout-tools.test.ts`
- Test: `apps/desktop/tests/e2e/orchestrator-layout-canvas-ui.spec.ts`

**Interfaces:**
- Produces: `alignMossLayoutBoxes(draft, gridPx = 16): PromptMossLayoutAlignment`；`maxShiftPx: number`。
- 保持：caption/text/character/needsReview 与绘制顺序。

- [ ] **Step 1: 写失败测试（像素倍数）**

```ts
it("snaps edges to 16px multiples in compiled space", () => {
  const draft = draft([box("a", [3, 5, 203, 407])], 1024, 1024);
  const result = alignMossLayoutBoxes(draft, 16);
  const compiled = compileMossLayout(result.draft, "layout");
  for (const value of compiled.modelPrompt.items[0].bbox) {
    expect(Math.abs(value % 16)).toBe(0);
  }
  expect(result.maxShiftPx).toBeGreaterThan(0);
});
```

再加 1344×768 用例，防止浮点 floor/ceil 误差。

- [ ] **Step 2: 运行确认失败**

Run: `cd packages/core && pnpm exec vitest run tests/prompt-moss-layout-tools.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现像素吸附**

```ts
function snapEdgePx(value: number, extent: number, gridPx: number): number {
  const px = (value / 1000) * extent;
  return (Math.round(px / gridPx) * gridPx / extent) * 1000;
}
```

- 每轴使用对应 extent（x→width, y→height）。
- 边缘对齐候选也在像素空间，容差 `gridPx / 2`。
- 最小尺寸 `16px`，换算为 `(16 / extent) * 1000`。
- 删除 `ALIGN_MARGIN=12` 的特殊吸附；0/1000 由网格自然吸附。
- `maxShiftPx` = 所有 `from→to` 的最大像素位移。
- 若编译出现 ±1 像素误差，修改 `centeredPixel` 为 `Math.floor(scaled + 1e-6)` / `Math.ceil(scaled - 1e-6)`，并补编译测试。

- [ ] **Step 4: UI 网格选择**

在画布工具区加：

```tsx
<Select
  value={String(alignGrid)}
  options={[{ value: "16", label: "16px" }, { value: "32", label: "32px" }]}
  onChange={(value) => setAlignGrid(Number(value))}
  ariaLabel={t("orchestrator.layout.alignGrid")}
  data-testid="layout-align-grid"
  presentation="compact"
/>
```

对齐通过 `alignMossLayoutBoxes(currentDraft(), alignGrid)`；Task 3 阶段保持直接调用，Task 1 再把 UI 迁到 `window.api.builtinTool.run({ id: "layout.align", ... })`；提示显示数量与 `maxShiftPx`。
7 语言增加 `alignGrid` 与 `alignShift`。

- [ ] **Step 5: 通过**

Run: `cd packages/core && pnpm exec vitest run tests/prompt-moss-layout-tools.test.ts`
Run: `cd apps/desktop && pnpm build && pnpm exec playwright test tests/e2e/orchestrator-layout-canvas-ui.spec.ts`
Expected: PASS；e2e 断言对齐后编译坐标全为 16 倍数（可在页面读取 `layout-tool-note` 与预览）。

- [ ] **Step 6: 文档边界**

在 `implementation.md` 5.59 补一句：对齐按像素 16px 吸附；保留绘制顺序，不自动重排背景（与 Python 原工具的差异）。

- [ ] **Step 7: 提交点（需用户同意）**

`feat(layout): snap alignment to the 16px MOSS grid`

---

### Task 4：诊断细节、错误文案与 e2e 断言

**Files:**
- Modify: `packages/core/src/prompt-moss-layout-tools.ts`（结构诊断带 `details.detail`）
- Modify: `apps/desktop/src/renderer/components/prompt/PromptMossLayoutCanvas.tsx`
- Modify: 7 个 locale 文件
- Modify: `apps/desktop/tests/e2e/orchestrator-layout-canvas-ui.spec.ts`

- [ ] **Step 1: 失败测试（结构细节）**

```ts
const result = diagnoseMossLayout({ version: 1, canvas: { width: 1000, height: 1024 }, boxes: [] });
expect(result.diagnostics[0].details).toMatchObject({ detail: expect.stringContaining("multiples of 16") });
```

- [ ] **Step 2: 实现**

```ts
diagnostics: [{ severity: "error", code: "structure", message: structural, details: { detail: structural } }]
```

locale `issues.structure` 改为 `"The layout is structurally invalid: {{detail}}"`（7 语言）。

- [ ] **Step 3: 本地化工具错误**

`runLayoutAlign` / `openLayoutPreview` 的 catch 改为：

```ts
console.error("Layout tool failed", error);
setToolNote(t("orchestrator.layout.toolFailed"));
```

新增 `toolFailed` 7 语言。

- [ ] **Step 4: 强化 e2e**

- 断言 `diagnosticText` 含 `"Box 1 has no visual description."`；
- 点击第一条诊断，断言对应框体被选中（`layout-box-caption` 可见且标题为 Box）；
- 对齐后断言 `layout-diagnostics-panel` 消失、`layout-tool-note` 匹配 `/Aligned \d+ boxes/`；
- 预览断言 `layout-preview-image` 的 `naturalWidth > 0`。

- [ ] **Step 5: 通过**

Run: `cd apps/desktop && pnpm exec playwright test tests/e2e/orchestrator-layout-canvas-ui.spec.ts`
Run: `cd apps/desktop && pnpm exec vitest run --project unit tests/unit/components/renderer-i18n-smoke.test.tsx`
Expected: PASS。

- [ ] **Step 6: 提交点（需用户同意）**

`fix(layout): surface diagnostic detail and localize tool errors`

---

## Phase 3：分发与自服务数据（P1）

### Task 5a：生成随包参考目录

**Files:**
- Create: `scripts/prepare-builtin-references.ts`（用 tsx 运行，复用导入服务的预览逻辑）
- Create: `scripts/builtin-reference-catalog.ts`（catalog 类型与 `version` 契约，纯函数，供生成器与测试共用）
- Create: `apps/desktop/resources/builtin/references/catalog.json`（生成物）
- Create: `apps/desktop/resources/builtin/references/thumbs/*.jpg`（生成物，约 2.6MB）
- Modify: `package.json`（`builtin:prepare` 只生成 manifest；新增 `builtin:references` 显式重建参考 catalog 与缩略图）

- [ ] **Step 1: 脚本实现**

```js
import { previewReferenceLibrary } from "../apps/desktop/src/main/services/prompt-reference-service.ts";
import { catalogVersion, readThumbnailDigests } from "./builtin-reference-catalog.ts";
import sharp from "sharp";

const preview = previewReferenceLibrary("prompt/references/director-style");
const entries = [];
for (const item of preview.items) {
  const fileName = `${item.directorId}.jpg`;
  await sharp(item.thumbnailPath).rotate().resize({ width: 320, withoutEnlargement: true }).jpeg({ quality: 72 }).toFile(path.join(thumbsDir, fileName));
  entries.push({
    id: `builtin-ref-${item.directorId}`,
    directorId: item.directorId,
    nameZh: item.nameZh,
    nameEn: item.nameEn ?? null,
    category: item.category,
    nationality: item.nationality ?? null,
    era: item.era ?? null,
    summary: item.summary,
    palette: item.palette,
    style: item.style,
    thumbnail: `references/thumbs/${fileName}`,
    sourceHash: item.sourceHash,
  });
}
entries.sort(byId);
const thumbnails = readThumbnailDigests(thumbsDir, entries.map((entry) => path.basename(entry.thumbnail)));
fs.writeFileSync(catalogPath, JSON.stringify({ version: catalogVersion(entries, thumbnails), entries }, null, 2) + "\n");
```

契约说明：

- `version` 是 `sha256:` 内容哈希，输入为 `{ entries, thumbnails: [[name, sha256], ...] }`；`entries` 按 `id`、`thumbnails` 按文件名排序，不含时间戳或主机路径。缩略图字节进入版本，源图重新编码后即使卡片字段不变，版本也会改变，避免 Task 5b 跳过必要的重播种。
- 缩略图文件名为 `<directorId>.jpg`；不复用 `referenceThumbnailPath()`（其文件名含绝对路径与 mtime，克隆后不可复现），该 helper 仍用于用户自有源图。
- 生成器只写入 `apps/desktop/resources/builtin` 内的路径，写前逐项校验目标未越出该根。

- [ ] **Step 2: 生成并核验**

Root scripts：

```json
"builtin:prepare": "node scripts/prepare-builtin-resources.mjs",
"builtin:references": "pnpm --filter @prompthub/desktop exec tsx ../../scripts/prepare-builtin-references.ts"
```

Run: `pnpm builtin:references`（仅维护者本机，且存在 `prompt/` 源树）
Expected: `catalog.json` 200 条；`thumbs` 200 张；目录总大小 ≤5MB；重复运行版本与文件字节不变。

`builtin:prepare` 只生成 manifest，供 `electron:dev/build` 链使用；参考目录与缩略图是已提交的发布产物，构建直接打包 `apps/desktop/resources/builtin/references`，不再重新编码，因此干净克隆（无 `prompt/`）可正常构建，构建也不会改写已提交字节。`builtin:references` 是唯一再生成入口，源树缺失时以非零退出码明确失败；`assertReferenceSourceRoot` 守护该显式路径，单测覆盖缺失目录与同名文件两种情形。

- [ ] **Step 3: 提交点（需用户同意）**

`chore(builtin): generate the 200-card reference catalog`

---

### Task 5b：首启种子（幂等、稳定 id）

**Files:**
- Create: `apps/desktop/src/main/services/builtin-reference-service.ts`
- Create: `packages/shared/types/builtin-reference.ts`（catalog 条目类型）
- Modify: `packages/shared/types/builtin-content.ts`（`BuiltinContentKind = "skill" | "reference"`）
- Modify: `packages/shared/utils/builtin-content.ts`（kind 校验）
- Modify: `apps/desktop/src/main/index.ts`（启动顺序，失败不阻塞）
- Test: `apps/desktop/tests/unit/main/builtin-reference-service.test.ts`

**Interfaces:**
- `seedBuiltinReferences(db, { resourcesPath, imagesDir, installedAt }): { inserted: number; updated: number; removed: number; skippedEntries: number; skipped: boolean; errors: string[] }`；`inserted` 只计新建行，`updated` 计就地刷新的内置行，`skippedEntries` 计因 id 被其他来源占用而未处理的目录条目。
- 参考记录 id 固定为 `builtin-ref-<directorId>`；复制 `references/thumbs/<directorId>.jpg`，`thumbnailPath` 存相对 images 目录的 `references/<directorId>.jpg`（不改名、不重新编码）。
- 安装记录复用 `builtin_content_installs`：`key="references:director-style"`，`kind="reference"`，`version=catalogVersion`（`sha256:` 内容哈希，已覆盖缩略图字节），`sourceHash`/`targetHash` 用 catalog hash，`packId=null`；表无 CHECK 约束，无需迁移。
- catalog 条目的 `nameEn`/`nationality`/`era` 可能为 `null`，种子按可空处理。
- 用户库优先：`prompt_reference_items` 非空且没有任何 `builtin:director-style/` 行时（升级前已导入 200 张导演色卡的真实用户库），整轮跳过播种，不删除、不改写任何用户行，只把当前 catalog 版本写入安装记录；后续启动即使 catalog 版本变化也保持跳过，只更新安装记录版本。启动日志只记录聚合数量（行数、catalog 条目数、版本）与错误分类（errno），不记录卡片名称、`references/<id>.jpg` 文件名或用户路径；清理失败按数量与错误码聚合记录。

- [ ] **Step 1: 写失败测试**

```ts
it("copies thumbnails and seeds stable ids once", () => {
  const first = seedBuiltinReferences(db, { resourcesPath, imagesDir });
  expect(first.inserted).toBe(3);
  const rows = new PromptReferenceDB(db).list();
  expect(rows.map((r) => r.id)).toEqual(["builtin-ref-1", "builtin-ref-2", "builtin-ref-3"]);
  expect(rows.every((r) => !path.isAbsolute(r.thumbnailPath!))).toBe(true);
  const second = seedBuiltinReferences(db, { resourcesPath, imagesDir });
  expect(second).toMatchObject({ inserted: 0, skipped: true });
});
```

- [ ] **Step 2: 实现与启动接线**

- 读取 catalog；用户库优先规则命中（表非空且无内置行）时整轮跳过并只写安装记录；否则 `version`（`sha256:` 内容哈希，含缩略图字节）与安装记录一致则跳过；
- 复制 `references/thumbs/<directorId>.jpg` 到 `imagesDir/references`，文件名保持不变；
- `PromptReferenceDB.saveItems` 写入（sourcePath 用 `builtin:director-style/<directorId>`；sourceHash 用 catalog hash）；已存在但 sourcePath 不同的同名 id 行属于用户数据，不删除，跳过该目录条目并计入 `skippedEntries`；
- 清理目录外旧缩略图时，只删除与内置行文件名匹配且不再被任何剩余行引用的文件；
- 启动顺序：`seedBuiltinContent(...)` 之后调用；异常只记录日志，不阻塞窗口。

- [ ] **Step 3: 测试通过**

Run: `cd apps/desktop && pnpm exec vitest run --project unit tests/unit/main/builtin-reference-service.test.ts tests/unit/main/prompt-reference-service.test.ts`
Expected: PASS。

- [ ] **Step 4: 提交点（需用户同意）**

`feat(reference): seed the bundled catalog on first run`

---

### Task 5c：新装 e2e

**Files:**
- Create: `apps/desktop/tests/e2e/builtin-reference-seed.spec.ts`
- Modify: `apps/desktop/tests/e2e/session-reference-library-ui.spec.ts`（如需复用 helper）

- [ ] **Step 1: 测试**

```ts
test("a fresh profile starts with 200 built-in cards", async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-builtin-ref-"));
  const { app, page } = await launchPromptHub(null, { userDataDir: profile });
  await setAppLanguage(page, "en");
  await page.getByTestId("session-open-materials").click();
  await page.getByTestId("session-material-tab-references").click();
  await expect(page.locator('[data-testid^="reference-card-"]')).toHaveCount(200, { timeout: 60_000 });
  await expect.poll(async () => page.locator('[data-testid^="reference-card-"] img').evaluateAll((imgs) => imgs.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length)).toBe(200);
  await closePromptHub(app, profile);
});
```

- [ ] **Step 2: 重启幂等**

再启动同一 profile，断言仍 200 且 DB 无重复（可在 close 前用 `node:sqlite` 读 profile 库计数）。

- [ ] **Step 3: 通过**

Run: `cd apps/desktop && PROMPTHUB_REFERENCE_UI=1 pnpm exec playwright test tests/e2e/builtin-reference-seed.spec.ts`
Expected: PASS。

- [ ] **Step 4: 提交点（需用户同意）**

`test(reference): cover first-run seeding and restart`

---

### Task 6：应用内词表/语料导入与自动建链

**Files:**
- Modify: `packages/core/src/prompt-corpus-term-links.ts`（导出/复用）
- Modify: `apps/desktop/src/main/services/prompt-corpus-service.ts`（导入后自动建链）
- Modify: `apps/desktop/src/main/ipc/prompt-corpus.ipc.ts`
- Modify: `packages/shared/constants/ipc-channels.ts`、`types/prompt-corpus.ts`
- Modify: `apps/desktop/src/preload/api/prompt-corpus.ts`
- Modify: `apps/desktop/src/renderer/components/prompt/PromptTermPicker.tsx`（空态“导入词表”）
- Modify: `useSessionMaterials`/相关 hook（如需）
- Test: `apps/desktop/tests/unit/main/prompt-corpus-service.test.ts`
- i18n: 7 locales

**Interfaces:**
- `importCorpusFolder` 返回 `{ ...importResult, link: CorpusTermLinkResult }`；导入与建链同一事务/顺序执行。
- 新增 `prompt:vocab:import-lexicon`（folderPath）调用 core `importPromptCraftLexicon`。

- [ ] **Step 1: 失败测试（导入后自动建链）**

```ts
it("links imported corpus entries to existing terms", async () => {
  const result = importCorpusFolder(corpus, fixtureFolder);
  expect(result.link.linkedEntries).toBeGreaterThan(0);
  expect(corpus.examplesForTerm("term-backlight").length).toBeGreaterThan(0);
});
```

- [ ] **Step 2: 实现**

- `prompt-corpus-service.ts` 导入提交后调用 `linkPromptCorpusTerms(db)`；建链失败向上抛 IPC 错误，已导入条目保留，重跑建链幂等且安全（不静默失败）。
- 词表导入 IPC：选择文件夹 → 校验 `lexicon/index.json` → `importPromptCraftLexicon` → 返回 counts；UI 在词条搜索空态提供按钮。

- [ ] **Step 3: 通过**

Run: `cd apps/desktop && pnpm exec vitest run --project unit tests/unit/main/prompt-corpus-service.test.ts`
Run: `cd apps/desktop && pnpm typecheck && pnpm build`
Expected: PASS。

- [ ] **Step 4: 缺失数据提示**

词条空态与语料空态增加“导入词表 / 导入语料”引导；7 语言。

- [ ] **Step 5: 提交点（需用户同意）**

`feat(corpus): link imported sources and expose in-app imports`

---

## Phase 4：清理与小项（P2）

### Task 7：去重与契约文档

**Files:**
- Modify: `packages/core/src/prompt-moss-layout.ts`、`prompt-moss-layout-tools.ts`
- Modify: `apps/desktop/src/main/services/prompt-reference-service.ts:431`
- Test: `packages/core/tests/prompt-moss-layout-tools.test.ts`

- [ ] **Step 1: 提取模型标签 helper**

```ts
export function mossModelLabel(box: Pick<PromptMossLayoutBox, "label" | "character">): PromptMossLayoutModelLabel {
  return box.label === "text" ? "text" : box.character === true ? "character" : "object";
}
```

`compileBox` 与 `previewMossLayout` 共用；补一条 `character: true` 与 `character` 缺省的预览测试。

- [ ] **Step 2: 文档与未用字段**

- `ReferenceImportOptions.materializeThumbnail` 注释改为“relative to the images dir”。
- `PromptMossLayoutReferenceMetrics` 标注“reserved for image probe; no production caller yet”（或删除直到 probe）。
- 预览 box 字段保留为工具输出 API，不再声称 UI 使用。

- [ ] **Step 3: manifest 同步检查**

给 `prepare-builtin-resources.mjs` 增加 `--check`：只生成内容并比较 `entries`（忽略 `generatedAt`）；npm script `check:builtin`；在 `spec:test` 或 CI 后端调用（不阻塞本地构建）。

- [ ] **Step 4: 通过**

Run: `cd packages/core && pnpm exec vitest run tests/prompt-moss-layout-tools.test.ts tests/prompt-moss-layout.test.ts`
Run: `node scripts/prepare-builtin-resources.mjs --check`
Expected: PASS。

- [ ] **Step 5: 提交点（需用户同意）**

`refactor(layout): share model label mapping and document reserved APIs`

---

## 验证矩阵（每阶段结束）

| 检查 | 命令 |
| --- | --- |
| 类型 | `pnpm --filter @prompthub/desktop typecheck`、`pnpm typecheck:tests` |
| 单测 | `pnpm --filter @prompthub/core test -- --run <files>`、`pnpm --filter @prompthub/desktop test:unit -- <files>`、`builtin-tool-service` 定向测试 |
| 文件行数 | `pnpm lint:file-size` |
| 契约同步 | manifest `available` 集合 = 注册表 id 集合（单测）；`pnpm builtin:check`（entries 与已提交 manifest 一致） |
| Lint | 改动文件 ESLint |
| 构建 | `pnpm --filter @prompthub/desktop build` |
| 参考 e2e | `PROMPTHUB_REFERENCE_UI=1 playwright test tests/e2e/builtin-reference-seed.spec.ts tests/e2e/session-reference-library-ui.spec.ts` |
| 版面 e2e | `playwright test tests/e2e/orchestrator-layout-canvas-ui.spec.ts` |
| 语料 | `PROMPTHUB_CORPUS_EXAMPLES_LIVE=1 playwright test tests/e2e/prompt-corpus-examples-live.spec.ts` + 便携 `prompt-corpus.spec.ts` |
| Spec | `pnpm spec:test` |

## 回滚与恢复

- 真实库每次改动前 `VACUUM INTO` 备份；链接重建可用脚本重跑（幂等）。
- 参考种子以稳定 id 写入；如需回退，删除 `builtin-ref-*` 行与安装记录，不影响用户自导入记录。
- 对齐/诊断为纯函数；回退只需还原代码与 UI，不改存量草稿坐标（除非用户点击对齐）。

## 不在本计划内（另立计划）

- 把注册表接入模型工具循环（Session/Quick 自动调用）；Quick 现有 `resolve_vocabulary/search_vocabulary` 与 manifest id 的合并。
- `image.probe` / `image.verify` / `visual.scan` 与图片校验界面。
- 语料/词表随包分发（当前 81MB/46MB；先走应用内导入）。
- 预览叠在真实出图上（`preview.py --img` 对等能力）。