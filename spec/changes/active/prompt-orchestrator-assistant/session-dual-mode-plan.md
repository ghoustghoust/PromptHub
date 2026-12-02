# Session 双模式与可变流程（第 1 期）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 Session 从“常驻流程条 + 对话”改为“对话 / 制作流程”两个完整模式，并让流程由 Skill 的 `flow.json` 声明为 N 步线性模板（可跳过可选步骤）。

**Architecture:** 新流程使用独立的 v2 文档（模板快照 + 按步骤 id 的版本），存放于现有 `prompt_script_flow` 表：已保存会话沿用原始 session id，未保存会话使用 `session-draft`，避免与编排助手旧 v1 `draft` 冲突；旧会话的 v1 四阶段在读取时迁成“旧版四步”模板。渲染层新增 Session 专用流程 hook 与工作区，编排助手暂不动。

**Tech Stack:** Electron 33、React 18、TypeScript、Vitest、Playwright、SQLite（`packages/db`）、i18next。

**Spec:** [design.md](design.md)「Session 双模式与可变流程（2026-12-02 确认，第 1 期已实施）」

**Status:** 第 1 期 9 个任务已实施并本地提交（2026-12-02，未推送）；整支 review 的修复已并入
（运行归属与实例代次、不可读流程的显式重置、无流程会话的“开始流程”入口、跨 Skill 草稿不随会话
附着、准备失败在制作模式可见）。契约、真实运行证据与残余边界见 implementation 5.76。

## Global Constraints

- 本计划只做第 1 期：双模式 + Skill `flow.json` + N 步线性 + 可选跳过 + 旧流程迁移。
- **不做**多模态附件、上下文档位、编排助手收缩；这些属于后续计划。
- 第一版不支持条件分支/任意 DAG；`dependsOn` 只允许指向更早步骤，存成数组。
- 流程模板来自 Skill 目录的 `flow.json`；不执行 Skill 脚本，不写任意路径。
- 旧 v1 四阶段流程必须能打开、版本和 `basedOn` 不丢；迁移只发生在读取边界。
- 未保存会话的流程使用 `session-draft`；编排助手继续使用 `draft`，两者不得混用。
- 制作模式只在当前 Skill 有模板或会话已有旧流程时出现；没有模板只显示对话。
- 制作模式禁用 Skill 切换；换 Skill 需新建会话。
- 新 UI 文案必须七语言齐全；禁止硬编码用户可见中文。
- 禁止 `any`、`@ts-ignore`；参数化 SQL；新文件默认低于 1,000 行。
- **提交约束：** 用户未明确要求提交时，不执行 `git commit`/`push`。任务里的提交步骤是检查点。
- 已实现但未提交的 `prepareForStage`（阶段按需准备 Skill）属于本计划基线；Task 1 先把它和设计文档各自提交，再开始新代码。

---

### Task 1: 基线提交与计划文档

**Files:**
- Existing uncommitted: `apps/desktop/src/renderer/components/prompt/usePromptSession.ts`
- Existing uncommitted: `apps/desktop/src/renderer/components/prompt/PromptSessionWorkbench.tsx`
- Existing uncommitted: `apps/desktop/src/renderer/components/prompt/session-stage-run.ts`
- Existing uncommitted: `apps/desktop/tests/unit/components/session-stage-run.test.ts`
- Existing uncommitted: `apps/desktop/tests/unit/components/use-prompt-session.test.tsx`
- Existing uncommitted: `spec/changes/active/prompt-orchestrator-assistant/design.md`
- New: `spec/changes/active/prompt-orchestrator-assistant/session-dual-mode-plan.md`

**Interfaces:**
- Produces a clean baseline: `prepareForStage` fix committed; new design committed; no behavior change in this task.

- [x] **Step 1: 检查工作区**

```bash
git status --short
git diff --stat
```

Expected: 只看到 `prepareForStage` 相关文件和 design.md/本计划，无其他用户并行改动。

- [x] **Step 2: 跑基线验证**

```bash
pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-stage-run.test.ts tests/unit/components/use-prompt-session.test.tsx
pnpm typecheck
pnpm spec:test
```

Expected: 24 例通过；类型与 spec 检查通过。

- [x] **Step 3: 分两个提交（需用户已授权提交）**

```bash
git add apps/desktop/src/renderer/components/prompt/usePromptSession.ts apps/desktop/src/renderer/components/prompt/PromptSessionWorkbench.tsx apps/desktop/src/renderer/components/prompt/session-stage-run.ts apps/desktop/tests/unit/components/session-stage-run.test.ts apps/desktop/tests/unit/components/use-prompt-session.test.tsx
git commit -m "fix(session): prepare the selected skill on demand for stage runs"
git add spec/changes/active/prompt-orchestrator-assistant/design.md spec/changes/active/prompt-orchestrator-assistant/session-dual-mode-plan.md
git commit -m "docs(spec): define the session dual-mode and variable flow design"
```

- [x] **Step 4: 确认干净基线**

```bash
git status --short
```

Expected: 空。

---

### Task 2: v2 流程类型与模板校验

**Files:**
- Create: `packages/shared/types/prompt-flow.ts`
- Modify: `packages/shared/types/index.ts`
- Create: `packages/core/src/prompt-flow-template.ts`
- Modify: `packages/core/src/index.ts`
- Create: `packages/core/tests/prompt-flow-template.test.ts`

**Interfaces:**
- Produces:
  - `PromptFlowStepKind = "text" | "unit"`
  - `PromptFlowStep { id; title; kind; optional?; dependsOn: string[]; guidance?: string }`
  - `PromptFlowTemplate { id; title; version: number; steps: PromptFlowStep[] }`
  - `PromptFlowVersion { version; text; createdAt; basedOn?: Record<string, number>; materials?; run? }`
  - `PromptFlowStepSettings { shotCount?; durationSeconds?; materials? }`
  - `PromptFlow { schemaVersion: 2; template: PromptFlowTemplate; versions: Record<string, PromptFlowVersion[]>; settings?: Record<string, PromptFlowStepSettings>; skipped?: string[] }`
  - `parsePromptFlowTemplate(value: unknown): PromptFlowTemplate`（无效抛 `PromptFlowTemplateError`）
  - `PROMPT_FLOW_SCHEMA_VERSION = 2`

- [x] **Step 1: 写失败测试**

```ts
// packages/core/tests/prompt-flow-template.test.ts
import { describe, expect, it } from "vitest";
import {
  PromptFlowTemplateError,
  parsePromptFlowTemplate,
} from "../src/prompt-flow-template";

const valid = {
  id: "film",
  title: "影视制作",
  version: 1,
  steps: [
    { id: "outline", title: "大纲", kind: "text", dependsOn: [] },
    { id: "script", title: "剧本", kind: "text", dependsOn: ["outline"] },
    { id: "unit", title: "单元", kind: "unit", optional: true, dependsOn: ["script"] },
  ],
};

describe("parsePromptFlowTemplate", () => {
  it("accepts a linear N-step template with an optional unit", () => {
    expect(parsePromptFlowTemplate(valid)).toMatchObject({ id: "film" });
  });

  it("rejects duplicate ids, forward dependencies and empty steps", () => {
    expect(() => parsePromptFlowTemplate({ ...valid, steps: [] })).toThrow(PromptFlowTemplateError);
    expect(() =>
      parsePromptFlowTemplate({
        ...valid,
        steps: [
          { id: "a", title: "A", kind: "text", dependsOn: ["b"] },
          { id: "b", title: "B", kind: "text", dependsOn: [] },
        ],
      }),
    ).toThrow(/forward dependency|order/i);
    expect(() =>
      parsePromptFlowTemplate({
        ...valid,
        steps: [
          { id: "a", title: "A", kind: "text", dependsOn: [] },
          { id: "a", title: "B", kind: "text", dependsOn: [] },
        ],
      }),
    ).toThrow(/duplicate/i);
  });

  it("requires unit steps to be explicit and caps the template size", () => {
    const tooMany = {
      ...valid,
      steps: Array.from({ length: 31 }, (_, index) => ({
        id: `s${index}`,
        title: `S${index}`,
        kind: "text",
        dependsOn: [],
      })),
    };
    expect(() => parsePromptFlowTemplate(tooMany)).toThrow(/30/);
    expect(() =>
      parsePromptFlowTemplate({
        ...valid,
        steps: [{ id: "u", title: "U", kind: "unknown", dependsOn: [] }],
      }),
    ).toThrow(/kind/i);
  });
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run --root ../.. packages/core/tests/prompt-flow-template.test.ts`
Expected: FAIL，模块不存在。

- [x] **Step 3: 实现类型与校验**

```ts
// packages/shared/types/prompt-flow.ts
import type {
  PromptScriptRunSnapshot,
  PromptUnitMaterials,
} from "./prompt-orchestrator";

export const PROMPT_FLOW_SCHEMA_VERSION = 2 as const;

export type PromptFlowStepKind = "text" | "unit";

export interface PromptFlowStep {
  id: string;
  title: string;
  kind: PromptFlowStepKind;
  optional?: boolean;
  dependsOn: string[];
  guidance?: string;
}

export interface PromptFlowTemplate {
  id: string;
  title: string;
  version: number;
  steps: PromptFlowStep[];
}

export interface PromptFlowVersion {
  version: number;
  text: string;
  createdAt: string;
  basedOn?: Record<string, number>;
  materials?: PromptUnitMaterials;
  run?: PromptScriptRunSnapshot;
}

export interface PromptFlowStepSettings {
  shotCount?: number;
  durationSeconds?: number;
  materials?: PromptUnitMaterials;
}

export interface PromptFlow {
  schemaVersion: typeof PROMPT_FLOW_SCHEMA_VERSION;
  template: PromptFlowTemplate;
  versions: Record<string, PromptFlowVersion[]>;
  settings?: Record<string, PromptFlowStepSettings>;
  skipped?: string[];
}
```

在 `packages/shared/types/index.ts` 增加 `export * from "./prompt-flow";`。

```ts
// packages/core/src/prompt-flow-template.ts
import type { PromptFlowStep, PromptFlowTemplate } from "@prompthub/shared/types";

export class PromptFlowTemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromptFlowTemplateError";
  }
}

const STEP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const MAX_STEPS = 30;

export function parsePromptFlowTemplate(value: unknown): PromptFlowTemplate {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new PromptFlowTemplateError("Flow template must be an object");
  }
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || !STEP_ID.test(record.id)) {
    throw new PromptFlowTemplateError("Flow template id is invalid");
  }
  if (typeof record.title !== "string" || !record.title.trim()) {
    throw new PromptFlowTemplateError("Flow template title is required");
  }
  const version = record.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    throw new PromptFlowTemplateError("Flow template version must be a positive integer");
  }
  if (!Array.isArray(record.steps) || record.steps.length === 0) {
    throw new PromptFlowTemplateError("Flow template needs at least one step");
  }
  if (record.steps.length > MAX_STEPS) {
    throw new PromptFlowTemplateError(`Flow template cannot exceed ${MAX_STEPS} steps`);
  }
  const seen = new Set<string>();
  const steps: PromptFlowStep[] = [];
  record.steps.forEach((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new PromptFlowTemplateError(`Flow step ${index} is invalid`);
    }
    const step = raw as Record<string, unknown>;
    if (typeof step.id !== "string" || !STEP_ID.test(step.id)) {
      throw new PromptFlowTemplateError(`Flow step ${index} id is invalid`);
    }
    if (seen.has(step.id)) {
      throw new PromptFlowTemplateError(`Flow step id is duplicate: ${step.id}`);
    }
    seen.add(step.id);
    if (typeof step.title !== "string" || !step.title.trim()) {
      throw new PromptFlowTemplateError(`Flow step ${step.id} title is required`);
    }
    if (step.kind !== "text" && step.kind !== "unit") {
      throw new PromptFlowTemplateError(`Flow step ${step.id} kind is invalid`);
    }
    const dependsOn = step.dependsOn ?? [];
    if (!Array.isArray(dependsOn) || dependsOn.some((id) => typeof id !== "string")) {
      throw new PromptFlowTemplateError(`Flow step ${step.id} dependsOn is invalid`);
    }
    for (const dependency of dependsOn) {
      const at = steps.findIndex((entry) => entry.id === dependency);
      if (at < 0) throw new PromptFlowTemplateError(`Flow step ${step.id} has a forward dependency: ${dependency}`);
    }
    steps.push({
      id: step.id,
      title: step.title.trim(),
      kind: step.kind,
      ...(step.optional === true ? { optional: true } : {}),
      dependsOn: [...new Set(dependsOn)],
      ...(typeof step.guidance === "string" && step.guidance.trim()
        ? { guidance: step.guidance.trim() }
        : {}),
    });
  });
  return { id: record.id, title: record.title.trim(), version, steps };
}
```

在 `packages/core/src/index.ts` 增加 `export * from "./prompt-flow-template";`。

- [x] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @prompthub/desktop exec vitest run --root ../.. packages/core/tests/prompt-flow-template.test.ts`
Expected: PASS。

- [x] **Step 5: 检查点（需授权后才提交）**

```bash
git add packages/shared/types/prompt-flow.ts packages/shared/types/index.ts packages/core/src/prompt-flow-template.ts packages/core/src/index.ts packages/core/tests/prompt-flow-template.test.ts
git commit -m "feat(flow): define skill flow templates and validation"
```

---

### Task 3: v2 流程规则与 v1 迁移

**Files:**
- Create: `packages/core/src/prompt-flow.ts`
- Modify: `packages/core/src/index.ts`
- Create: `packages/core/tests/prompt-flow.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `PromptFlow`、`PromptFlowTemplate`、`PromptFlowVersion`、`PromptUnitMaterials`。
- Produces:
  - `createPromptFlow(template): PromptFlow`
  - `recordPromptFlowStep(flow, input): { flow; version }`
  - `currentPromptFlowVersion(flow, stepId): PromptFlowVersion | undefined`
  - `stalePromptFlowSteps(flow): string[]`
  - `nextPromptFlowStep(flow): string | null`
  - `skipPromptFlowStep(flow, stepId): PromptFlow`（仅 optional）
  - `unskipPromptFlowStep(flow, stepId): PromptFlow`
  - `migrateLegacyScriptFlow(value: unknown): PromptFlow | null`
  - `LEGACY_FLOW_TEMPLATE: PromptFlowTemplate`（旧版四步）

- [x] **Step 1: 写失败测试**

```ts
// packages/core/tests/prompt-flow.test.ts
import { describe, expect, it } from "vitest";
import {
  createPromptFlow,
  currentPromptFlowVersion,
  migrateLegacyScriptFlow,
  nextPromptFlowStep,
  recordPromptFlowStep,
  skipPromptFlowStep,
  stalePromptFlowSteps,
} from "../src/prompt-flow";
import { parsePromptFlowTemplate } from "../src/prompt-flow-template";

const template = parsePromptFlowTemplate({
  id: "writing",
  title: "写作",
  version: 1,
  steps: [
    { id: "outline", title: "提纲", kind: "text", dependsOn: [] },
    { id: "draft", title: "初稿", kind: "text", dependsOn: ["outline"] },
    { id: "polish", title: "润色", kind: "text", optional: true, dependsOn: ["draft"] },
    { id: "unit", title: "单元", kind: "unit", dependsOn: ["draft"] },
  ],
});

describe("prompt flow rules", () => {
  it("records N steps in order and tracks basedOn ids", () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A" }).flow;
    const draft = recordPromptFlowStep(flow, { stepId: "draft", text: "B" });
    expect(draft.version.basedOn).toEqual({ outline: 1 });
    expect(currentPromptFlowVersion(draft.flow, "draft")?.text).toBe("B");
    expect(nextPromptFlowStep(draft.flow)).toBe("polish");
  });

  it("skips an optional step and lets its dependents run", () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A" }).flow;
    flow = skipPromptFlowStep(flow, "draft");
    expect(flow.skipped).toContain("draft");
    const unit = recordPromptFlowStep(flow, { stepId: "unit", text: "U" });
    expect(unit.flow.skipped).toContain("draft");
    expect(unit.version.basedOn).toEqual({});
  });

  it("marks downstream steps stale when upstream changes", () => {
    let flow = createPromptFlow(template);
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A" }).flow;
    flow = recordPromptFlowStep(flow, { stepId: "draft", text: "B" }).flow;
    flow = recordPromptFlowStep(flow, { stepId: "outline", text: "A2" }).flow;
    expect(stalePromptFlowSteps(flow)).toContain("draft");
  });

  it("migrates the legacy four-stage flow without losing versions", () => {
    const migrated = migrateLegacyScriptFlow({
      versions: {
        outline: [{ version: 1, text: "O", createdAt: "2026-12-02T00:00:00.000Z" }],
        script: [{ version: 2, text: "S", createdAt: "2026-12-02T00:01:00.000Z", basedOn: { outline: 1 } }],
        storyboard: [],
        unit: [],
      },
      settings: { shotCount: 6, durationSeconds: 8 },
    });
    expect(migrated?.schemaVersion).toBe(2);
    expect(migrated?.template.id).toBe("legacy-four-stage");
    expect(migrated?.versions.script[0].basedOn).toEqual({ outline: 1 });
    expect(migrated?.settings?.storyboard.shotCount).toBe(6);
    expect(migrated?.settings?.unit.durationSeconds).toBe(8);
  });
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run --root ../.. packages/core/tests/prompt-flow.test.ts`
Expected: FAIL，模块不存在。

- [x] **Step 3: 实现规则与迁移**

```ts
// packages/core/src/prompt-flow.ts
import type {
  PromptFlow,
  PromptFlowStep,
  PromptFlowTemplate,
  PromptFlowVersion,
  PromptFlowStepSettings,
} from "@prompthub/shared/types";
import type { PromptScriptRunSnapshot, PromptUnitMaterials } from "@prompthub/shared/types";
import { parsePromptFlowTemplate } from "./prompt-flow-template";

export const LEGACY_FLOW_TEMPLATE: PromptFlowTemplate = {
  id: "legacy-four-stage",
  title: "旧版四步",
  version: 1,
  steps: [
    { id: "outline", title: "大纲", kind: "text", dependsOn: [] },
    { id: "script", title: "剧本", kind: "text", dependsOn: ["outline"] },
    { id: "storyboard", title: "分镜", kind: "text", dependsOn: ["script"] },
    { id: "unit", title: "单元", kind: "unit", dependsOn: ["storyboard"] },
  ],
};

export function createPromptFlow(template: PromptFlowTemplate): PromptFlow {
  const versions: Record<string, PromptFlowVersion[]> = {};
  for (const step of template.steps) versions[step.id] = [];
  return { schemaVersion: 2, template, versions };
}

export function currentPromptFlowVersion(
  flow: PromptFlow,
  stepId: string,
): PromptFlowVersion | undefined {
  const list = flow.versions[stepId];
  return list?.[list.length - 1];
}

function stepById(flow: PromptFlow, stepId: string): PromptFlowStep | undefined {
  return flow.template.steps.find((step) => step.id === stepId);
}

function dependencySatisfied(flow: PromptFlow, step: PromptFlowStep, stepId: string): boolean {
  if (flow.skipped?.includes(stepId) && !step.optional) return false;
  return step.dependsOn.every((id) => currentPromptFlowVersion(flow, id) !== undefined || flow.skipped?.includes(id));
}

export function recordPromptFlowStep(
  flow: PromptFlow,
  input: { stepId: string; text: string; now?: Date; run?: PromptScriptRunSnapshot },
): { flow: PromptFlow; version: PromptFlowVersion } {
  const step = stepById(flow, input.stepId);
  if (!step) throw new Error(`Unknown flow step: ${input.stepId}`);
  const text = input.text.trim();
  if (!text) throw new Error(`Flow step ${step.id} needs text`);
  if (!dependencySatisfied(flow, step, step.id)) {
    throw new Error(`Flow step ${step.id} has unfinished dependencies`);
  }
  const list = flow.versions[step.id] ?? [];
  const upstream: Record<string, number> = {};
  for (const dependency of step.dependsOn) {
    const version = currentPromptFlowVersion(flow, dependency);
    if (version) upstream[dependency] = version.version;
  }
  const settings = flow.settings?.[step.id];
  const version: PromptFlowVersion = {
    version: (list[list.length - 1]?.version ?? 0) + 1,
    text,
    createdAt: (input.now ?? new Date()).toISOString(),
    ...(Object.keys(upstream).length > 0 ? { basedOn: upstream } : {}),
    ...(step.kind === "unit" && settings?.materials ? { materials: settings.materials } : {}),
    ...(step.kind === "unit" && input.run ? { run: input.run } : {}),
  };
  return {
    flow: {
      ...flow,
      versions: { ...flow.versions, [step.id]: [...list, version] },
      skipped: (flow.skipped ?? []).filter((id) => id !== step.id),
    },
    version,
  };
}

export function stalePromptFlowSteps(flow: PromptFlow): string[] {
  const stale: string[] = [];
  for (const step of flow.template.steps) {
    const own = currentPromptFlowVersion(flow, step.id);
    if (!own) continue;
    for (const dependency of step.dependsOn) {
      const upstream = currentPromptFlowVersion(flow, dependency);
      if (upstream && own.basedOn?.[dependency] !== upstream.version) {
        stale.push(step.id);
        break;
      }
    }
  }
  return stale;
}

export function nextPromptFlowStep(flow: PromptFlow): string | null {
  const stale = new Set(stalePromptFlowSteps(flow));
  for (const step of flow.template.steps) {
    if (flow.skipped?.includes(step.id)) continue;
    if (!currentPromptFlowVersion(flow, step.id) || stale.has(step.id)) return step.id;
  }
  return null;
}

export function skipPromptFlowStep(flow: PromptFlow, stepId: string): PromptFlow {
  const step = stepById(flow, stepId);
  if (!step?.optional) throw new Error(`Flow step ${stepId} cannot be skipped`);
  return { ...flow, skipped: [...new Set([...(flow.skipped ?? []), stepId])] };
}

export function unskipPromptFlowStep(flow: PromptFlow, stepId: string): PromptFlow {
  return { ...flow, skipped: (flow.skipped ?? []).filter((id) => id !== stepId) };
}

export function migrateLegacyScriptFlow(value: unknown): PromptFlow | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.schemaVersion === 2) return value as PromptFlow;
  if (!record.versions || typeof record.versions !== "object") return null;
  const flow = createPromptFlow(LEGACY_FLOW_TEMPLATE);
  const legacy = record.versions as Record<string, unknown>;
  for (const step of LEGACY_FLOW_TEMPLATE.steps) {
    const list = Array.isArray(legacy[step.id]) ? (legacy[step.id] as PromptFlowVersion[]) : [];
    flow.versions[step.id] = list;
  }
  const settings = record.settings as Record<string, unknown> | undefined;
  if (settings) {
    flow.settings = {
      ...(typeof settings.shotCount === "number" ? { storyboard: { shotCount: settings.shotCount } } : {}),
      ...(settings.materials || typeof settings.durationSeconds === "number"
        ? {
            unit: {
              ...(typeof settings.durationSeconds === "number"
                ? { durationSeconds: settings.durationSeconds }
                : {}),
              ...(settings.materials ? { materials: settings.materials as PromptUnitMaterials } : {}),
            },
          }
        : {}),
    };
  }
  return flow;
}
```

在 `packages/core/src/index.ts` 增加 `export * from "./prompt-flow";`。

- [x] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @prompthub/desktop exec vitest run --root ../.. packages/core/tests/prompt-flow.test.ts packages/core/tests/prompt-flow-template.test.ts`
Expected: PASS。

- [x] **Step 5: 检查点（需授权后才提交）**

```bash
git add packages/core/src/prompt-flow.ts packages/core/src/index.ts packages/core/tests/prompt-flow.test.ts
git commit -m "feat(flow): add N-step flow rules and legacy migration"
```

---

### Task 4: Session 专用 v2 流程 API 与存储

**Files:**
- Modify: `packages/shared/constants/ipc-channels.ts`
- Create: `apps/desktop/src/main/services/prompt-session-flow-service.ts`
- Modify: `apps/desktop/src/main/ipc/prompt-session.ipc.ts`
- Modify: `apps/desktop/src/preload/api/prompt-session.ts`
- Create: `apps/desktop/tests/unit/main/prompt-session-flow-service.test.ts`

**Interfaces:**
- Consumes: Task 2/3 types and `migrateLegacyScriptFlow`、`PromptScriptFlowDB`。
- Produces:
  - `SESSION_FLOW_DRAFT_ID = "session-draft"`
  - main service `getSessionFlow(db, sessionId | null)`, `saveSessionFlow(db, sessionId | null, value)`, `moveSessionFlow(db, from, to)`
  - IPC channels `PROMPT_SESSION_FLOW_GET/SAVE/ATTACH`
  - preload `promptSession.getFlow(id?)` / `saveFlow(flow, id?)` / `attachFlow(id)`
  - 存储 id：未保存 `session-draft`；已保存沿用原始 session id（不加前缀），避免与编排助手 `draft` 冲突。
  - 会话保存成功后的 `attachFlow(sessionId)` 把 `session-draft` 移到该 session id。
  - 会话删除 handler 已按原始 session id 删除 flow，因此继续覆盖已保存的 v2 行。

- [x] **Step 1: 写失败测试**

```ts
// apps/desktop/tests/unit/main/prompt-session-flow-service.test.ts
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SCHEMA_TABLES } from "@prompthub/db";
import DatabaseAdapter from "../../../src/main/database/sqlite";
import {
  SESSION_FLOW_DRAFT_ID,
  getSessionFlow,
  saveSessionFlow,
} from "../../../src/main/services/prompt-session-flow-service";

let db: DatabaseAdapter.Database;
beforeEach(() => {
  db = new DatabaseAdapter(":memory:");
  db.exec(SCHEMA_TABLES);
});
afterEach(() => db.close());

const v2 = {
  schemaVersion: 2,
  template: { id: "film", title: "影视", version: 1, steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }] },
  versions: { a: [{ version: 1, text: "A", createdAt: "2026-12-02T00:00:00.000Z" }] },
};

describe("session flow service", () => {
  it("isolates the session draft from the orchestrator draft", () => {
    saveSessionFlow(db, null, v2);
    expect(getSessionFlow(db, null)).toMatchObject({ schemaVersion: 2 });
    const rows = db.all("SELECT id FROM prompt_script_flow ORDER BY id") as Array<{ id: string }>;
    expect(rows).toEqual([{ id: SESSION_FLOW_DRAFT_ID }]);
  });

  it("migrates a legacy four-stage row on read", () => {
    db.prepare(
      "INSERT INTO prompt_script_flow (id, flow_json, updated_at) VALUES (?, ?, 1)",
    ).run(
      "s1",
      JSON.stringify({ versions: { outline: [{ version: 1, text: "O", createdAt: "2026-12-02T00:00:00.000Z" }] } }),
    );
    expect(getSessionFlow(db, "s1")).toMatchObject({
      schemaVersion: 2,
      template: { id: "legacy-four-stage" },
      versions: { outline: [{ text: "O" }] },
    });
  });
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/main/prompt-session-flow-service.test.ts`
Expected: FAIL，模块不存在。

- [x] **Step 3: 实现服务、通道与 preload**

```ts
// packages/shared/constants/ipc-channels.ts
PROMPT_SESSION_FLOW_GET: "prompt:session:flow:get",
PROMPT_SESSION_FLOW_SAVE: "prompt:session:flow:save",
PROMPT_SESSION_FLOW_ATTACH: "prompt:session:flow:attach",
```

```ts
// apps/desktop/src/main/services/prompt-session-flow-service.ts
import type Database from "@prompthub/db/adapter";
import { PromptScriptFlowDB } from "@prompthub/db";
import { migrateLegacyScriptFlow } from "@prompthub/core";
import type { PromptFlow } from "@prompthub/shared/types";

export const SESSION_FLOW_DRAFT_ID = "session-draft";

function storageId(sessionId: string | null): string {
  if (!sessionId) return SESSION_FLOW_DRAFT_ID;
  const id = sessionId.trim();
  if (!id || id === SESSION_FLOW_DRAFT_ID) throw new Error("A saved session id is required");
  return id;
}

export function getSessionFlow(db: Database.Database, sessionId: string | null): PromptFlow | null {
  const store = new PromptScriptFlowDB(db);
  return migrateLegacyScriptFlow(store.get(storageId(sessionId)));
}

export function saveSessionFlow(
  db: Database.Database,
  sessionId: string | null,
  value: unknown,
): PromptFlow {
  const store = new PromptScriptFlowDB(db);
  const migrated = migrateLegacyScriptFlow(value);
  if (!migrated) throw new Error("Session flow must be a v2 object");
  store.save(migrated, storageId(sessionId));
  return migrated;
}

export function moveSessionFlow(db: Database.Database, sessionId: string): void {
  new PromptScriptFlowDB(db).move(SESSION_FLOW_DRAFT_ID, storageId(sessionId));
}
```

在 `prompt-session.ipc.ts` 注册三个 handler，id 用 `sessionIdOf`（GET/SAVE 允许 `null` 表示草稿），并导入服务：

```ts
ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_FLOW_GET, (_, input: unknown) =>
  reply(() => getSessionFlow(db, typeof input === "string" && input.trim() ? input : null)),
);
ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_FLOW_SAVE, (_, input: unknown) => {
  if (!input || typeof input !== "object") throw new Error("A session flow payload is required");
  const value = input as { flow?: unknown; id?: unknown };
  const id = typeof value.id === "string" && value.id.trim() ? value.id : null;
  return reply(() => saveSessionFlow(db, id, value.flow));
});
ipcMain.handle(IPC_CHANNELS.PROMPT_SESSION_FLOW_ATTACH, (_, input: unknown) =>
  reply(() => {
    const id = sessionIdOf(input);
    moveSessionFlow(db, id);
    return getSessionFlow(db, id);
  }),
);
```

preload：

```ts
getFlow: (id?: string | null) =>
  ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_FLOW_GET, id ?? null) as Promise<
    PromptSessionIPCReply<PromptFlow | null>
  >,
saveFlow: (flow: PromptFlow, id?: string | null) =>
  ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_FLOW_SAVE, { flow, id: id ?? null }) as Promise<
    PromptSessionIPCReply<PromptFlow>
  >,
attachFlow: (id: string) =>
  ipcRenderer.invoke(IPC_CHANNELS.PROMPT_SESSION_FLOW_ATTACH, id) as Promise<
    PromptSessionIPCReply<PromptFlow | null>
  >,
```

- [x] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/main/prompt-session-flow-service.test.ts tests/unit/main/prompt-session-chat-cancel.test.ts`
Expected: PASS。

- [x] **Step 5: 检查点（需授权后才提交）**

```bash
git add packages/shared/constants/ipc-channels.ts apps/desktop/src/main/services/prompt-session-flow-service.ts apps/desktop/src/main/ipc/prompt-session.ipc.ts apps/desktop/src/preload/api/prompt-session.ts apps/desktop/tests/unit/main/prompt-session-flow-service.test.ts
git commit -m "feat(session): store v2 session flows separately from the orchestrator draft"
```

---

### Task 5: Skill `flow.json` 读取

**Files:**
- Create: `apps/desktop/src/main/services/session-flow-template-service.ts`
- Modify: `packages/shared/constants/ipc-channels.ts`
- Modify: `apps/desktop/src/main/ipc/prompt-session.ipc.ts`
- Modify: `apps/desktop/src/preload/api/prompt-session.ts`
- Create: `apps/desktop/tests/unit/main/session-flow-template-service.test.ts`
- Create fixture: `apps/desktop/tests/fixtures/session-flow-skill/flow.json`

**Interfaces:**
- Consumes: `parsePromptFlowTemplate`、现有 `PromptKnowledgeDB` 与 skill 文件读取。
- Produces:
  - `readSessionFlowTemplate(knowledge, packId): PromptFlowTemplate | null`（`flow.json` 不存在返回 null）
  - IPC `PROMPT_SESSION_FLOW_TEMPLATE`
  - preload `promptSession.flowTemplate(packId)`
- 非法模板抛出带文件路径/字段的英文错误；不执行任何脚本。
- 只有“文件路径不存在”映射为 null，由文件读取方导出的类型化错误（`SESSION_SKILL_FILE_NOT_FOUND`）判定，不匹配提示文案；`flow.json` 是目录或不可读、pack 不存在、路径越界都报错，避免把损坏的 Skill 当成“未声明流程”。

- [x] **Step 1: 写失败测试**

```ts
// apps/desktop/tests/unit/main/session-flow-template-service.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PromptKnowledgeDB, migratePromptKnowledge } from "@prompthub/db";
import { SCHEMA_TABLES } from "@prompthub/db";
import type {
  PromptKnowledgeModule,
  PromptKnowledgePack,
} from "@prompthub/shared/types";
import DatabaseAdapter from "../../../src/main/database/sqlite";
import { readSessionFlowTemplate } from "../../../src/main/services/session-flow-template-service";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function pack(root: string): PromptKnowledgePack {
  return {
    id: "demo-pack",
    name: "Demo Skill",
    kind: "skill",
    sourcePath: root,
    sourceHash: "hash",
    version: "1.0.0",
    status: "ready",
    createdAt: 1,
    updatedAt: 1,
  };
}

function module(): PromptKnowledgeModule {
  return {
    id: "module-skill",
    packId: "demo-pack",
    moduleKey: "SKILL.md",
    title: "SKILL",
    category: "knowledge",
    priority: "P0",
    role: "knowledge",
    contractGroups: [],
    layer: "P",
    triggers: [],
    dependsOn: [],
    content: "demo",
    contentHash: "hash",
    tokens: 1,
    ord: 0,
  };
}

function createKnowledge(root: string): { db: DatabaseAdapter.Database; knowledge: PromptKnowledgeDB } {
  const db = new DatabaseAdapter(":memory:");
  db.exec(SCHEMA_TABLES);
  migratePromptKnowledge(db);
  const knowledge = new PromptKnowledgeDB(db);
  knowledge.createPack(pack(root), [module()]);
  return { db, knowledge };
}

describe("readSessionFlowTemplate", () => {
  it("reads and validates flow.json from the skill directory", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompt-flow-skill-"));
    roots.push(root);
    fs.writeFileSync(path.join(root, "SKILL.md"), "---\nname: demo\n---\n");
    fs.writeFileSync(path.join(root, "flow.json"), JSON.stringify({
      id: "demo-flow",
      title: "Demo",
      version: 1,
      steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }],
    }));
    const { db, knowledge } = createKnowledge(root);
    expect(readSessionFlowTemplate(knowledge, "demo-pack")).toMatchObject({ id: "demo-flow" });
    db.close();
  });

  it("returns null when flow.json is absent and rejects invalid JSON", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompt-flow-skill-"));
    roots.push(root);
    fs.writeFileSync(path.join(root, "SKILL.md"), "---\nname: demo\n---\n");
    const first = createKnowledge(root);
    expect(readSessionFlowTemplate(first.knowledge, "demo-pack")).toBeNull();
    first.db.close();

    fs.writeFileSync(path.join(root, "flow.json"), "{not json");
    const second = createKnowledge(root);
    expect(() => readSessionFlowTemplate(second.knowledge, "demo-pack")).toThrow(/JSON/i);
    second.db.close();
  });
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/main/session-flow-template-service.test.ts`
Expected: FAIL，模块不存在。

- [x] **Step 3: 实现读取与校验**

```ts
// session-flow-template-service.ts
import type { PromptKnowledgeDB } from "@prompthub/db";
import { parsePromptFlowTemplate } from "@prompthub/core";
import type { PromptFlowTemplate } from "@prompthub/shared/types";
import { readSessionSkillFile } from "./prompt-session-service";

export function readSessionFlowTemplate(
  knowledge: PromptKnowledgeDB,
  packId: string,
): PromptFlowTemplate | null {
  let content: string;
  try {
    content = readSessionSkillFile(knowledge, packId, "flow.json").content;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (/was not found/i.test(message)) return null;
    throw cause;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error(`Skill flow.json is not valid JSON: ${packId}`);
  }
  return parsePromptFlowTemplate(parsed);
}
```

若 `readSessionSkillFile` 对缺失文件抛错类型可区分，只把“文件不存在”当 null，其它错误继续抛出。

新增通道并在 preload 暴露：

```ts
PROMPT_SESSION_FLOW_TEMPLATE: "prompt:session:flow:template",
```

- [x] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/main/session-flow-template-service.test.ts`
Expected: PASS。

- [x] **Step 5: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/main/services/session-flow-template-service.ts packages/shared/constants/ipc-channels.ts apps/desktop/src/main/ipc/prompt-session.ipc.ts apps/desktop/src/preload/api/prompt-session.ts apps/desktop/tests/unit/main/session-flow-template-service.test.ts apps/desktop/tests/fixtures/session-flow-skill/flow.json
git commit -m "feat(session): load skill-declared flow templates"
```

---

### Task 6: 渲染层 v2 流程 hook

**Files:**
- Create: `apps/desktop/src/renderer/components/prompt/usePromptFlow.ts`
- Create: `apps/desktop/src/renderer/components/prompt/prompt-flow-write-queue.ts`
- Create: `apps/desktop/tests/unit/components/use-prompt-flow.test.tsx`
- Create: `apps/desktop/tests/unit/components/prompt-flow-write-queue.test.ts`
- Modify: `packages/core/src/prompt-flow.ts`（导出 `canStartPromptFlowStep`）
- Modify: `packages/core/tests/prompt-flow.test.ts`
- Modify: `apps/desktop/tests/helpers/window.ts`

**Interfaces:**
- Consumes: `promptSession.getFlow/saveFlow/flowTemplate`、Task 2/3 core。
- Produces `PromptFlowState`:
  - `flow`、`template`、`stepId`、`step`、`draft`（按步骤）、`versions(stepId)`
  - `loadFailed`、`error`、`saving`
  - `setStep`、`setDraft`、`saveVersion(text?, run?)`、`loadVersionToDraft`
  - `settings(stepId): PromptFlowStepSettings`、`setStepSettings(stepId, patch)`
  - `skipStep(id)`、`unskipStep(id)`、`canRun(stepId)`、`nextStep`
  - `createFromTemplate(template)`（新会话进入制作模式时）
  - `loadTemplate(packId)`、`attachToSession(id)`、`reload()`、`reset()`（Task 8 接入）
- 未保存会话用 `null` id（服务内部映射 `session-draft`）；已保存用 session id。
- 切换 flowId 时清空当前状态并重载；读取失败冻结写入。
- `template` 先取 flow 自带模板，再取当前 Skill 的 `flow.json`；`beginScope` 不清 Skill 模板，它属于所选 Skill 而非某个会话。
- `canRun(stepId)` 与 `recordPromptFlowStep` 共用 core 的 `canStartPromptFlowStep`：依赖还没有版本即不可运行，必需步骤被列进 `skipped` 时同样不可运行，未知步骤返回 false，避免 UI 允许运行而写入被拒。
- `saveVersion` 在写入前先采用新版本，并发的设置写入才不会基于旧文档把该版本丢掉；只把被保存步骤的草稿更新为版本正文；写入未落地时切换 flowId 的回包按代次丢弃。失败时本地仍保留该版本，重试会追加下一个版本号。草稿同时保存在 ref 中，同一 tick 内的 `setDraft` 后立即 `saveVersion` 会保存刚输入的文本。
- `saving` 只属于当前代次：`beginScope`/`createFromTemplate` 递增代次时清零，在途旧写入的回包既不会把它重新置起，也不会误清同代次的新写入。
- `attachToSession` 先等待在途写入再移动 draft，避免移动后又被旧 id 的写入重建；移动后按切换 id 的规则清空本地草稿，并以移动回包作为该会话的权威流程状态，不再二次读取。回包为 `{ ok: true, data: null }` 表示没有可移动的 draft：改为读取目标会话作为权威状态并返回 false，本地存在流程时明确报告未移动，不把空 scope 当作移动成功。
- `flowId` 是状态而不只来自 prop：adopt（移动或显式切换）时更新，供调用方在当前渲染内读到新 owner；`setStep` 忽略当前 flow 没有的步骤；同一代次的多次读取按读取序号丢弃较早的回包。
- `reload()` 保留未提交草稿重读；`reset()` 丢弃本地状态后重读；两者都不写库。`loadFailed` 期间 `saveVersion`/`skipStep`/`unskipStep`/`setStepSettings`/`createFromTemplate` 一律拒绝并保留读取错误文案。
- 写入队列、代次令牌、`saving` 计数与移动前的在途写入等待都在 `prompt-flow-write-queue.ts`，并有独立单测；hook 只编排读取、状态与 core 规则。hook 仍约 490 行，其中约 90 行是导出的 `PromptFlowState` 合约类型，其余是必须原子更新的会话状态（flow、stepId、按步骤草稿、settings、template、loadFailed）；再拆会把同一状态分散到多个模块，后续行为继续按职责放进 write queue。

- [x] **Step 1: 写失败测试**

```tsx
// apps/desktop/tests/unit/components/use-prompt-flow.test.tsx
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { parsePromptFlowTemplate } from "@prompthub/core";
import { usePromptFlow } from "../../../src/renderer/components/prompt/usePromptFlow";

const template = parsePromptFlowTemplate({
  id: "demo",
  title: "Demo",
  version: 1,
  steps: [
    { id: "a", title: "A", kind: "text", dependsOn: [] },
    { id: "b", title: "B", kind: "text", optional: true, dependsOn: ["a"] },
  ],
});

describe("usePromptFlow", () => {
  it("creates an N-step flow from a template and saves under the session id", async () => {
    const saveFlow = vi.fn(async (flow: unknown) => ({ ok: true as const, data: flow }));
    Object.defineProperty(window, "api", {
      configurable: true,
      value: {
        promptSession: {
          getFlow: vi.fn(async () => ({ ok: true as const, data: null })),
          saveFlow,
          flowTemplate: vi.fn(async () => ({ ok: true as const, data: template })),
        },
      },
    });
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.loadFailed).toBe(false));
    act(() => result.current.createFromTemplate(template));
    act(() => result.current.setStep("a"));
    act(() => result.current.setDraft("A text"));
    await act(async () => {
      await result.current.saveVersion();
    });
    const saved = saveFlow.mock.calls.at(-1)?.[0] as { versions: { a: unknown[] } };
    expect(saved.versions.a).toHaveLength(1);
  });
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/use-prompt-flow.test.tsx`
Expected: FAIL，模块不存在。

- [x] **Step 3: 实现 hook**

实现要点：

```ts
const [flow, setFlow] = useState<PromptFlow | null>(null);
const [stepId, setStepIdState] = useState<string>("");
const [drafts, setDrafts] = useState<Record<string, string>>({});
const flowRef = useRef<PromptFlow | null>(null);
const flowIdRef = useRef<string | null>(sessionId);
const loadFailedRef = useRef(false);

const loadFlow = useCallback(async (id: string | null) => {
  const reply = await window.api.promptSession.getFlow(id);
  if (reply.ok !== true) {
    loadFailedRef.current = true;
    setLoadFailed(true);
    setError(reply.error.message);
    return;
  }
  loadFailedRef.current = false;
  setLoadFailed(false);
  setError("");
  flowRef.current = reply.data;
  setFlow(reply.data);
  setStepIdState((current) => current || reply.data?.template.steps[0]?.id || "");
}, []);

const createFromTemplate = useCallback((template: PromptFlowTemplate) => {
  const created = createPromptFlow(template);
  flowRef.current = created;
  setFlow(created);
  setDrafts({});
  setStepIdState(template.steps[0]?.id ?? "");
  void window.api.promptSession.saveFlow(created, flowIdRef.current);
}, []);

const setDraft = useCallback((text: string) => {
  setDrafts((current) => ({ ...current, [stepId]: text }));
}, [stepId]);

const saveVersion = useCallback(async (text?: string, run?: PromptScriptRunSnapshot) => {
  const current = flowRef.current;
  if (!current || loadFailedRef.current) return;
  const result = recordPromptFlowStep(current, {
    stepId,
    text: text ?? drafts[stepId] ?? "",
    ...(run ? { run } : {}),
  });
  const reply = await window.api.promptSession.saveFlow(result.flow, flowIdRef.current);
  if (reply.ok !== true) { setError(reply.error.message); return; }
  flowRef.current = reply.data;
  setFlow(reply.data);
  setDrafts((currentDrafts) => ({ ...currentDrafts, [stepId]: result.version.text }));
}, [drafts, stepId]);

const skipStep = useCallback((id: string) => {
  if (!flowRef.current) return;
  const next = skipPromptFlowStep(flowRef.current, id);
  flowRef.current = next;
  setFlow(next);
  void window.api.promptSession.saveFlow(next, flowIdRef.current);
}, []);

const setStepSettings = useCallback((id: string, patch: PromptFlowStepSettings) => {
  const current = flowRef.current;
  if (!current) return;
  const next: PromptFlow = {
    ...current,
    settings: { ...current.settings, [id]: { ...current.settings?.[id], ...patch } },
  };
  flowRef.current = next;
  setFlow(next);
  void window.api.promptSession.saveFlow(next, flowIdRef.current);
}, []);

const settings = useCallback((id: string): PromptFlowStepSettings =>
  flowRef.current?.settings?.[id] ?? {}, []);
```

`saveVersion` 需要用 `settings(stepId)` 里的 unit 设置来记录 materials/duration；`canRun` 检查 `dependsOn` 是否都有版本或被跳过；`nextStep` 用核心 `nextPromptFlowStep`。

返回值包含 `template: flow?.template ?? null`、`versions: (id) => ...`、`canRun`（依赖满足或已跳过）、`nextStep: flow ? nextPromptFlowStep(flow) : null`、`loadFailed`、`error`、`saving`。

- [x] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/use-prompt-flow.test.tsx tests/unit/components/use-script-flow-session.test.tsx`
Expected: PASS。

- [x] **Step 5: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/renderer/components/prompt/usePromptFlow.ts apps/desktop/src/renderer/components/prompt/prompt-flow-write-queue.ts apps/desktop/tests/unit/components/use-prompt-flow.test.tsx apps/desktop/tests/unit/components/prompt-flow-write-queue.test.ts apps/desktop/tests/helpers/window.ts
git commit -m "feat(session): add the v2 flow state hook"
```

---

### Task 7: Session 双模式与制作工作区

**Files:**
- Create: `apps/desktop/src/renderer/components/prompt/SessionModeTabs.tsx`
- Create: `apps/desktop/src/renderer/components/prompt/SessionFlowStepRail.tsx`
- Create: `apps/desktop/src/renderer/components/prompt/SessionFlowStepCard.tsx`
- Create: `apps/desktop/src/renderer/components/prompt/session-flow-step-run.ts`
- Modify: `apps/desktop/src/renderer/components/prompt/useSessionStageRun.ts`（改为通用步骤运行）
- Modify: `apps/desktop/src/renderer/components/prompt/PromptSessionWorkbench.tsx`
- Delete: `apps/desktop/src/renderer/components/prompt/SessionFlowStrip.tsx`、`SessionStageCard.tsx`（旧固定四阶段组件）
- Delete/replace tests: `session-flow-strip.test.tsx`、`session-stage-card.test.tsx`、`session-stage-run.test.ts` 中的固定阶段断言迁到新组件/新 helper
- Create: `apps/desktop/tests/unit/components/session-flow-workspace.test.tsx`
- Create: `apps/desktop/tests/unit/components/session-flow-step-run.test.ts`

**Interfaces:**
- Consumes: `usePromptFlow`、Task 2 的 `PromptFlowStep`、Task 3 的 `currentPromptFlowVersion`/`stalePromptFlowSteps`。
- Produces:
  - `SessionFlowStepRunInput { step; skillContent; skillSelected; upstream; draft; settings; llmModelId }`
  - `buildFlowStepSystem(input): string`
  - `buildFlowStepUserMessage(input): string`
  - `resolveFlowStepBlockers(input): Array<"model"|"skill"|"dependency"|"duration"|"materials">`
  - `useSessionStageRun` 接受通用 `SessionFlowStepRunInput`，不再依赖固定 `PromptScriptStage`。
- Produces:
  - Session 顶部 `session-mode-chat` / `session-mode-flow` 两个按钮。
  - 制作模式：`session-flow-step-rail` + `session-flow-step-${id}` + `session-flow-step-card`。
  - 对话模式保持现有消息、composer、素材抽屉。
  - 只有 `flow.template` 或 `flow.flow` 存在时显示制作模式。
- 旧的 `SessionStageCard` 测试改为 `SessionFlowStepCard`；旧的固定四阶段 strip 从 Session 移除，组件文件删除或保留给未迁移的测试前先确认无引用。

- [x] **Step 1: 写失败测试**

```tsx
// apps/desktop/tests/unit/components/session-flow-workspace.test.tsx
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { parsePromptFlowTemplate } from "@prompthub/core";
import { SessionModeTabs } from "../../../src/renderer/components/prompt/SessionModeTabs";
import { SessionFlowStepRail } from "../../../src/renderer/components/prompt/SessionFlowStepRail";
import { renderWithI18n } from "../../helpers/i18n";

const template = parsePromptFlowTemplate({
  id: "demo",
  title: "Demo",
  version: 1,
  steps: [
    { id: "a", title: "A", kind: "text", dependsOn: [] },
    { id: "b", title: "B", kind: "text", optional: true, dependsOn: ["a"] },
  ],
});

it("switches full modes and renders N steps from the template", async () => {
  const onMode = vi.fn();
  await renderWithI18n(
    <SessionModeTabs mode="chat" hasFlow onModeChange={onMode} />,
  );
  fireEvent.click(screen.getByTestId("session-mode-flow"));
  expect(onMode).toHaveBeenCalledWith("flow");

  await renderWithI18n(
    <SessionFlowStepRail
      steps={template.steps}
      currentStepId="a"
      skipped={[]}
      stale={[]}
      onSelect={() => undefined}
    />,
  );
  expect(screen.getByTestId("session-flow-step-a")).toBeTruthy();
  expect(screen.getByTestId("session-flow-step-b")).toBeTruthy();
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-flow-workspace.test.tsx`
Expected: FAIL，组件不存在。

- [x] **Step 3: 实现模式切换与工作区**

`SessionModeTabs`：

```tsx
export function SessionModeTabs({ mode, hasFlow, onModeChange }: Props) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-1" data-testid="session-mode-tabs">
      <button
        type="button"
        data-testid="session-mode-chat"
        aria-pressed={mode === "chat"}
        onClick={() => onModeChange("chat")}
        className={...}
      >{t("session.mode.chat")}</button>
      {hasFlow && (
        <button
          type="button"
          data-testid="session-mode-flow"
          aria-pressed={mode === "flow"}
          onClick={() => onModeChange("flow")}
          className={...}
        >{t("session.mode.flow")}</button>
      )}
    </div>
  );
}
```

`PromptSessionWorkbench` 增加 `const [mode, setMode] = useState<"chat"|"flow">("chat")`；在 header 放 `SessionModeTabs`。主区域：

```tsx
{mode === "flow" && flowState.template ? (
  <SessionFlowWorkspace ... />
) : (
  <div className="min-h-0 flex-1 overflow-y-auto p-4" data-testid="session-messages">…现有对话…</div>
)}
```

制作工作区：

```tsx
<div className="flex min-h-0 flex-1" data-testid="session-flow-workspace">
  <SessionFlowStepRail
    steps={flow.template.steps}
    currentStepId={flow.stepId}
    skipped={flow.flow?.skipped ?? []}
    stale={stalePromptFlowSteps(flow.flow)}
    onSelect={flow.setStep}
  />
  <SessionFlowStepCard
    step={flow.step}
    versions={flow.versions(flow.stepId)}
    draft={flow.draft}
    settings={flow.settings(flow.stepId)}
    running={stageRun.running}
    loadFailed={flow.loadFailed}
    onDraftChange={flow.setDraft}
    onGenerate={...沿用 stageRun，按 step.kind 选择 text/unit 合同...}
    onSave={...}
    onSkip={flow.step?.optional ? () => flow.skipStep(flow.stepId) : undefined}
  />
</div>
```

`SessionFlowStepCard` 以 `step.kind` 决定是否显示 unit 素材/时长；旧 `SessionStageCard` 的 unit 逻辑迁移过来，但把 `stage` 换成 `step.id`，把全局 materials 换成 `settings[stepId]`。

通用步骤运行 helper：

```ts
// session-flow-step-run.ts
import { resolveStageContract } from "@prompthub/core/prompt-stage-contract";
import {
  currentPromptFlowVersion,
  isValidUnitDuration,
  missingUnitMaterialSlots,
} from "@prompthub/core";
import type {
  PromptFlow,
  PromptFlowStep,
  PromptFlowStepSettings,
} from "@prompthub/shared/types";

export interface SessionFlowStepRunInput {
  step: PromptFlowStep;
  skillContent: string;
  skillSelected?: boolean;
  upstream: string;
  draft: string;
  settings: PromptFlowStepSettings;
  flow?: PromptFlow;
  llmModelId?: string;
}

export function dependencyIsReady(flow: PromptFlow | undefined, step: PromptFlowStep): boolean {
  if (!flow) return step.dependsOn.length === 0;
  return step.dependsOn.every(
    (id) => currentPromptFlowVersion(flow, id) !== undefined || flow.skipped?.includes(id),
  );
}

export function buildFlowStepSystem(input: SessionFlowStepRunInput): string {
  const step = input.step;
  const skill = input.skillContent.trim();
  if (step.kind === "unit") {
    const contract = resolveStageContract({
      prompt: input.draft.trim() || input.upstream.trim() || step.title,
      mode: "video-text",
      skill: "minimaxH3",
      outputFormat: "h3",
      guidanceMode: "agent-led",
      stage: "unit",
      shotCount: input.settings.shotCount ?? 0,
      video: {
        durationSeconds: input.settings.durationSeconds ?? 8,
        shotCount: input.settings.shotCount ?? 0,
      },
      ...(input.settings.materials && input.settings.materials.mode !== "text"
        ? { unitMaterials: input.settings.materials }
        : {}),
    }, { plainText: true });
    return [skill, contract?.system ?? ""].filter(Boolean).join("\n\n");
  }
  const guidance = step.guidance?.trim() ?? "";
  return [skill, guidance, "Write only the final text for this step. Return no commentary and no markdown fences."]
    .filter(Boolean)
    .join("\n\n");
}

export function buildFlowStepUserMessage(input: SessionFlowStepRunInput): string {
  return [
    input.upstream.trim() ? `Upstream:\n${input.upstream.trim()}` : "",
    input.draft.trim() ? `Current ${input.step.title} draft:\n${input.draft.trim()}` : "",
    `Return the complete ${input.step.title} text.`,
  ].filter(Boolean).join("\n\n");
}

export function resolveFlowStepBlockers(input: SessionFlowStepRunInput): string[] {
  const blockers: string[] = [];
  if (!input.llmModelId?.trim()) blockers.push("model");
  if (!input.skillContent.trim() && input.skillSelected !== true) blockers.push("skill");
  if (!dependencyIsReady(input.flow, input.step)) blockers.push("dependency");
  if (input.step.kind === "unit") {
    if (!isValidUnitDuration(input.settings.durationSeconds ?? 8)) blockers.push("duration");
    if (missingUnitMaterialSlots(input.settings.materials ?? { mode: "text", slots: [] }).length > 0) {
      blockers.push("materials");
    }
  }
  return blockers;
}
```

`upstream` 由 `dependsOn` 中已完成的版本按顺序拼接（每段带步骤标题）；可选依赖被跳过时省略。旧四阶段模板可以在步骤 `guidance` 里放原阶段合同文本，保持现有影视质量；没有 guidance 的步骤使用通用“只输出本步正文”的说明。

- [x] **Step 4: 跑组件测试**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-flow-workspace.test.tsx tests/unit/components/session-flow-i18n.test.ts`
Expected: PASS。

- [x] **Step 5: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/renderer/components/prompt apps/desktop/tests/unit/components
git commit -m "feat(session): switch between chat and the N-step flow workspace"
```

---

### Task 8: 接入 Skill 模板、旧流程与模式边界

**Files:**
- Modify: `apps/desktop/src/renderer/components/prompt/PromptSessionWorkbench.tsx`
- Modify: `apps/desktop/src/renderer/components/prompt/usePromptFlow.ts`
- Create: `apps/desktop/src/renderer/components/prompt/session-flow-availability.ts`
- Create: `apps/desktop/tests/unit/components/session-flow-template-integration.test.tsx`
- Create: `apps/desktop/tests/e2e/session-flow-modes-ui.spec.ts`

**Interfaces:**
- Consumes: `promptSession.flowTemplate(packId)`、`usePromptFlow`、现有 `onSessionCreated`。
- Produces:
  - 选择 Skill 后读取 `flow.json`；有模板时显示制作模式，无模板时隐藏。
  - 新会话首次进入制作模式时用模板创建 flow；保存会话时把 `session-draft` 移到该 session id。
  - 旧 v1 flow 打开时自动迁移并显示制作模式。
  - 制作模式禁用 Skill 切换；切回对话仍可改（但改后隐藏/警告：见边界）。
  - 最后一步完成后“回到对话”按钮，不改版本。

- [x] **Step 1: 写失败集成测试**

```ts
// apps/desktop/tests/unit/components/session-flow-template-integration.test.tsx
import { describe, expect, it } from "vitest";
import { parsePromptFlowTemplate } from "@prompthub/core";
import { canOfferFlow } from "../../../src/renderer/components/prompt/session-flow-availability";

const template = parsePromptFlowTemplate({
  id: "demo",
  title: "Demo",
  version: 1,
  steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }],
});

describe("canOfferFlow", () => {
  it("requires a skill template or an existing flow", () => {
    expect(canOfferFlow(null, null)).toBe(false);
    expect(canOfferFlow(template, null)).toBe(true);
    expect(canOfferFlow(null, {
      schemaVersion: 2,
      template,
      versions: { a: [] },
    })).toBe(true);
  });
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-flow-template-integration.test.tsx`
Expected: FAIL。

- [x] **Step 3: 实现模板读取与迁移边界**

```ts
// session-flow-availability.ts
import type { PromptFlow, PromptFlowTemplate } from "@prompthub/shared/types";

export function canOfferFlow(
  template: PromptFlowTemplate | null,
  flow: PromptFlow | null,
): boolean {
  return Boolean(template || flow);
}
```

- `usePromptFlow` 增加 `loadTemplate(packId)`，调用 `promptSession.flowTemplate`；无模板置 `template=null`。
- Session 选择 Skill 或准备 Skill 后调用；若已有 flow，不覆盖其模板。
- 新建会话且模板存在时，首次切到制作模式调用 `createFromTemplate`；保存成功拿到 session id 后调用 `moveSessionFlow`（通过新增 `promptSession.attachFlow(id)` 或在保存 handler 内移动）。
- 旧 flow 打开：`getSessionFlow` 已迁移，`template` 来自 flow，不依赖当前 Skill；制作模式按钮仍显示。
- 制作模式 Skill 选择器 `disabled`；切回对话时可改，但若已有 flow 且新 Skill 没有模板，保留旧 flow 并提示“当前流程仍属于旧 Skill”。
- 最后一屏显示 `session-flow-finish`，点击 setMode("chat")。

- [x] **Step 4: 跑测试与 e2e**

```bash
pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-flow-template-integration.test.tsx tests/unit/components/use-prompt-flow.test.tsx
pnpm --filter @prompthub/desktop build
pnpm --filter @prompthub/desktop exec playwright test tests/e2e/session-flow-modes-ui.spec.ts
```

e2e 至少覆盖：有模板 Skill 显示两个模式；无模板只显示对话；进入制作模式渲染 N 步；切回对话不丢消息；窄窗无横向滚动；旧流程迁移可打开。

- [x] **Step 5: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/renderer/components/prompt apps/desktop/tests
git commit -m "feat(session): gate flow mode on skill templates and migrate old flows"
```

---

### Task 9: 文案、文档与验收

**Files:**
- Modify: `apps/desktop/src/renderer/i18n/locales/{en,zh,zh-TW,ja,fr,de,es}.json`
- Modify: `spec/changes/active/prompt-orchestrator-assistant/implementation.md`
- Modify: `spec/changes/active/prompt-orchestrator-assistant/plan.md`
- Create: `outputs/session-dual-mode-<stamp>/report.json`（本地验收产物，不入库）

**Interfaces:**
- Produces 七语言键：
  - `session.mode.chat`、`session.mode.flow`
  - `session.flow.steps`、`session.flow.step.*` 状态
  - `session.flow.skip`、`unskip`、`finish`、`finishHint`
  - `session.flow.templateMissing`、`session.flow.templateInvalid`
  - `session.flow.unit.*` 按步骤
- 文档记录：v2 数据、旧迁移、Skill flow.json 作者格式、模式边界、未做多模态/编排助手收缩。

- [x] **Step 1: 补七语言**

每个键必须在 7 个 locale 非空且占位符一致；`session-flow-i18n.test.ts` 扫描全部 `t()`。

- [x] **Step 2: 本地验收（一次真实 N 步流程）**

用带 `flow.json` 的测试 Skill：
1. 新会话选择 Skill → 出现“制作流程”；
2. 进入制作模式，看到 N 步而不是固定四步；
3. 完成前两步，跳过一个可选步骤，最后一步可运行；
4. 切回对话、再切回制作，草稿和步骤状态保留；
5. 关闭重开，流程、版本、跳过状态恢复；
6. 打开一个旧 v1 四阶段会话，显示“旧版四步”，版本不丢；
7. 窄窗无整页横向滚动。

报告写到 `outputs/session-dual-mode-<stamp>/report.json`，只记步骤数、状态、版本号、恢复结果，不记正文。

- [x] **Step 3: 全量定向检查**

```bash
pnpm --filter @prompthub/desktop exec vitest run tests/unit/components/session-flow-workspace.test.tsx tests/unit/components/use-prompt-flow.test.tsx tests/unit/components/session-flow-template-integration.test.tsx tests/unit/main/prompt-session-flow-service.test.ts tests/unit/main/session-flow-template-service.test.ts
pnpm --filter @prompthub/desktop exec playwright test tests/e2e/session-flow-modes-ui.spec.ts
pnpm typecheck
pnpm typecheck:tests
pnpm --filter @prompthub/desktop build
pnpm lint:file-size
pnpm spec:test
```

- [x] **Step 4: 检查点（需授权后才提交）**

```bash
git add apps/desktop/src/renderer/i18n spec/changes/active/prompt-orchestrator-assistant
git commit -m "feat(session): ship dual-mode chat and N-step flow templates"
```

---

## 自检

**Spec coverage**
- Session 双模式 → Task 7/8。
- Skill `flow.json`、N 步、可选跳过 → Task 2/3/5/6。
- 旧四阶段迁移 → Task 3/4/8。
- 制作模式界面、禁用 Skill 切换、完成回对话 → Task 7/8。
- 七语言、验收 → Task 9。
- 多模态、上下文档位、编排助手收缩 → 明确不在本计划，属于后续。

**已记录但不在第 1 期**
- 图片引用/逆推/附件清单、对白参数、上下文档位。
- 编排助手移除流程/生图/视频生成入口。
- 小说一章改短剧剧本模板。

**实现注意**
- `session-draft` 与旧 `draft` 必须隔离；不要复用编排助手的 default/draft。
- 旧 v1 迁移只在读取边界发生；写回始终 v2。
- 制作模式 Skill 切换禁用；跨 Skill 旧流程保留原模板并提示。
- 不要在第 1 期提前实现多模态或上下文档位。
