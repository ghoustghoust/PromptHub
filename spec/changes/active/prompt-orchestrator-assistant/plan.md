# prompt-craft 内置与语料/参考整合计划

## Product

Desktop

## 状态

- 2026-12-01：第 3 块（内置与文件整理）已完成；第 2 块（语料/词条与编排器双栏）已实现，见
  implementation 5.57；第 1 块（导演色卡与参考页）已完成，见 implementation 5.58；第 4 块
  （版面诊断/对齐/预览）已完成，见 implementation 5.59；图像探针与视觉扫描仍待图片校验界面。
- 2026-12-01：工具系统性 review 已完成；P0/P1 修复计划见 `remediation-plan.md`，执行前需确认
  D1–D3 决策与执行方式。
- 2026-12-01：P0/P1 修复批次已完成（本地提交，未推送），覆盖注册表、陈旧链接、16px 对齐、参考分发/种子与
  应用内导入，见 implementation 5.63；后续项同上。
- 2026-12-02：分支 4「Session 单单元流程」已实现并通过真实流程验收，实施计划见
  [branch4-single-unit-plan.md](branch4-single-unit-plan.md)，实施记录见 implementation 5.65–5.74
  （5.74 为验收汇总与边界）。未做多单元连跑、全片、图片送入模型与质量对照。
- 2026-12-02：Session 双模式与可变流程（第 1 期）已实施并经本地验收，实施计划见
  [session-dual-mode-plan.md](session-dual-mode-plan.md)，实施记录与边界见 implementation 5.76。
  旧四阶段会话可打开并保留版本；新流程由 Skill `flow.json` 声明为 N 步。多模态附件、上下文档位
  与编排助手收缩仍属后续阶段，未在本期实现。
- 权威需求：`design.md`「内置内容、Skill 工具与拆分边界（2026-12-01）」、「Session 双模式与
  可变流程（2026-12-02）」、`short-term-direction.md` 1.3。
- 迁移前备份用户数据库；移动源目录后同步修正 DB 路径，避免现有 Skill/参考卡失效。

## 决策摘要

- 源：`prompt/{skills,knowledge,references,corpus,templates}`；`prompt/new` 清空。
- 派生：`apps/desktop/resources/builtin` 仅由脚本从源生成，不手工编辑。
- 首批内置：`prompt-craft`；其余 Skill/资料按 1.3 表归档，后续接入。
- 首次登记：复制到用户数据 `skills/builtin/<slug>`，knowledge import 登记，稳定 pack id，hash 版本表，
  不覆盖用户修改，失败不阻塞启动。
- 工具：`tools[]` 契约 + 内置 TS 实现；不执行 Skill 内脚本；默认只读、不联网、不写任意路径。
- 参考卡：200 位导演、压缩缩略图随包或存用户数据；原图不随包。
- 语料：整段提示词作为词条证据/底稿；取消独立顶层语料页；编排器双栏同屏组装。

## 第 3 块（已完成 2026-12-01）

1. 目录迁移（完成）：`prompt/new` 清空并移除；Skill/知识/参考/模板/资产按域归档；prompt-craft 的
   `.lexicon` 拆到 `prompt/corpus/prompt-craft/lexicon`。
2. DB 路径迁移（完成）：备份后更新 4 个 knowledge pack 与 80 张参考卡路径；幂等前缀替换。
3. 内置派生资源（完成）：`resources/builtin` + manifest + `scripts/prepare-builtin-resources.mjs`；
   `extraResources` 与 dev/build 前生成脚本已接。
4. 首次启动登记（完成）：`builtin_content_installs`、复制到用户数据、稳定/复用 pack id、用户修改
   保护、canonical storage 迁移后执行、失败不阻塞；真实库已登记一份 prompt-craft。
5. 工具契约（完成）：`tools[]` 类型、manifest 校验与 planned 工具清单；未执行任何 Skill 脚本。
6. 文档与验证（完成）：shared 3 例、service 5 例、Electron e2e 1 例、typecheck/typecheck:tests/
   构建/改动 lint 通过；implementation 5.56 已记录。

## 第 2 块（语料/词条）

- 取消 Session 独立语料页；`prompt_corpus_entries` 保留为证据层，增加与 `prompt_terms` 的链接表。
- 导入 prompt-craft 词表 8,780 条到 `prompt_terms`/aliases，来源、分类、去重；扩展检索。
- 语料条目按权重拆 tag，匹配词条写链接；提供 `search_corpus` / 例句查询。
- 编排器双栏：左语料、右词条 + 合并预览；语料设底稿、可拆词条、继续加细节。
- 验证：中文→英文检索、词条→例句、语料→词条、底稿+新增合并、预算阻断。

## 第 1 块（参考库）

- 以 `prompt/references/director-style` 导入 200 张；每张生成压缩缩略图并存入管理目录/内置资源。
- 参考页重构：筛选、网格、已选托盘、预览；窄窗堆叠。
- 验证：200 张全部有图；重启、换路径、用户数据迁移后仍可显示。

## 第 4 块（工具实现）

- `mossLayoutDiagnostics`：扩展现有结构校验，补语义/矛盾/覆盖/禁用检查，ERROR/WARN 与修改建议。
- `alignLayoutBoxes` + 版面预览；复用 `compileMossLayout`。
- probe/verify/视觉扫描待图片校验界面后再接。

## 验证命令

- `pnpm --filter @prompthub/desktop typecheck`
- `pnpm typecheck:tests`
- `pnpm --filter @prompthub/desktop test:unit -- <path>`（定向）
- `pnpm --filter @prompthub/desktop build`
- `pnpm exec playwright test tests/e2e/<spec>.spec.ts`
- `pnpm lint:file-size`、改动文件 ESLint
- `pnpm spec:index && pnpm spec:test`

## 回滚与恢复

- 目录移动前记录映射；DB 备份保留在任务临时目录。
- 迁移失败不删除原目录/记录；路径迁移幂等，可重跑。
- 内置登记失败保留旧 pack；`builtin_content_installs` 可删除后重试。
