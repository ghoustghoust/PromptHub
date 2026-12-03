# Session 双模式第 2 期实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** 补齐流程的 Skill 归属记录与绑定，拆分 Session 工作台，并交付小说改短剧、生图提示词、双 unit 三个真实模板与作者文档。

**Architecture:** `PromptFlow` 增加可选 `ownerSkillId`；新建流程写入当前 Skill，旧版四阶段允许为空，其他旧流程需用户一键绑定后才能生成。流程移动/attach 校验 owner。模板仍是 Skill 目录的 `flow.json`，示例与作者文档不引入第二套运行时。UI 在扩展前拆成对话面板、流程面板、头部控件。

**Tech Stack:** Electron 33、React 18、TypeScript、Vitest、Playwright、SQLite、i18next。

**Spec:** [design.md](design.md)「8. 第 2 期：归属记录与模板扩展」

**状态:** Task 1–6 已完成（本地分支，2026-12-02/03）。实际契约、真实验收与边界见
[implementation.md](implementation.md) 5.77；合并到 main 待用户确认。

## Global Constraints

- 本计划只做第 2 期：owner 归属、Workbench 拆分、三个模板与作者文档。
- 不做多模态附件、上下文档位、编排助手收缩。
- `ownerSkillId` 是 v2 可选字段；旧流程读取为空，不迁移、不猜测。
- 旧 `legacy-four-stage` 允许无 owner；其他无 owner 流程必须绑定后才能生成。
- attach 到新会话前校验 owner；owner 不匹配时拒绝移动。
- 三个模板都是纯文本/unit 步骤，不涉及图片附件。
- 七语言齐全；禁止硬编码用户可见文案；no any/@ts-ignore。
- 每个任务先测试后实现；提交需用户授权（默认本地分支）。

---

### Task 1: 基线与 worktree

**Files:**
- Existing uncommitted: `spec/changes/active/prompt-orchestrator-assistant/design.md`
- New: `spec/changes/active/prompt-orchestrator-assistant/session-dual-mode-phase2-plan.md`

- [x] **Step 1: 检查与验证**

```bash
git status --short
pnpm spec:test
```

Expected: 只看到 design.md/本计划；spec 通过。

- [x] **Step 2: 提交设计与计划**

```bash
git add spec/changes/active/prompt-orchestrator-assistant/design.md spec/changes/active/prompt-orchestrator-assistant/session-dual-mode-phase2-plan.md
git commit -m "docs(spec): plan the session flow owner and template expansion"
```

- [x] **Step 3: 建 worktree**

```bash
git worktree add .worktrees/feat-session-flow-phase2 -b feat/session-flow-phase2
cd .worktrees/feat-session-flow-phase2
pnpm install --frozen-lockfile
```

---

### Task 2: `ownerSkillId` 类型与核心规则

**Files:**
- Modify: `packages/shared/types/prompt-flow.ts`
- Modify: `packages/core/src/prompt-flow.ts`
- Modify: `packages/core/tests/prompt-flow.test.ts`
- Modify: `packages/core/tests/prompt-flow-template.test.ts`

**Interfaces:**
- Produces `PromptFlow.ownerSkillId?: string`.
- `createPromptFlow(template, ownerSkillId?)` writes the field.
- `bindPromptFlowOwner(flow, skillId): PromptFlow` normalizes/validates a non-empty trimmed id.
- Read boundary accepts an optional non-empty `ownerSkillId`; malformed values throw.
- Legacy migration leaves owner undefined.
- `flowNeedsOwnerBinding(flow): boolean` true when template.id !== `legacy-four-stage` and owner is absent.

- [x] **Step 1: 写失败测试**

```ts
it("records and binds the flow owner", () => {
  const flow = createPromptFlow(template, "skill-a");
  expect(flow.ownerSkillId).toBe("skill-a");
  expect(flowNeedsOwnerBinding(flow)).toBe(false);
  expect(bindPromptFlowOwner(flow, "skill-b").ownerSkillId).toBe("skill-b");
  expect(() => bindPromptFlowOwner(flow, " ")).toThrow(/owner/i);
});

it("allows a legacy flow without an owner but requires one for other templates", () => {
  const legacy = migrateLegacyScriptFlow({ versions: {} });
  expect(legacy?.ownerSkillId).toBeUndefined();
  expect(flowNeedsOwnerBinding(legacy!)).toBe(false);
  const modern = createPromptFlow(template);
  expect(flowNeedsOwnerBinding(modern)).toBe(true);
});
```

- [x] **Step 2: 实现并在读路径校验**

`PromptFlow` 增加 `ownerSkillId?: string`；`createPromptFlow` 第二参数；`readPromptFlow` 读取时允许空/缺失，非字符串或空字符串抛错；`bindPromptFlowOwner` 用 `trim()` 后写回；`flowNeedsOwnerBinding` 按模板 id 判断。

- [x] **Step 3: 跑 core 测试、typecheck**

```bash
pnpm --filter @prompthub/desktop exec vitest run --root ../.. packages/core/tests/prompt-flow.test.ts packages/core/tests/prompt-flow-template.test.ts
pnpm typecheck
```

- [x] **Step 4: 提交**

```bash
git add packages/shared/types/prompt-flow.ts packages/core/src/prompt-flow.ts packages/core/tests
git commit -m "feat(flow): record and bind the flow skill owner"
```

---

### Task 3: owner 进入存储、attach 校验与绑定 API

**Files:**
- Modify: `apps/desktop/src/main/services/prompt-session-flow-service.ts`
- Modify: `apps/desktop/src/main/ipc/prompt-session.ipc.ts`
- Modify: `apps/desktop/src/preload/api/prompt-session.ts`
- Modify: `apps/desktop/tests/unit/main/prompt-session-flow-service.test.ts`
- Modify: `apps/desktop/tests/unit/main/prompt-session-flow-ipc.test.ts`
- Modify: `packages/shared/constants/ipc-channels.ts`

**Interfaces:**
- `saveSessionFlow` preserves `ownerSkillId` through v2 parse.
- `moveSessionFlow(db, sessionId, expectedOwnerSkillId?)`: if draft has an owner and expected owner differs, throw conflict; if expected owner is supplied and draft owner absent, bind before move.
- New `PROMPT_SESSION_FLOW_BIND` channel: `bindSessionFlowOwner(db, id, skillId)`.
- preload `bindFlowOwner(id, skillId)`.
- attach from renderer passes the flow owner (or selected skill when binding was confirmed).

- [x] **Step 1: 测试**

```ts
it("refuses to move a draft owned by another skill", () => {
  saveSessionFlow(db, null, createPromptFlow(template, "skill-a"));
  expect(() => moveSessionFlow(db, "s1", "skill-b")).toThrow(/owner|skill/i);
  expect(getSessionFlow(db, "s1")).toBeNull();
});

it("binds a legacy ownerless draft before attach", () => {
  saveSessionFlow(db, null, createPromptFlow(template));
  moveSessionFlow(db, "s1", "skill-a");
  expect(getSessionFlow(db, "s1")?.ownerSkillId).toBe("skill-a");
});
```

- [x] **Step 2: 实现服务/IPC/preload**

`moveSessionFlow` 先读 draft；owner 存在且 expected 不同时抛错；expected 存在且 draft 无 owner 时先绑定；目标已存在仍抛冲突。`bindSessionFlowOwner` 读、校验、保存。所有 IPC 在 `reply()` 内校验。

- [x] **Step 3: 跑测试、typecheck**

- [x] **Step 4: 提交**

```bash
git commit -m "feat(session): enforce flow skill ownership on save and attach"
```

---

### Task 4: 归属 UI 与 Workbench 拆分

**Files:**
- Create: `apps/desktop/src/renderer/components/prompt/SessionHeaderBar.tsx`
- Create: `apps/desktop/src/renderer/components/prompt/SessionChatPane.tsx`
- Create: `apps/desktop/src/renderer/components/prompt/SessionFlowPane.tsx`
- Modify: `apps/desktop/src/renderer/components/prompt/PromptSessionWorkbench.tsx`
- Modify: `apps/desktop/src/renderer/components/prompt/usePromptFlow.ts`
- Modify: `apps/desktop/src/renderer/components/prompt/SessionFlowWorkspace.tsx`
- Modify: i18n locales (7)
- Modify: tests under `apps/desktop/tests/unit/components/`

**Interfaces:**
- Workbench 只保留状态编排；对话、流程、头部三个组件分别渲染。
- 新流程创建时 `createFromTemplate(template, session.selectedSkillId)`。
- `flowNeedsOwnerBinding(flow)` 为真时显示 `session-flow-bind-owner`，生成阻断 `skillOwnerMissing`；点击调用 `flow.bindOwner(selectedSkillId)`。
- 已绑定 owner 与当前 Skill 不同时沿用 previous-Skill 提示并阻断生成；切回 owner 清除。
- `onSessionCreated` 调 attach 时传 `flow.ownerSkillId ?? selectedSkillId`；owner 冲突显示错误不移动。
- 旧 `legacy-four-stage` 不显示绑定提示。

- [x] **Step 1: 写测试**

覆盖：owner 缺失显示绑定、绑定后生成解锁；owner 不匹配阻断；旧版四阶段不提示；Workbench 拆分后对话/流程/头部 testid 仍在；`onSessionCreated` 传 owner。

- [x] **Step 2: 实现拆分与绑定 UI**

新文案七语言：`session.flow.bindOwner`、`bindOwnerHint`、`blocker.skillOwnerMissing`、`boundTo`（如需要）。工作台拆分不改变现有 testid；流程面板继续使用 `session-flow-workspace`。

- [x] **Step 3: 验证**

```bash
pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/use-prompt-flow.test.tsx tests/unit/components/session-flow-workspace.test.tsx tests/unit/components/session-flow-template-integration.test.tsx
pnpm typecheck && pnpm typecheck:tests
```

- [x] **Step 4: 提交**

---

### Task 5: 三个模板、作者文档与 e2e

**Files:**
- Create: `docs/skills/flow-json.md`
- Create fixtures:
  - `apps/desktop/tests/fixtures/flow-novel-to-script/{SKILL.md,flow.json}`
  - `apps/desktop/tests/fixtures/flow-image-prompt/{SKILL.md,flow.json}`
  - `apps/desktop/tests/fixtures/flow-two-units/{SKILL.md,flow.json}`
- Create: `apps/desktop/tests/e2e/session-flow-templates-ui.spec.ts`
- Modify: `apps/desktop/tests/unit/components/session-flow-i18n.test.ts` only if new copy.

**Templates:**
```json
// novel-to-script
{"id":"novel-to-script","title":"Novel to short drama","version":1,"steps":[
 {"id":"chapter","title":"Chapter","kind":"text","dependsOn":[]},
 {"id":"beats","title":"Beats","kind":"text","dependsOn":["chapter"]},
 {"id":"scenes","title":"Scenes","kind":"text","dependsOn":["beats"]},
 {"id":"dialogue","title":"Dialogue","kind":"text","dependsOn":["scenes"]}
]}

// image-prompt
{"id":"image-prompt","title":"Image prompt","version":1,"steps":[
 {"id":"concept","title":"Concept","kind":"text","dependsOn":[]},
 {"id":"prompt","title":"Prompt","kind":"text","dependsOn":["concept"]},
 {"id":"variants","title":"Variants","kind":"text","dependsOn":["prompt"]}
]}

// film-two-units
{"id":"film-two-units","title":"Film: two units","version":1,"steps":[
 {"id":"outline","title":"Outline","kind":"text","dependsOn":[]},
 {"id":"storyboard","title":"Storyboard","kind":"text","dependsOn":["outline"]},
 {"id":"unit-a","title":"Unit A","kind":"unit","dependsOn":["storyboard"]},
 {"id":"unit-b","title":"Unit B","kind":"unit","dependsOn":["storyboard"]}
]}
```

- [x] **Step 1: 文档**

`docs/skills/flow-json.md` 说明：文件位置、N 步 1–30、唯一 id、线性 dependsOn、optional、kind text/unit、guidance、模板快照、ownerSkillId、多 unit 的独立 settings、排错（id/依赖/JSON）。

- [x] **Step 2: e2e**

`session-flow-templates-ui.spec.ts`：分别安装三个 fixture Skill（dialog stub），断言：
- novel-to-script 4 步、image-prompt 3 步、film-two-units 4 步且两个 unit；
- 两个 unit 切换后时长/素材设置互不覆盖；保存 unit-a 版本不写 unit-b；
- 文档示例与 fixture 的 JSON 一致（测试读取 docs 中的示例或只断言 fixture 步骤）。

- [x] **Step 3: 跑 e2e + 单测**

```bash
pnpm --filter @prompthub/desktop build
pnpm --filter @prompthub/desktop exec playwright test tests/e2e/session-flow-templates-ui.spec.ts
```

- [x] **Step 4: 提交**

---

### Task 6: 验收、文档与收尾

**Files:**
- Modify: `spec/changes/active/prompt-orchestrator-assistant/implementation.md`
- Modify: `design.md`/plan status
- Create: `outputs/session-phase2-<stamp>/report.json`（本地忽略）

- [x] **Step 1: 一次真实小说改短剧流程**

用 local NInfer + `novel-to-script` fixture：粘贴一章合成文本 → 节拍 → 场景 → 对白；断言四步版本、basedOn、重开恢复；不做图片/多模态。记录耗时/字数，不记正文。

- [x] **Step 2: 多 unit 验收**

用 `film-two-units` 在 UI 中分别生成 unit-a 与 unit-b，确认两个 unit 的时长/素材设置独立、版本互不覆盖；不要求真实视频生成。

- [x] **Step 3: 全量定向检查**

flow 单测、三个模板 e2e、旧流程 e2e、双模式 e2e、typecheck、typecheck:tests、build、lint、spec:test。

- [x] **Step 4: 记录与合并**（记录已完成；合并到 main 待用户确认）

实现记录 §5.77（或下一节）：owner 契约、绑定/迁移、Workbench 拆分、三个模板、作者文档、live 证据、边界（多模态/上下文/编排助手未做）。合并到 main 需用户确认。

---

## 自检

**Spec coverage**
- ownerSkillId、绑定、旧流程 → Task 2/3/4。
- Workbench 拆分 → Task 4。
- 三个模板与作者文档 → Task 5。
- 验收与记录 → Task 6。
- 多模态/上下文/编排助手收缩明确不做。

**注意**
- 不猜测旧流程 owner；无 owner 的非旧版流程必须显式绑定。
- attach 前校验 owner，拒绝跨 Skill 移动。
- 两个 unit 的 settings 必须按 step id 隔离。
- 文档示例与 fixture 不能漂移。