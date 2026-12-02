# Session 单单元流程实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在对话式 Session 内提供“大纲 → 剧本 → 分镜 → H3 单单元”的可交互、可恢复、可追溯流程。

**Architecture:** 流程按会话归属，未保存的新会话使用草稿；阶段生成复用当前 Skill/模型/预算，结果自动成版本，单元版本记录运行快照；单元素材缺失时阻断运行，停止只保留草稿。

**Tech Stack:** Electron 33、React 18、TypeScript、Vitest、Playwright、SQLite（`packages/db`）、Zustand、i18next。

**Spec:** [design.md](design.md)「分支 4：可交互单单元流程（2026-12-02 确认，已实施）」

## Global Constraints

- 每个会话一份流程；未保存会话使用 `draft`；现有编排工作台继续用 `draft`。
- 旧 `id='default'` 迁移为 `draft`，不丢数据；回滚后旧代码只能看到草稿。
- 只做单单元；不做多单元连跑、全片自动连跑、图片送入模型、生图效果对照。
- 单元时长 1–15 秒，默认 8 秒；越界不允许运行。
- 素材槽只记录本地引用与说明，不新增复制/打包流程，不把图片发给文本模型。
- 停止只保留草稿，不生成版本、不记为失败；截断结果可以成版本并明确标记。
- 不新增独立运行记录表；运行证据跟随 unit 版本保存。
- 新 UI 文案必须同时更新 `en/zh/zh-TW/ja/fr/de/es` 七个 locale；禁止硬编码中文。
- 禁止 `any`、`@ts-ignore`；新文件默认低于 1,000 行；函数尽量低于 50 行。
- 只允许参数化 SQL；流程表读写放在 `packages/db`。
- **提交约束：** 用户未明确要求提交时，不执行任何 `git commit`/`push`；任务中的提交步骤只是检查点，需获得授权后执行。
- 每个任务先写失败测试，再实现，再跑定向测试；完成后按需更新 `implementation.md`。

---

### Task 1: 按会话存储流程并迁移旧行

**Files:**
- Create: `packages/shared/constants/prompt-script-flow.ts`
- Modify: `packages/shared/constants/index.ts`
- Modify: `packages/db/package.json`（增加 `@prompthub/shared` 依赖）
- Modify: `packages/db/src/prompt-script-flow.ts`
- Create: `apps/desktop/tests/unit/main/prompt-script-flow-db.test.ts`

**Interfaces:**
- Consumes: `Database.Database` adapter（现有构造参数）。
- Produces:
  - `SCRIPT_FLOW_DRAFT_ID = "draft"`（shared 常量，db/renderer 共用）
  - `SCRIPT_FLOW_ID_PATTERN`（shared 常量）
  - `PromptScriptFlowDB.get(flowId = SCRIPT_FLOW_DRAFT_ID): unknown`
  - `PromptScriptFlowDB.save(value: unknown, flowId = SCRIPT_FLOW_DRAFT_ID): unknown`
  - `PromptScriptFlowDB.delete(flowId: string): boolean`
  - `PromptScriptFlowDB.move(from: string, to: string): boolean`
  - `migratePromptScriptFlow(db)` 继续作为迁移入口。

- [ ] **Step 1: 写失败测试**

```ts
// apps/desktop/tests/unit/main/prompt-script-flow-db.test.ts
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migratePromptScriptFlow, PromptScriptFlowDB } from "@prompthub/db";
import DatabaseAdapter from "../../../src/main/database/sqlite";

let db: DatabaseAdapter.Database;

beforeEach(() => {
  db = new DatabaseAdapter(":memory:");
});
afterEach(() => db.close());

const flow = (text: string) => ({ versions: { outline: [{ version: 1, text, createdAt: "2026-12-02T00:00:00.000Z" }] } });

describe("PromptScriptFlowDB ownership", () => {
  it("migrates the legacy default row to draft once", () => {
    migratePromptScriptFlow(db);
    db.prepare(
      "INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES ('default', ?, 1)",
    ).run(JSON.stringify(flow("legacy")));
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    expect(store.get()).toMatchObject({ versions: { outline: [{ text: "legacy" }] } });
    const rows = db.all("SELECT id FROM prompt_script_flow ORDER BY id") as Array<{ id: string }>;
    expect(rows).toEqual([{ id: "draft" }]);
  });

  it("keeps flows isolated per session id", () => {
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    store.save(flow("draft"), "draft");
    store.save(flow("session-a"), "session-a");
    expect(store.get("draft")).toMatchObject({ versions: { outline: [{ text: "draft" }] } });
    expect(store.get("session-a")).toMatchObject({ versions: { outline: [{ text: "session-a" }] } });
  });

  it("moves draft into a session and refuses to overwrite an existing target", () => {
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    store.save(flow("draft"), "draft");
    expect(store.move("draft", "session-a")).toBe(true);
    expect(store.get("draft")).toBeNull();
    expect(store.get("session-a")).toMatchObject({ versions: { outline: [{ text: "draft" }] } });

    store.save(flow("new-draft"), "draft");
    expect(store.move("draft", "session-a")).toBe(false);
    expect(store.get("draft")).toMatchObject({ versions: { outline: [{ text: "new-draft" }] } });
    expect(store.get("session-a")).toMatchObject({ versions: { outline: [{ text: "draft" }] } });
  });

  it("deletes one flow and rejects unsafe ids", () => {
    migratePromptScriptFlow(db);
    const store = new PromptScriptFlowDB(db);
    store.save(flow("draft"), "draft");
    expect(store.delete("draft")).toBe(true);
    expect(store.get("draft")).toBeNull();
    expect(() => store.get("bad\0id")).toThrow(/flow id/i);
    expect(() => store.save(flow("x"), "../escape")).toThrow(/flow id/i);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/main/prompt-script-flow-db.test.ts`
Expected: FAIL，`PromptScriptFlowDB.get` 不接受 id / `delete`、`move` 不存在。

- [ ] **Step 3: 实现按 id 读写与迁移**

```ts
// packages/shared/constants/prompt-script-flow.ts
export const SCRIPT_FLOW_DRAFT_ID = "draft";
export const SCRIPT_FLOW_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
```

同时：
- 在 `packages/shared/constants/index.ts` 增加 `export * from "@prompthub/shared/constants/prompt-script-flow";`。
- 在 `packages/db/package.json` 的 `dependencies` 增加 `"@prompthub/shared": "workspace:*"`。
- 在 `packages/db/src/index.ts` 的 flow 导出块增加 `SCRIPT_FLOW_DRAFT_ID`（从 shared 重导出），供主进程使用。

```ts
// packages/db/src/prompt-script-flow.ts（替换固定 FLOW_ID 部分）
import {
  SCRIPT_FLOW_DRAFT_ID,
  SCRIPT_FLOW_ID_PATTERN,
} from "@prompthub/shared/constants/prompt-script-flow";

const LEGACY_FLOW_ID = "default";

function requireFlowId(value: string): string {
  if (!SCRIPT_FLOW_ID_PATTERN.test(value)) throw new Error("Script flow id is invalid");
  return value;
}

export function migratePromptScriptFlow(db: Database.Database): void {
  db.exec(PROMPT_SCRIPT_FLOW_SCHEMA);
  db.prepare(
    `UPDATE prompt_script_flow SET id = ?
     WHERE id = ? AND NOT EXISTS (SELECT 1 FROM prompt_script_flow WHERE id = ?)`,
  ).run(SCRIPT_FLOW_DRAFT_ID, LEGACY_FLOW_ID, SCRIPT_FLOW_DRAFT_ID);
}

export class PromptScriptFlowDB {
  constructor(private readonly db: Database.Database) {}

  get(flowId: string = SCRIPT_FLOW_DRAFT_ID): unknown {
    const row = this.db.get(
      "SELECT flow_json FROM prompt_script_flow WHERE id = ?",
      [requireFlowId(flowId)],
    ) as { flow_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.flow_json);
    } catch {
      return null;
    }
  }

  save(value: unknown, flowId: string = SCRIPT_FLOW_DRAFT_ID): unknown {
    const id = requireFlowId(flowId);
    const json = JSON.stringify(value);
    if (json.length > MAX_FLOW_CHARS) throw new Error("Script flow exceeds its size limit");
    this.db.prepare(
      `INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET flow_json = excluded.flow_json, updated_at = excluded.updated_at`,
    ).run(id, json, Date.now());
    return value;
  }

  delete(flowId: string): boolean {
    const result = this.db.prepare("DELETE FROM prompt_script_flow WHERE id = ?").run(
      requireFlowId(flowId),
    );
    return result.changes > 0;
  }

  move(from: string, to: string): boolean {
    const source = requireFlowId(from);
    const target = requireFlowId(to);
    if (source === target) return true;
    const exists = this.db.get("SELECT 1 AS hit FROM prompt_script_flow WHERE id = ?", [target]);
    if (exists) return false;
    const result = this.db.prepare("UPDATE prompt_script_flow SET id = ? WHERE id = ?").run(
      target,
      source,
    );
    return result.changes > 0;
  }
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/main/prompt-script-flow-db.test.ts tests/unit/main/prompt-orchestrator-script-flow.test.ts`
Expected: 全部通过。旧服务测试继续读写默认 `draft`；其中“corrupted row”用例仍用 `default`，Task 2 会改成 `draft` 让它真正覆盖新默认行。

- [ ] **Step 5: 检查点（需授权后才提交）**

```bash
git add packages/db/src/prompt-script-flow.ts apps/desktop/tests/unit/main/prompt-script-flow-db.test.ts
git commit -m "feat(db): scope script flows by session id"
```

---

### Task 2: 流程 API 支持会话 id、挂接与删除

**Files:**
- Modify: `apps/desktop/src/main/services/prompt-orchestrator-service.ts`
- Modify: `apps/desktop/src/main/ipc/prompt-orchestrator.ipc.ts`
- Modify: `apps/desktop/src/preload/api/prompt-orchestrator.ts`
- Modify: `packages/shared/constants/ipc-channels.ts`
- Modify: `apps/desktop/tests/unit/main/prompt-orchestrator-script-flow.test.ts`
- Modify: `apps/desktop/tests/helpers/window.ts`

**Interfaces:**
- Consumes: Task 1 的 `PromptScriptFlowDB.get/save/delete/move`、`SCRIPT_FLOW_DRAFT_ID`。
- Produces:
  - `getScriptFlow(flowId?: string)`
  - `saveScriptFlow(flow: unknown, flowId?: string)`
  - `attachScriptFlow(sessionId: string): PromptScriptFlow | null`
  - `deleteScriptFlow(flowId: string): boolean`
  - IPC：`PROMPT_ORCHESTRATOR_SCRIPT_FLOW_ATTACH`、`PROMPT_ORCHESTRATOR_SCRIPT_FLOW_DELETE`
  - preload：`getScriptFlow(id?)`、`saveScriptFlow(flow, id?)`、`attachScriptFlow(id)`、`deleteScriptFlow(id)`

- [ ] **Step 1: 写失败测试**

```ts
// 追加到 apps/desktop/tests/unit/main/prompt-orchestrator-script-flow.test.ts
it("keeps session flows separate and attaches the draft", () => {
  const service = new DesktopPromptOrchestratorService(rawDb);
  service.saveScriptFlow({ versions: { outline: [outline] } });
  expect(service.getScriptFlow("session-a")).toBeNull();
  expect(service.attachScriptFlow("session-a")).toMatchObject({
    versions: { outline: [{ text: outline.text }] },
  });
  expect(service.getScriptFlow()).toBeNull();
  expect(service.getScriptFlow("session-a")).not.toBeNull();

  service.saveScriptFlow({ versions: { outline: [{ ...outline, text: "session b" }] } }, "session-b");
  expect(service.getScriptFlow("session-b")).toMatchObject({
    versions: { outline: [{ text: "session b" }] },
  });
  expect(service.deleteScriptFlow("session-b")).toBe(true);
  expect(service.getScriptFlow("session-b")).toBeNull();
});

it("rejects an empty session id for attach/delete", () => {
  const service = new DesktopPromptOrchestratorService(rawDb);
  expect(() => service.attachScriptFlow(" ")).toThrow(/session/i);
  expect(() => service.deleteScriptFlow("")).toThrow(/flow id/i);
});
```

同时把现有“corrupted stored row”用例里的插入 id 从 `'default'` 改为 `SCRIPT_FLOW_DRAFT_ID`，否则它测不到新的默认行。

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/main/prompt-orchestrator-script-flow.test.ts`
Expected: FAIL，方法不存在。

- [ ] **Step 3: 实现服务与 API**

```ts
// prompt-orchestrator-service.ts
import { SCRIPT_FLOW_DRAFT_ID } from "@prompthub/shared/constants/prompt-script-flow";

getScriptFlow(flowId?: string): PromptScriptFlow | null {
  return parseScriptFlow(this.scriptFlow.get(flowId));
}

saveScriptFlow(value: unknown, flowId?: string): PromptScriptFlow {
  const parsed = parseScriptFlow(value);
  if (!parsed) throw new Error("script flow must be an object with a versions map");
  this.scriptFlow.save(parsed, flowId);
  return parsed;
}

attachScriptFlow(sessionId: string): PromptScriptFlow | null {
  const id = sessionId.trim();
  if (!id || id === SCRIPT_FLOW_DRAFT_ID) throw new Error("A saved session id is required");
  this.scriptFlow.move(SCRIPT_FLOW_DRAFT_ID, id);
  return this.getScriptFlow(id);
}

deleteScriptFlow(flowId: string): boolean {
  return this.scriptFlow.delete(flowId);
}
```

```ts
// ipc-channels.ts
PROMPT_ORCHESTRATOR_SCRIPT_FLOW_ATTACH: "prompt:orchestrator:script-flow:attach",
PROMPT_ORCHESTRATOR_SCRIPT_FLOW_DELETE: "prompt:orchestrator:script-flow:delete",
```

```ts
// prompt-orchestrator.ipc.ts
ipcMain.handle(IPC_CHANNELS.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_GET, (_, input: unknown) =>
  reply(() => service.getScriptFlow(typeof input === "string" ? input : undefined)),
);
ipcMain.handle(IPC_CHANNELS.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_SAVE, (_, input: unknown) =>
  reply(() => {
    if (!input || typeof input !== "object") {
      throw new Error("A script flow payload is required");
    }
    const value = input as { flow?: unknown; flowId?: unknown };
    return service.saveScriptFlow(
      value.flow,
      typeof value.flowId === "string" ? value.flowId : undefined,
    );
  }),
);
ipcMain.handle(IPC_CHANNELS.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_ATTACH, (_, input: unknown) =>
  reply(() => service.attachScriptFlow(typeof input === "string" ? input : "")),
);
ipcMain.handle(IPC_CHANNELS.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_DELETE, (_, input: unknown) =>
  reply(() => service.deleteScriptFlow(typeof input === "string" ? input : "")),
);
```

```ts
// preload/api/prompt-orchestrator.ts
getScriptFlow: (flowId?: string) =>
  ipcRenderer.invoke(IPC_CHANNELS.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_GET, flowId) as Promise<
    PromptOrchestratorIPCReply<PromptScriptFlow | null>
  >,
saveScriptFlow: (flow: PromptScriptFlow, flowId?: string) =>
  ipcRenderer.invoke(IPC_CHANNELS.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_SAVE, {
    flow,
    ...(flowId ? { flowId } : {}),
  }) as Promise<PromptOrchestratorIPCReply<PromptScriptFlow>>,
attachScriptFlow: (sessionId: string) =>
  ipcRenderer.invoke(IPC_CHANNELS.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_ATTACH, sessionId) as Promise<
    PromptOrchestratorIPCReply<PromptScriptFlow | null>
  >,
deleteScriptFlow: (flowId: string) =>
  ipcRenderer.invoke(IPC_CHANNELS.PROMPT_ORCHESTRATOR_SCRIPT_FLOW_DELETE, flowId) as Promise<
    PromptOrchestratorIPCReply<boolean>
  >,
```

- [ ] **Step 4: 更新测试 mock 并跑测试**

`apps/desktop/tests/helpers/window.ts` 的 `promptOrchestrator` 增加：

```ts
attachScriptFlow: vi.fn().mockResolvedValue({ ok: true, data: null }),
deleteScriptFlow: vi.fn().mockResolvedValue({ ok: true, data: false }),
```

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/main/prompt-orchestrator-script-flow.test.ts tests/unit/components/use-script-flow-materials.test.ts`
Expected: PASS。

- [ ] **Step 5: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/main apps/desktop/src/preload packages/shared/constants/ipc-channels.ts apps/desktop/tests
git commit -m "feat(flow): expose session-scoped flow api"
```

---

### Task 3: unit 版本运行快照与时长规则

**Files:**
- Modify: `packages/shared/types/prompt-orchestrator.ts`
- Modify: `packages/core/src/prompt-script-flow.ts`
- Modify: `packages/core/tests/prompt-script-flow.test.ts`
- Modify: `packages/core/tests/prompt-script-flow-parse.test.ts`

**Interfaces:**
- Produces:
  - `PromptScriptRunSnapshot { modelId; durationSeconds?; truncated?; budgetTotal?; contextTokens?; elapsedMs?; generatedAt }`
  - `PromptScriptVersion.run?: PromptScriptRunSnapshot`
  - `RecordScriptStepInput.run?: PromptScriptRunSnapshot`
  - `PromptScriptSettings.durationSeconds?: number`
  - `MIN_UNIT_DURATION_SECONDS = 1`、`MAX_UNIT_DURATION_SECONDS = 15`
  - `isValidUnitDuration(value: unknown): value is number`
  - `PromptScriptSettings.durationSeconds?: number`
  - `scriptFlowDuration(flow): number`（非法/缺失回落 8）
  - `setScriptFlowDuration(flow, seconds): PromptScriptFlow`

- [ ] **Step 1: 写失败测试**

```ts
// packages/core/tests/prompt-script-flow.test.ts（追加）
import {
  createScriptFlow,
  isValidUnitDuration,
  recordScriptStep,
} from "../src/prompt-script-flow";

it("stores the unit run snapshot on the version", () => {
  const flow = {
    ...createScriptFlow(),
    versions: {
      outline: [{ version: 1, text: "o", createdAt: "2026-12-02T00:00:00.000Z" }],
      script: [{ version: 1, text: "s", createdAt: "2026-12-02T00:01:00.000Z", basedOn: { outline: 1 } }],
      storyboard: [{ version: 1, text: "b", createdAt: "2026-12-02T00:02:00.000Z", basedOn: { script: 1 } }],
      unit: [],
    },
  };
  const result = recordScriptStep(flow, {
    stage: "unit",
    text: "0-8s wide.",
    now: new Date("2026-12-02T00:03:00.000Z"),
    run: {
      modelId: "model-local",
      durationSeconds: 8,
      truncated: false,
      budgetTotal: 9000,
      contextTokens: 32768,
      elapsedMs: 1200,
      generatedAt: "2026-12-02T00:03:00.000Z",
    },
  });
  expect(result.version.run).toMatchObject({ modelId: "model-local", durationSeconds: 8 });
});

it("accepts only whole seconds from 1 to 15", () => {
  expect(isValidUnitDuration(1)).toBe(true);
  expect(isValidUnitDuration(15)).toBe(true);
  expect(isValidUnitDuration(0)).toBe(false);
  expect(isValidUnitDuration(16)).toBe(false);
  expect(isValidUnitDuration(8.5)).toBe(false);
});
```

```ts
// packages/core/tests/prompt-script-flow-parse.test.ts（追加）
it("keeps a valid unit run snapshot and drops malformed fields", () => {
  const parsed = parseScriptFlow({
    versions: {
      unit: [{
        version: 1,
        text: "u",
        createdAt: "2026-12-02T00:00:00.000Z",
        run: {
          modelId: "m",
          durationSeconds: 8,
          truncated: true,
          budgetTotal: 9000,
          contextTokens: 32768,
          elapsedMs: 10,
          generatedAt: "2026-12-02T00:00:00.000Z",
          extra: "drop me",
        },
      }],
    },
  });
  expect(parsed?.versions.unit[0].run).toEqual({
    modelId: "m",
    durationSeconds: 8,
    truncated: true,
    budgetTotal: 9000,
    contextTokens: 32768,
    elapsedMs: 10,
    generatedAt: "2026-12-02T00:00:00.000Z",
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run --root ../.. packages/core/tests/prompt-script-flow.test.ts packages/core/tests/prompt-script-flow-parse.test.ts`
Expected: FAIL，类型/函数不存在。

- [ ] **Step 3: 实现类型与解析**

```ts
// packages/shared/types/prompt-orchestrator.ts
export interface PromptScriptRunSnapshot {
  modelId: string;
  durationSeconds?: number;
  truncated?: boolean;
  budgetTotal?: number;
  contextTokens?: number;
  elapsedMs?: number;
  generatedAt: string;
}

export interface PromptScriptVersion {
  version: number;
  text: string;
  createdAt: string;
  basedOn?: Partial<Record<PromptScriptStage, number>>;
  materials?: PromptUnitMaterials;
  run?: PromptScriptRunSnapshot;
}
```

```ts
// packages/core/src/prompt-script-flow.ts
export const MIN_UNIT_DURATION_SECONDS = 1;
export const MAX_UNIT_DURATION_SECONDS = 15;

export function isValidUnitDuration(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_UNIT_DURATION_SECONDS &&
    value <= MAX_UNIT_DURATION_SECONDS
  );
}

export function scriptFlowDuration(flow: PromptScriptFlow | null): number {
  const value = flow?.settings?.durationSeconds;
  return isValidUnitDuration(value) ? value : 8;
}

export function setScriptFlowDuration(
  flow: PromptScriptFlow,
  seconds: number,
): PromptScriptFlow {
  if (!isValidUnitDuration(seconds)) {
    throw new Error("Unit duration must be a whole number from 1 to 15 seconds");
  }
  return {
    ...flow,
    settings: { ...flow.settings, durationSeconds: seconds },
  };
}

export interface RecordScriptStepInput {
  stage: PromptScriptStage;
  text: string;
  now?: Date;
  run?: PromptScriptRunSnapshot;
}
```

`append` 内增加：

```ts
const run =
  input.stage === "unit" && input.run
    ? {
        modelId: input.run.modelId,
        ...(typeof input.run.durationSeconds === "number"
          ? { durationSeconds: input.run.durationSeconds }
          : {}),
        ...(input.run.truncated === true ? { truncated: true } : {}),
        ...(typeof input.run.budgetTotal === "number" ? { budgetTotal: input.run.budgetTotal } : {}),
        ...(typeof input.run.contextTokens === "number"
          ? { contextTokens: input.run.contextTokens }
          : {}),
        ...(typeof input.run.elapsedMs === "number" ? { elapsedMs: input.run.elapsedMs } : {}),
        generatedAt: input.run.generatedAt,
      }
    : undefined;
```

版本对象加入 `...(run ? { run } : {})`。

同时扩展 `settingsFrom`：只有 `isValidUnitDuration(value.durationSeconds)` 为真时才写入 `settings.durationSeconds`。

`parseVersion` 在返回对象前增加：

```ts
const run = isRecord(value.run) && typeof value.run.modelId === "string" && value.run.modelId.trim()
  && typeof value.run.generatedAt === "string" && value.run.generatedAt.trim()
  ? {
      modelId: value.run.modelId,
      ...(isValidUnitDuration(value.run.durationSeconds)
        ? { durationSeconds: value.run.durationSeconds }
        : {}),
      ...(value.run.truncated === true ? { truncated: true } : {}),
      ...(typeof value.run.budgetTotal === "number" ? { budgetTotal: value.run.budgetTotal } : {}),
      ...(typeof value.run.contextTokens === "number"
        ? { contextTokens: value.run.contextTokens }
        : {}),
      ...(typeof value.run.elapsedMs === "number" ? { elapsedMs: value.run.elapsedMs } : {}),
      generatedAt: value.run.generatedAt,
    }
  : undefined;
```

返回对象加入 `...(stageIndex === SCRIPT_STAGE_ORDER.indexOf("unit") && run ? { run } : {})`。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @prompthub/desktop exec vitest run --root ../.. packages/core/tests/prompt-script-flow.test.ts packages/core/tests/prompt-script-flow-parse.test.ts`
Expected: PASS。

- [ ] **Step 5: 检查点（需授权后才提交）**

```bash
git add packages/shared/types/prompt-orchestrator.ts packages/core/src/prompt-script-flow.ts packages/core/tests
git commit -m "feat(flow): record unit run snapshots"
```

---

### Task 4: 阶段运行提示与阻断规则

**Files:**
- Create: `apps/desktop/src/renderer/components/prompt/session-stage-run.ts`
- Create: `apps/desktop/tests/unit/components/session-stage-run.test.ts`

**Interfaces:**
- Consumes: `resolveStageContract`（`@prompthub/core/prompt-stage-contract`）、`isValidUnitDuration`、`missingUnitMaterialSlots`。
- Produces:
  - `SessionStageRunInput`
  - `SessionStageBlocker = "model" | "skill" | "upstream" | "duration" | "materials"`
  - `buildSessionStageSystem(input): string`
  - `buildSessionStageUserMessage(input): string`
  - `resolveSessionStageBlockers(input): SessionStageBlocker[]`

- [ ] **Step 1: 写失败测试**

```ts
// apps/desktop/tests/unit/components/session-stage-run.test.ts
import { describe, expect, it } from "vitest";
import { createUnitMaterials } from "@prompthub/core/prompt-script-flow";
import {
  buildSessionStageSystem,
  buildSessionStageUserMessage,
  resolveSessionStageBlockers,
} from "../../../src/renderer/components/prompt/session-stage-run";

const base = {
  skillContent: "# Skill\nFollow the method.",
  upstream: "Outline v1",
  draft: "",
  shotCount: 6,
  durationSeconds: 8,
  materials: createUnitMaterials("text"),
};

it("adds the stage contract to the skill system", () => {
  const system = buildSessionStageSystem({ ...base, stage: "storyboard" });
  expect(system).toContain("Follow the method.");
  expect(system).toContain("exactly 6 shots");
});

it("passes upstream and draft into the user message", () => {
  const message = buildSessionStageUserMessage({
    ...base,
    stage: "storyboard",
    draft: "1. wide shot",
  });
  expect(message).toContain("Outline v1");
  expect(message).toContain("1. wide shot");
  expect(message).toContain("storyboard");
});

it("blocks a missing upstream, bad duration and missing unit slots", () => {
  expect(
    resolveSessionStageBlockers({ ...base, stage: "script", upstream: "", llmModelId: "m" }),
  ).toContain("upstream");
  expect(
    resolveSessionStageBlockers({ ...base, stage: "unit", durationSeconds: 16, llmModelId: "m" }),
  ).toContain("duration");
  const firstFrame = createUnitMaterials("first-frame");
  expect(
    resolveSessionStageBlockers({
      ...base,
      stage: "unit",
      materials: firstFrame,
      llmModelId: "m",
    }),
  ).toContain("materials");
  expect(
    resolveSessionStageBlockers({ ...base, stage: "unit", materials: firstFrame, llmModelId: "" }),
  ).toEqual(expect.arrayContaining(["model", "materials"]));
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-stage-run.test.ts`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现纯函数**

```ts
// apps/desktop/src/renderer/components/prompt/session-stage-run.ts
import { resolveStageContract } from "@prompthub/core/prompt-stage-contract";
import {
  isValidUnitDuration,
  missingUnitMaterialSlots,
  type PromptScriptStage,
  type PromptUnitMaterials,
} from "@prompthub/core/prompt-script-flow";

export interface SessionStageRunInput {
  stage: PromptScriptStage;
  skillContent: string;
  upstream: string;
  draft: string;
  shotCount: number;
  durationSeconds: number;
  materials: PromptUnitMaterials;
  llmModelId?: string;
}

export type SessionStageBlocker = "model" | "skill" | "upstream" | "duration" | "materials";

const STAGE_ORDER: PromptScriptStage[] = ["outline", "script", "storyboard", "unit"];

function contractInput(input: SessionStageRunInput) {
  return {
    prompt: input.draft.trim() || input.upstream.trim() || input.stage,
    mode: input.stage === "unit" ? ("video-text" as const) : ("expand" as const),
    skill: input.stage === "unit" ? ("minimaxH3" as const) : ("k2" as const),
    outputFormat: input.stage === "unit" ? ("h3" as const) : ("caption" as const),
    guidanceMode: "agent-led" as const,
    stage: input.stage,
    shotCount: input.shotCount,
    ...(input.stage === "unit"
      ? {
          video: { durationSeconds: input.durationSeconds, shotCount: input.shotCount },
          ...(input.materials.mode === "text" ? {} : { unitMaterials: input.materials }),
        }
      : {}),
  };
}

export function buildSessionStageSystem(input: SessionStageRunInput): string {
  const contract = resolveStageContract(contractInput(input));
  return [input.skillContent.trim(), contract?.system ?? ""].filter(Boolean).join("\n\n");
}

export function buildSessionStageUserMessage(input: SessionStageRunInput): string {
  const index = STAGE_ORDER.indexOf(input.stage);
  const upstreamStage = index > 0 ? STAGE_ORDER[index - 1] : null;
  return [
    upstreamStage && input.upstream.trim()
      ? `Upstream ${upstreamStage}:\n${input.upstream.trim()}`
      : "",
    input.draft.trim() ? `Current ${input.stage} draft:\n${input.draft.trim()}` : "",
    `Write only the final ${input.stage} text. Return no commentary and no markdown fences.`,
  ].filter(Boolean).join("\n\n");
}

export function resolveSessionStageBlockers(input: SessionStageRunInput): SessionStageBlocker[] {
  const blockers: SessionStageBlocker[] = [];
  if (!input.llmModelId?.trim()) blockers.push("model");
  if (!input.skillContent.trim()) blockers.push("skill");
  const index = STAGE_ORDER.indexOf(input.stage);
  if (index > 0 && !input.upstream.trim()) blockers.push("upstream");
  if (input.stage === "unit") {
    if (!isValidUnitDuration(input.durationSeconds)) blockers.push("duration");
    if (missingUnitMaterialSlots(input.materials).length > 0) blockers.push("materials");
  }
  return blockers;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-stage-run.test.ts`
Expected: PASS。

- [ ] **Step 5: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/renderer/components/prompt/session-stage-run.ts apps/desktop/tests/unit/components/session-stage-run.test.ts
git commit -m "feat(session): build stage prompts and blockers"
```

---

### Task 5: Session 聊天取消通道

**Files:**
- Modify: `packages/shared/constants/ipc-channels.ts`
- Modify: `packages/shared/types/prompt-session.ts`
- Modify: `apps/desktop/src/main/ipc/prompt-session.ipc.ts`
- Modify: `apps/desktop/src/main/services/prompt-session-service.ts`
- Modify: `apps/desktop/src/preload/api/prompt-session.ts`
- Modify: `apps/desktop/tests/helpers/window.ts`

**Interfaces:**
- Produces:
  - `PROMPT_SESSION_CHAT_CANCEL` channel
  - `PromptSessionChatReply.canceled?: boolean`
  - preload `promptSession.cancel(runId: string)`
  - `sendSessionChat(request, onEvent?, signal?)`

- [ ] **Step 1: 写失败测试**

```ts
// apps/desktop/tests/unit/components/session-stage-cancel.test.ts
import { describe, expect, it, vi } from "vitest";
import { installWindowMocks } from "../helpers/window";

describe("session chat cancel api", () => {
  it("exposes cancel by run id", async () => {
    const cancel = vi.fn().mockResolvedValue({ ok: true, data: { canceled: true } });
    installWindowMocks({ api: { promptSession: { cancel } } });
    await window.api.promptSession.cancel("run-1");
    expect(cancel).toHaveBeenCalledWith("run-1");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-stage-cancel.test.ts`
Expected: FAIL，`cancel` 不存在。

- [ ] **Step 3: 实现通道、信号与取消注册**

```ts
// packages/shared/constants/ipc-channels.ts
PROMPT_SESSION_CHAT_CANCEL: "prompt:session:chat:cancel",
```

```ts
// packages/shared/types/prompt-session.ts
export interface PromptSessionChatReply {
  content: string;
  truncated?: boolean;
  canceled?: boolean;
  stats?: PromptSessionStreamStats;
}
```

```ts
// prompt-session-service.ts
function createLlm(llmModelId?: string, timeoutMs = 180_000, signal?: AbortSignal) {
  const model = selectChatModel(llmModelId);
  return new OpenAiCompatiblePromptLlm({
    endpoint: model.apiUrl,
    model: model.model,
    apiKey: model.apiKey,
    timeoutMs,
    ...(signal ? { signal } : {}),
  });
}

export async function sendSessionChat(
  request: PromptSessionChatRequest,
  onEvent?: (event: PromptSessionChatStreamEvent) => void,
  signal?: AbortSignal,
): Promise<PromptSessionChatReply> {
  // 其余不变；createLlm(request.llmModelId, 900_000, signal)
}
```

```ts
// prompt-session.ipc.ts
const activeChatRuns = new Map<string, AbortController>();

ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_CHAT, (event, input: unknown) => {
  const request = chatRequestOf(input);
  const runId = request.runId?.trim();
  const controller = runId ? new AbortController() : undefined;
  if (runId && controller) activeChatRuns.set(runId, controller);
  return reply<PromptSessionChatReply>(async () => {
    try {
      return await sendSessionChat(
        request,
        runId
          ? (streamEvent) => {
              const envelope: PromptSessionChatStreamEnvelope = { runId, event: streamEvent };
              event.sender.send(IPC_CHANNELS.PROMPT_SESSION_CHAT_STREAM_EVENT, envelope);
            }
          : undefined,
        controller?.signal,
      );
    } catch (error) {
      if (controller?.signal.aborted) return { content: "", canceled: true };
      throw error;
    } finally {
      if (runId) activeChatRuns.delete(runId);
    }
  });
});

ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_CHAT_CANCEL, (_, input: unknown) => {
  if (typeof input !== "string" || !input.trim()) throw new Error("runId is required");
  activeChatRuns.get(input.trim())?.abort();
  return { canceled: true };
});
```

```ts
// preload/api/prompt-session.ts
cancel: (runId: string) =>
  ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_CHAT_CANCEL, runId) as Promise<
    PromptSessionIPCReply<{ canceled: boolean }>
  >,
```

- [ ] **Step 4: 更新 mock 并跑测试**

`tests/helpers/window.ts` 的 `promptSession` 增加 `cancel: vi.fn().mockResolvedValue({ ok: true, data: { canceled: true } })`。

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-stage-cancel.test.ts tests/unit/components/use-prompt-session.test.tsx`
Expected: PASS。

- [ ] **Step 5: 检查点（需授权后才提交）**

```bash
git add packages/shared apps/desktop/src/main apps/desktop/src/preload apps/desktop/tests
git commit -m "feat(session): allow canceling a chat run"
```

---

### Task 6: `useScriptFlow` 支持 flowId、重载与运行版本

**Files:**
- Modify: `apps/desktop/src/renderer/components/prompt/useScriptFlow.ts`
- Modify: `apps/desktop/src/renderer/components/prompt/script-flow-view.ts`
- Modify: `apps/desktop/tests/unit/components/use-script-flow-materials.test.ts`
- Create: `apps/desktop/tests/unit/components/use-script-flow-session.test.tsx`

**Interfaces:**
- Produces:
  - `useScriptFlow(flowId?: string): ScriptFlowState`
  - `flowId`、`reload()`、`flush()`、`loadVersionToDraft(text)`
  - `loadFailed: boolean`（读取失败时暂停自动保存）
  - `resetFlow(): Promise<void>`（删除当前 flow 后重载）
  - `saveVersion(text?, run?: PromptScriptRunSnapshot)`
  - `stageVersions` 返回项增加 `createdAt`、`basedOn`、`materials`、`run`

- [ ] **Step 1: 写失败测试**

```tsx
// apps/desktop/tests/unit/components/use-script-flow-session.test.tsx
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useScriptFlow } from "../../../src/renderer/components/prompt/useScriptFlow";

const getScriptFlow = vi.fn();
const saveScriptFlow = vi.fn(async (flow: unknown) => ({ ok: true as const, data: flow }));

const sessionFlow = {
  versions: {
    outline: [{ version: 1, text: "A", createdAt: "2026-12-02T00:00:00.000Z" }],
    script: [{ version: 1, text: "S", createdAt: "2026-12-02T00:01:00.000Z", basedOn: { outline: 1 } }],
    storyboard: [{ version: 1, text: "B", createdAt: "2026-12-02T00:02:00.000Z", basedOn: { script: 1 } }],
    unit: [],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  getScriptFlow.mockImplementation(async (flowId?: string) => ({
    ok: true as const,
    data: flowId === "session-a" ? sessionFlow : null,
  }));
  Object.defineProperty(window, "api", {
    configurable: true,
    value: { promptOrchestrator: { getScriptFlow, saveScriptFlow } },
  });
});

it("reloads when the flow id changes", async () => {
  const { result, rerender } = renderHook(({ id }: { id: string }) => useScriptFlow(id), {
    initialProps: { id: "draft" },
  });
  await waitFor(() => expect(getScriptFlow).toHaveBeenCalledWith("draft"));
  rerender({ id: "session-a" });
  await waitFor(() => expect(result.current.flow?.versions.outline[0].text).toBe("A"));
  expect(getScriptFlow).toHaveBeenLastCalledWith("session-a");
});

it("saves a version with run metadata and loads a version into the draft", async () => {
  const { result } = renderHook(() => useScriptFlow("session-a"));
  await waitFor(() => expect(result.current.flow).not.toBeNull());
  act(() => result.current.loadVersionToDraft("A"));
  expect(result.current.draft).toBe("A");

  await act(async () => {
    await result.current.saveVersion("0-8s wide.", {
      modelId: "m",
      durationSeconds: 8,
      generatedAt: "2026-12-02T00:00:00.000Z",
    });
  });
  const saved = saveScriptFlow.mock.calls.at(-1)?.[0] as {
    versions: { unit: Array<{ run?: { modelId?: string } }> };
  };
  expect(saved.versions.unit[0].run?.modelId).toBe("m");
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/use-script-flow-session.test.tsx`
Expected: FAIL，flowId 参数/方法不存在。

- [ ] **Step 3: 实现 hook 参数与状态重载**

关键改动：

```ts
import {
  scriptFlowDuration,
  setScriptFlowDuration,
} from "@prompthub/core/prompt-script-flow";
import { SCRIPT_FLOW_DRAFT_ID } from "@prompthub/shared/constants/prompt-script-flow";

export function useScriptFlow(
  flowId: string = SCRIPT_FLOW_DRAFT_ID,
): ScriptFlowState {
  // ...原有 state
  const [durationSeconds, setDurationState] = useState(scriptFlowDuration(null));
  const flowIdRef = useRef(flowId);

  const [loadFailed, setLoadFailed] = useState(false);
  const loadFailedRef = useRef(false);

  const loadFlow = useCallback(async (id: string) => {
    const reply = await window.api.promptOrchestrator.getScriptFlow(id);
    if (reply.ok !== true) {
      loadFailedRef.current = true;
      setLoadFailed(true);
      setError(reply.error.message);
      return;
    }
    loadFailedRef.current = false;
    setLoadFailed(false);
    flowRef.current = reply.data;
    setFlow(reply.data);
    if (reply.data) {
      setShotCountState(scriptFlowShotCount(reply.data));
      setMaterialsState(scriptFlowMaterials(reply.data));
      setDurationState(scriptFlowDuration(reply.data));
      setStage(nextScriptStage(reply.data) ?? "outline");
    }
  }, []);

  // 首次挂载和 flowId 变化都走同一条读取路径。
  useEffect(() => {
    if (flowIdRef.current === flowId && loaded.current) return;
    flowIdRef.current = flowId;
    loaded.current = true;
    flowRef.current = null;
    setFlow(null);
    setDraft("");
    setStage("outline");
    void loadFlow(flowId);
  }, [flowId, loadFlow]);

  const setDurationSeconds = useCallback((seconds: number) => {
    setDurationState(seconds);
    const updated = setScriptFlowDuration(flowRef.current ?? createScriptFlow(), seconds);
    applyFlow(updated);
    persistSoon(updated);
  }, [applyFlow, persistSoon]);

  const resetFlow = useCallback(async () => {
    await window.api.promptOrchestrator.deleteScriptFlow(flowIdRef.current);
    loadFailedRef.current = false;
    setLoadFailed(false);
    await loadFlow(flowIdRef.current);
  }, [loadFlow]);
}
```

`persistSoon` 开头增加 `if (loadFailedRef.current) return;`；读取失败后不写回，避免把坏行当空流程覆盖。`ScriptFlowState` 返回值增加 `loadFailed`、`resetFlow`。

实现时把原有“只在首次挂载读取”的 effect 删除，避免与上面的 effect 重复读取。

持久化与保存都传入 `flowIdRef.current`：

```ts
const reply = await window.api.promptOrchestrator.saveScriptFlow(next, flowIdRef.current);
```

`saveVersion` 增加参数并传给 `recordScriptStep`：

```ts
const saveVersion = useCallback(async (text?: string, run?: PromptScriptRunSnapshot) => {
  const result = recordScriptStep(current, {
    stage,
    text: text ?? draft,
    ...(run ? { run } : {}),
  });
  const reply = await window.api.promptOrchestrator.saveScriptFlow(result.flow, flowIdRef.current);
  // 其余保持
}, [applyFlow, draft, stage]);
```

`ScriptFlowState` 返回值增加 `durationSeconds`、`setDurationSeconds`、`flowId`、`loadFailed`、`resetFlow`、`reload`、`flush`、`loadVersionToDraft`；其中 `reload` 实现为 `() => loadFlow(flowIdRef.current)`。

新增：

```ts
const loadVersionToDraft = useCallback((text: string) => setDraft(text), []);

const flush = useCallback(async () => {
  if (!persistTimer.current) return;
  clearTimeout(persistTimer.current);
  persistTimer.current = null;
  const current = flowRef.current;
  if (!current) return;
  await window.api.promptOrchestrator.saveScriptFlow(current, flowIdRef.current);
}, []);
```

`stageVersions` 改为返回完整投影：

```ts
export function stageVersions(flow: PromptScriptFlow, stage: PromptScriptStage) {
  return [...flow.versions[stage]].reverse().map((item) => ({ ...item }));
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/use-script-flow-session.test.tsx tests/unit/components/use-script-flow-materials.test.ts tests/unit/components/script-flow-view.test.ts`
Expected: PASS；旧测试需把 `saveScriptFlow` 调用断言从 `(flow)` 改为 `(flow, "draft")`。

- [ ] **Step 5: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/renderer/components/prompt/useScriptFlow.ts apps/desktop/src/renderer/components/prompt/script-flow-view.ts apps/desktop/tests
git commit -m "refactor(flow): load and persist per flow id"
```

---

### Task 7: Session 流程生命周期（挂接、切换、删除）

**Files:**
- Create: `apps/desktop/src/renderer/components/prompt/useSessionFlow.ts`
- Modify: `apps/desktop/src/renderer/components/prompt/usePromptSession.ts`
- Create: `apps/desktop/tests/unit/components/use-session-flow.test.tsx`

**Interfaces:**
- Consumes: `useScriptFlow(flowId)`、`attachScriptFlow`、`deleteScriptFlow`。
- Produces:
  - `usePromptSession(..., { onSessionCreated?: (id: string) => void })`
  - `useSessionFlow(activeSessionId: string | null)` 返回 `ScriptFlowState & { attachToSession(id): Promise<void>; deleteFlow(id): Promise<void>; resetDraft(): Promise<void> }`

- [ ] **Step 1: 写失败测试**

```tsx
// apps/desktop/tests/unit/components/use-session-flow.test.tsx
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSessionFlow } from "../../../src/renderer/components/prompt/useSessionFlow";

const attachScriptFlow = vi.fn(async () => ({ ok: true as const, data: null }));

beforeEach(() => {
  Object.defineProperty(window, "api", {
    configurable: true,
    value: {
      promptOrchestrator: {
        getScriptFlow: vi.fn(async () => ({ ok: true as const, data: null })),
        saveScriptFlow: vi.fn(async (flow: unknown) => ({ ok: true as const, data: flow })),
        attachScriptFlow,
        deleteScriptFlow: vi.fn(async () => ({ ok: true as const, data: true })),
      },
    },
  });
});

it("attaches the draft once a session id exists", async () => {
  const { result } = renderHook(() => useSessionFlow(null));
  await act(async () => {
    await result.current.attachToSession("session-a");
  });
  expect(attachScriptFlow).toHaveBeenCalledWith("session-a");
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/use-session-flow.test.tsx`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现 wrapper 与保存回调**

```ts
// useSessionFlow.ts
import { useCallback } from "react";
import { SCRIPT_FLOW_DRAFT_ID } from "@prompthub/shared/constants/prompt-script-flow";
import { useScriptFlow } from "./useScriptFlow";

export function useSessionFlow(activeSessionId: string | null) {
  const flow = useScriptFlow(activeSessionId ?? SCRIPT_FLOW_DRAFT_ID);

  const attachToSession = useCallback(async (sessionId: string) => {
    await window.api.promptOrchestrator.attachScriptFlow(sessionId);
    await flow.reload();
  }, [flow]);

  const deleteFlow = useCallback(async (sessionId: string) => {
    await window.api.promptOrchestrator.deleteScriptFlow(sessionId);
  }, []);

  const resetDraft = useCallback(async () => {
    await window.api.promptOrchestrator.deleteScriptFlow(SCRIPT_FLOW_DRAFT_ID);
    await flow.reload();
  }, [flow]);

  return { ...flow, attachToSession, deleteFlow, resetDraft };
}
```

`usePromptSession` 的 options 增加 `onSessionCreated`，在保存返回新 id 时调用：

```ts
const previousId = activeSessionIdRef.current;
// saveHistory 成功后
if (!previousId && saved.id) options.onSessionCreated?.(saved.id);
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/use-session-flow.test.tsx tests/unit/components/use-prompt-session.test.tsx`
Expected: PASS。

- [ ] **Step 5: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/renderer/components/prompt/useSessionFlow.ts apps/desktop/src/renderer/components/prompt/usePromptSession.ts apps/desktop/tests
git commit -m "feat(session): attach flow to saved sessions"
```

---

### Task 8: 流程条、阶段卡片与单元素材界面

**Files:**
- Create: `apps/desktop/src/renderer/components/prompt/SessionFlowStrip.tsx`
- Create: `apps/desktop/src/renderer/components/prompt/SessionStageCard.tsx`
- Create: `apps/desktop/src/renderer/components/prompt/SessionUnitMaterials.tsx`
- Create: `apps/desktop/src/renderer/components/prompt/useSessionStageRun.ts`
- Modify: `apps/desktop/src/renderer/components/prompt/PromptSessionWorkbench.tsx`
- Create: `apps/desktop/tests/unit/components/session-flow-strip.test.tsx`
- Create: `apps/desktop/tests/unit/components/session-stage-card.test.tsx`

**Interfaces:**
- Consumes: Task 4 的 `buildSessionStageSystem/UserMessage/resolveSessionStageBlockers`、Task 6 的 flow state、Task 5 的 `promptSession.cancel`。
- Produces:
  - `SessionFlowStrip`：只负责四步切换与状态。
  - `SessionStageCard`：编辑、生成/改写、保存、历史抽屉、阻断提示。
  - `SessionUnitMaterials`：时长、素材模式、槽位回填/清除。
  - `useSessionStageRun({ llmModelId, skillContent, materialsText, contextTokens })`：
    `run(input, callbacks)`、`cancel()`、`running`、`draftText`、`error`、`canceled`、`stats`。
  - testid：
    `session-flow-strip`、`session-flow-stage-${stage}`、`session-stage-draft`、`session-stage-generate`、`session-stage-save`、`session-stage-history`、`session-stage-blockers`、`session-unit-duration`、`session-unit-material-mode`、`session-unit-slot-${kind}-${index ?? 0}`、`session-unit-run`。

- [ ] **Step 1: 写失败测试**

```tsx
// apps/desktop/tests/unit/components/session-flow-strip.test.tsx
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createScriptFlow, recordScriptStep } from "@prompthub/core/prompt-script-flow";
import { SessionFlowStrip } from "../../../src/renderer/components/prompt/SessionFlowStrip";
import { renderWithI18n } from "../../helpers/i18n";

it("shows stage status and switches the stage", async () => {
  const onStageChange = vi.fn();
  const flow = recordScriptStep(createScriptFlow(), {
    stage: "outline",
    text: "A courier.",
  }).flow;
  await renderWithI18n(
    <SessionFlowStrip flow={flow} stage="outline" onStageChange={onStageChange} />,
  );
  expect(screen.getByTestId("session-flow-stage-outline").getAttribute("data-status")).toBe("done");
  expect(screen.getByTestId("session-flow-stage-script").getAttribute("data-status")).toBe("next");
  fireEvent.click(screen.getByTestId("session-flow-stage-script"));
  expect(onStageChange).toHaveBeenCalledWith("script");
});
```

```tsx
// apps/desktop/tests/unit/components/session-stage-card.test.tsx
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createUnitMaterials } from "@prompthub/core/prompt-script-flow";
import { SessionStageCard } from "../../../src/renderer/components/prompt/SessionStageCard";
import { renderWithI18n } from "../../helpers/i18n";

it("disables unit run and names the missing slot", async () => {
  await renderWithI18n(
    <SessionStageCard
      stage="unit"
      draft=""
      upstream="分镜1 | ..."
      versions={[]}
      blockers={["materials"]}
      durationSeconds={8}
      materials={createUnitMaterials("first-frame")}
      onDraftChange={() => undefined}
      onGenerate={() => undefined}
      onSave={() => undefined}
      onLoadVersion={() => undefined}
      onDurationChange={() => undefined}
      onMaterialMode={() => undefined}
      onFillSlot={() => undefined}
      onClearSlot={() => undefined}
      running={false}
    />,
  );
  expect(screen.getByTestId("session-unit-run")).toBeDisabled();
  expect(screen.getByTestId("session-stage-blockers").textContent).toMatch(/first frame/i);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-flow-strip.test.tsx tests/unit/components/session-stage-card.test.tsx`
Expected: FAIL，组件不存在。

- [ ] **Step 3: 实现组件与运行 hook**

`SessionFlowStrip` 关键结构：

```tsx
const STAGES = ["outline", "script", "storyboard", "unit"] as const;

export function SessionFlowStrip({ flow, stage, onStageChange }: Props) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-border/60 px-3 py-1.5" data-testid="session-flow-strip">
      {STAGES.map((item) => {
        const status = flow ? scriptStageStatus(flow, item) : item === "outline" ? "next" : "empty";
        return (
          <button
            key={item}
            type="button"
            data-testid={`session-flow-stage-${item}`}
            data-status={status}
            aria-selected={stage === item}
            onClick={() => onStageChange(item)}
            className={`shrink-0 rounded-md px-2.5 py-1 text-xs ${stage === item ? "bg-primary/10 text-primary" : "text-muted-foreground"}`}
          >
            {t(`session.flow.stage.${item}`)}
            {status === "stale" && <span className="ml-1 text-amber-600">*</span>}
          </button>
        );
      })}
    </div>
  );
}
```

`useSessionStageRun` 的实现要点：

```ts
export function useSessionStageRun(options: {
  llmModelId: string;
  skillContent: string;
  materialsText: string;
  contextTokens: number;
}) {
  const [running, setRunning] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [error, setError] = useState("");
  const [canceled, setCanceled] = useState(false);
  const runIdRef = useRef<string | null>(null);

  const cancel = useCallback(async () => {
    const runId = runIdRef.current;
    if (!runId) return;
    await window.api.promptSession.cancel(runId);
  }, []);

  const run = useCallback(async (input: SessionStageRunInput, onComplete: (result: {
    text: string;
    truncated: boolean;
    canceled: boolean;
    run: PromptScriptRunSnapshot;
  }) => void) => {
    setError("");
    setCanceled(false);
    setDraftText("");
    const system = `${buildSessionStageSystem(input)}\n\n${options.materialsText}`.trim();
    const user = buildSessionStageUserMessage(input);
    const runId = crypto.randomUUID();
    runIdRef.current = runId;
    const startedAt = Date.now();
    setRunning(true);
    let text = "";
    try {
      const counted = await window.api.promptSession.countTokens({
        llmModelId: options.llmModelId,
        system,
        messages: [{ role: "user", content: user }],
      });
      const promptTokens = counted.ok === true ? counted.data.tokens : 0;
      if (promptTokens + 4096 > options.contextTokens) {
        setError("over-budget");
        return;
      }
      const reply = await window.api.promptSession.chat(
        {
          llmModelId: options.llmModelId,
          system,
          messages: [{ role: "user", content: user }],
          maxTokens: 4096,
          runId,
        },
        { onEvent: (event) => {
          if (event.type === "delta") {
            text += event.delta;
            setDraftText(text);
          }
        } },
      );
      if (reply.ok !== true) {
        setError(reply.error.message);
        return;
      }
      text = reply.data.content || text;
      setDraftText(text);
      const wasCanceled = reply.data.canceled === true;
      setCanceled(wasCanceled);
      onComplete({
        text,
        truncated: reply.data.truncated === true,
        canceled: wasCanceled,
        run: {
          modelId: options.llmModelId,
          ...(input.stage === "unit" ? { durationSeconds: input.durationSeconds } : {}),
          ...(promptTokens ? { budgetTotal: promptTokens + 4096 } : {}),
          contextTokens: options.contextTokens,
          elapsedMs: Date.now() - startedAt,
          generatedAt: new Date().toISOString(),
        },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      runIdRef.current = null;
      setRunning(false);
    }
  }, [options.contextTokens, options.llmModelId, options.materialsText]);

  return { run, cancel, running, draftText, error, canceled };
}
```

`SessionStageCard` 必须：
- `textarea data-testid="session-stage-draft"` 绑定 draft；
- 生成按钮 `session-stage-generate`，运行中显示停止按钮并调用 `onCancel`；
- 保存按钮 `session-stage-save`；
- 历史按钮 `session-stage-history` 打开抽屉，显示版本号、时间、run 摘要，点击调用 `onLoadVersion(version.text)`；
- 阻断列表 `session-stage-blockers`；阻断码必须映射到 i18n，并在 `materials` 时逐项列出缺失的槽位名称（首帧/尾帧/参考图 N），不能只显示内部码；运行 hook 的内部错误码（如 `OVER_BUDGET`）同样在卡片里映射为文案；
- `stage === "unit"` 时渲染 `SessionUnitMaterials`；
- 单元运行动作与普通“生成”共用 `session-stage-generate` 之外的 `session-unit-run`，两者都受 blockers 控制。
- `flow.loadFailed` 为真时，在卡片顶部显示读取失败提示和 `session-stage-reset` 按钮；点击调用 `flow.resetFlow()`。读取失败期间禁用生成与保存，避免覆盖坏数据。

`PromptSessionWorkbench` 集成：

```tsx
const flow = useSessionFlow(session.activeSessionId);
const stageRun = useSessionStageRun({
  llmModelId: session.llmModelId,
  skillContent: session.prepared?.content ?? "",
  materialsText: materials.materialsText,
  contextTokens: session.budget.contextTokens,
});
const stageRunInput = {
  stage: flow.stage,
  skillContent: session.prepared?.content ?? "",
  upstream: flow.stepContext,
  draft: flow.draft,
  shotCount: flow.shotCount,
  durationSeconds: flow.durationSeconds,
  materials: flow.materials,
  llmModelId: session.llmModelId,
};
// usePromptSession 调用处传 onSessionCreated: (id) => void flow.attachToSession(id)

<main className="flex min-h-0 min-w-0 flex-1 flex-col">
  <SessionFlowStrip flow={flow.flow} stage={flow.stage} onStageChange={flow.setStage} />
  <SessionStageCard
    stage={flow.stage}
    draft={stageRun.running ? stageRun.draftText : flow.draft}
    upstream={flow.stepContext}
    versions={flow.versions}
    blockers={resolveSessionStageBlockers({ ...stageRunInput, llmModelId: session.llmModelId, skillContent: session.prepared?.content ?? "" })}
    durationSeconds={flow.durationSeconds}
    materials={flow.materials}
    running={stageRun.running}
    onDraftChange={flow.setDraft}
    onGenerate={() => void stageRun.run(stageRunInput, async (result) => {
      if (result.canceled) {
        flow.setDraft(result.text);
        return;
      }
      await flow.saveVersion(result.text, result.run);
    })}
    onCancel={() => void stageRun.cancel()}
    onSave={() => void flow.saveVersion()}
    onLoadVersion={flow.loadVersionToDraft}
    onDurationChange={flow.setDurationSeconds}
    onMaterialMode={flow.setMaterialMode}
    onFillSlot={flow.fillMaterialSlot}
    onClearSlot={flow.clearMaterialSlot}
  />
  <div className="min-h-0 flex-1 overflow-y-auto p-4" data-testid="session-messages">
```

`flow` 需要新增 `durationSeconds` 与 `setDurationSeconds`（存入 `settings.materials` 之外的新 `settings.durationSeconds`，或直接复用 materials 的独立字段）。**实现选择：** 在 `PromptScriptSettings` 增加 `durationSeconds?: number`，`useScriptFlow` 提供 `durationSeconds`/`setDurationSeconds`，`setScriptFlowDuration` 写入并持久化；单元运行读取它。Task 3 的类型与 Task 6 的 hook 同步补上。

- [ ] **Step 4: 跑组件测试**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-flow-strip.test.tsx tests/unit/components/session-stage-card.test.tsx tests/unit/components/prompt-term-picker.test.tsx`
Expected: PASS。

- [ ] **Step 5: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/renderer/components/prompt apps/desktop/tests/unit/components
git commit -m "feat(session): add flow strip and unit stage card"
```

---

### Task 9: 会话删除、草稿保护和窄窗样式

**Files:**
- Modify: `apps/desktop/src/renderer/components/prompt/PromptSessionWorkbench.tsx`
- Modify: `apps/desktop/src/renderer/components/prompt/useSessionFlow.ts`
- Create: `apps/desktop/tests/unit/components/session-flow-lifecycle.test.tsx`

**Interfaces:**
- Consumes: `session.deleteSession(id)`、`flow.deleteFlow(id)`、`flow.resetDraft()`、`flow.flow`。
- Produces:
  - 删除会话后删除对应 flow；
  - 新会话时若草稿有版本，先确认再清理；
  - 窄窗流程条横向滚动、卡片与对话上下排。

- [ ] **Step 1: 写失败测试**

```tsx
// apps/desktop/tests/unit/components/session-flow-lifecycle.test.tsx
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSessionFlow } from "../../../src/renderer/components/prompt/useSessionFlow";

it("deletes the flow row for a removed session", async () => {
  const deleteScriptFlow = vi.fn(async () => ({ ok: true as const, data: true }));
  Object.defineProperty(window, "api", {
    configurable: true,
    value: {
      promptOrchestrator: {
        getScriptFlow: vi.fn(async () => ({ ok: true as const, data: null })),
        saveScriptFlow: vi.fn(),
        attachScriptFlow: vi.fn(),
        deleteScriptFlow,
      },
    },
  });
  const { result } = renderHook(() => useSessionFlow(null));
  await result.current.deleteFlow("session-a");
  expect(deleteScriptFlow).toHaveBeenCalledWith("session-a");
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-flow-lifecycle.test.tsx`
Expected: FAIL，deleteFlow 未接线或未调用。

- [ ] **Step 3: 实现工作台生命周期**

`PromptSessionWorkbench`：

```tsx
async function handleDelete(id: string): Promise<void> {
  const removed = await session.deleteSession(id);
  if (removed) await flow.deleteFlow(id);
}

async function handleNewSession(): Promise<void> {
  const hasDraft = Boolean(flow.flow && flow.flow.versions.outline.length + flow.flow.versions.script.length + flow.flow.versions.storyboard.length + flow.flow.versions.unit.length > 0);
  if (!session.activeSessionId && hasDraft) {
    const confirmed = window.confirm(t("session.flow.discardDraft"));
    if (!confirmed) return;
    await flow.resetDraft();
  }
  session.startNewSession();
}
```

把现有的“新建会话/删除会话”按钮回调替换为上面两个函数。

窄窗布局：
- 流程条已有 `overflow-x-auto`。
- `<main>` 保持 `flex-col`；卡片 `max-h-[45vh] overflow-y-auto`，对话 `min-h-0 flex-1`。
- 在 900px 宽度 e2e 中断言 `document.documentElement.scrollWidth <= window.innerWidth`。

- [ ] **Step 4: 跑测试**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-flow-lifecycle.test.tsx tests/unit/components/use-session-flow.test.tsx`
Expected: PASS。

- [ ] **Step 5: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/renderer/components/prompt apps/desktop/tests/unit/components
git commit -m "feat(session): guard draft and clean up session flows"
```

---

### Task 10: 七语言文案与真实窗口 e2e

**Files:**
- Modify: `apps/desktop/src/renderer/i18n/locales/{en,zh,zh-TW,ja,fr,de,es}.json`
- Create: `apps/desktop/tests/e2e/session-flow-ui.spec.ts`

**Interfaces:**
- Produces 新 i18n 键（全部 7 语言）：
  - `session.flow.title`
  - `session.flow.stage.{outline,script,storyboard,unit}`
  - `session.flow.status.{done,next,stale,empty}`
  - `session.flow.generate`、`session.flow.rewrite`、`session.flow.save`、`session.flow.history`
  - `session.flow.blocker.{model,skill,upstream,duration,materials}`
  - `session.flow.discardDraft`
  - `session.flow.unit.{duration,mode,mode.text,mode.firstFrame,mode.firstLast,mode.references,slot.firstFrame,slot.lastFrame,slot.reference,fill,clear,missing}`
  - `session.flow.runMeta`、`session.flow.truncated`
  - `session.flow.versionTitle`

中文示例：

```json
"flow": {
  "title": "单单元流程",
  "stage": { "outline": "大纲", "script": "剧本", "storyboard": "分镜", "unit": "单元" },
  "status": { "done": "已完成", "next": "下一步", "stale": "上游已更新", "empty": "未开始" },
  "generate": "生成",
  "rewrite": "改写",
  "save": "保存当前修改",
  "history": "历史版本",
  "blocker": {
    "model": "未选择模型",
    "skill": "未选择 Skill",
    "upstream": "缺少上游阶段内容",
    "duration": "单元时长需在 1–15 秒",
    "materials": "单元素材未补齐"
  },
  "discardDraft": "当前草稿还没有归属到会话，继续会清空。确定继续？",
  "unit": {
    "duration": "时长（秒）",
    "mode": "素材类型",
    "mode.text": "纯文本",
    "mode.firstFrame": "首帧",
    "mode.firstLast": "首尾帧",
    "mode.references": "参考图",
    "slot.firstFrame": "首帧",
    "slot.lastFrame": "尾帧",
    "slot.reference": "参考图 {{index}}",
    "fill": "回填",
    "clear": "清除",
    "missing": "缺失"
  },
  "runMeta": "模型 {{model}} · {{duration}}s{{truncated}}",
  "truncated": " · 已截断",
  "versionTitle": "第 {{version}} 版"
}
```

英文及其他语言按相同语义翻译，不得留空或复用中文。

- [ ] **Step 1: 写失败 e2e**

```ts
// apps/desktop/tests/e2e/session-flow-ui.spec.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication } from "@playwright/test";
import { closePromptHub, launchPromptHub, setAppSettings } from "./helpers/electron";

test("session shows the flow strip, saves a draft and blocks a unit without materials", async () => {
  test.setTimeout(180_000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-session-flow-"));
  const profile = path.join(root, "profile");
  let app: ElectronApplication | null = null;
  try {
    const launched = await launchPromptHub(null, { userDataDir: profile });
    app = launched.app;
    const page = launched.page;
    await setAppSettings(page, {
      language: "en",
      autoCheckUpdate: false,
      modelRouteDefaults: { mainText: "chat" },
      aiModels: [{
        id: "chat", type: "chat", provider: "openai", apiProtocol: "openai",
        apiKey: "test-key", apiUrl: "https://example.com/v1", model: "gpt-4o-mini",
        isDefault: true,
      }],
    });
    await page.getByRole("button", { name: "Session", exact: true }).click();
    await expect(page.getByTestId("session-flow-strip")).toBeVisible();
    await expect(page.getByTestId("session-flow-stage-outline")).toHaveAttribute("data-status", "next");

    await page.getByTestId("session-stage-draft").fill("A courier crosses a wet market.");
    await page.getByTestId("session-stage-save").click();
    await expect(page.getByTestId("session-flow-stage-outline")).toHaveAttribute("data-status", "done");

    await page.getByTestId("session-flow-stage-unit").click();
    await page.getByTestId("session-unit-material-mode").click();
    await page.getByRole("option", { name: "First frame" }).click();
    await expect(page.getByTestId("session-unit-run")).toBeDisabled();
    await expect(page.getByTestId("session-stage-blockers")).toContainText("materials");

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize({ width: 900, height: 1100 });
    });
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    if (app) await closePromptHub(app, profile).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 跑 e2e 确认失败**

Run: `pnpm --filter @prompthub/desktop exec playwright test tests/e2e/session-flow-ui.spec.ts`
Expected: FAIL，流程条/testid 不存在。

- [ ] **Step 3: 补齐文案与窄窗样式**

按上面的键补 7 个 locale；窄窗样式与 testid 在 Task 8/9 的组件里完成。跑：

```bash
pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/renderer-i18n-smoke.test.tsx
```

- [ ] **Step 4: 跑 e2e 确认通过**

Run: `pnpm --filter @prompthub/desktop build && pnpm --filter @prompthub/desktop exec playwright test tests/e2e/session-flow-ui.spec.ts`
Expected: PASS。

- [ ] **Step 5: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/renderer/i18n apps/desktop/tests/e2e/session-flow-ui.spec.ts
git commit -m "feat(session): localize and verify the unit flow"
```

---

### Task 11: 五次真实流程验收与实施记录

**Files:**
- Modify: `spec/changes/active/prompt-orchestrator-assistant/implementation.md`
- Modify: `spec/changes/active/prompt-orchestrator-assistant/plan.md`（链接本计划）
- Create: `outputs/session-flow-live-<stamp>/report.json`（运行产物，不入库）

**Interfaces:**
- Consumes: 已完成的 Session 流程、本地 NInfer 配置（`profile-ninfer/config/local-llama.json`）。
- Produces: 5 次真实流程记录（聚合 + 每次依赖/输出摘要），实施记录 5.65。

- [ ] **Step 1: 准备隔离数据与配置**

```bash
TASK_DIR="${TMPDIR:-/tmp}/prompthub-session-flow-live-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$TASK_DIR"
cp .userdata/profile-ninfer/config/local-llama.json "$TASK_DIR/local-llama.json"
cp .userdata/profile/data/prompthub.db "$TASK_DIR/source.db"
echo "$TASK_DIR"
```

- [ ] **Step 2: 用隔离 profile 跑 5 组流程**

在真实窗口内完成 5 组不同输入（多约束、身份、否定、长文本、素材依赖），每组：
1. 从空白新会话开始；
2. 依次生成大纲 → 剧本 → 分镜 → 单元；
3. 单元分别覆盖纯文本、首帧、首尾帧、参考图、缺失后回填；
4. 记录四步版本号、上游依据、缺失/截断/停止状态、输出字数与耗时；
5. 关闭并重开应用，确认四步与版本恢复。

- [ ] **Step 3: 验证失败与恢复**

每组至少覆盖一次失败或停止：模型错误、停止、截断、上游更新四类中轮换。
确认：失败不生成版本；停止留草稿；截断版本标记；上游过期提示出现。

- [ ] **Step 4: 写入实施记录**

在 `implementation.md` 追加 `#### 5.65 Session 单单元流程（2026-12-02）`，记录：
- 数据归属：draft → 会话迁移、删除清理；
- 版本：自动成版本、run 快照字段；
- UI：流程条、卡片、单元素材、窄窗；
- 验证：单元测试数量、e2e 名称、5 次真实流程的聚合结果与目录；
- 边界：多单元/全片/图片注入/质量对照未做；
- 回滚：旧代码只能看到草稿的限制。

- [ ] **Step 5: 全量定向检查**

```bash
pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-flow-strip.test.tsx tests/unit/components/session-stage-card.test.tsx tests/unit/components/use-script-flow-session.test.tsx tests/unit/components/use-session-flow.test.tsx tests/unit/main/prompt-script-flow-db.test.ts tests/unit/main/prompt-orchestrator-script-flow.test.ts
pnpm --filter @prompthub/desktop exec playwright test tests/e2e/session-flow-ui.spec.ts
pnpm typecheck
pnpm --filter @prompthub/desktop run typecheck:tests
pnpm --filter @prompthub/desktop build
pnpm lint:file-size
pnpm spec:test
```

Expected: 全部通过；任何既有 Windows 环境失败需在实施记录中单独列出，不能算通过。

- [ ] **Step 6: 检查点（需授权后才提交）**

```bash
git add spec/changes/active/prompt-orchestrator-assistant/design.md spec/changes/active/prompt-orchestrator-assistant/implementation.md spec/changes/active/prompt-orchestrator-assistant/plan.md spec/changes/active/prompt-orchestrator-assistant/branch4-single-unit-plan.md
git commit -m "feat(session): ship the single-unit flow"
```

---

## 自检

**Spec coverage**
- 会话归属与迁移 → Task 1/2/7/9。
- 阶段生成、单单元、自动版本、run 快照、停止/截断/过期 → Task 3/4/5/6/8。
- 界面、窄窗、素材槽、版本抽屉 → Task 8/9/10。
- 错误与恢复 → Task 1（迁移失败保留）、Task 5（取消）、Task 6（读取失败需补 UI 状态）、Task 9（草稿保护）。
- 验收与 5 次真实流程 → Task 10/11。

**已知需要实现时补齐的点**
- Task 6 的 `flow.reload()` 与读取失败状态需在实现时同时返回 `loadError`，由 `SessionStageCard` 显示并暂停自动保存。
- Task 8 引用的 `flow.setDurationSeconds` 与 `PromptScriptSettings.durationSeconds` 是 Task 3/6 的同一契约，实施时先加类型再加 UI。
- 所有新 i18n 键必须七语言齐全；英文之外的翻译不得留空或复用中文。