import type {
  PromptKnowledgeContractGroup,
  PromptKnowledgeModule,
} from "@prompthub/shared/types";

/**
 * The knowledge packs ship as article chapters ("分镜篇 · 八、AI 视频生成接口"),
 * which are written for the pack author, not for someone choosing what to load.
 * A scene is a user-facing bundle over those chapters: one sentence of plain
 * language, an ordered list of modules, and nothing invented. Unknown modules
 * stay available in the detailed list, so no content is ever lost.
 */
export interface PromptKnowledgeScene {
  id: string;
  /** Which artifact the scene serves; "shared" applies to every project type. */
  group: "script" | "storyboard" | "novel" | "shared";
  title: string;
  summary: string;
  /** Module-key prefixes, in the order the method is meant to be applied. */
  keys: string[];
}

export interface PromptKnowledgeSceneResolution {
  scene: PromptKnowledgeScene;
  moduleIds: string[];
  missingKeys: string[];
  tokens: number;
  available: boolean;
}

export const KNOWLEDGE_SCENES: readonly PromptKnowledgeScene[] = [
  {
    id: "script-core",
    group: "script",
    title: "剧本 · 核心手法",
    summary: "把角色动机落成可拍的动作与台词，再按档位控制戏剧强度。",
    keys: ["剧本篇-三-", "剧本篇-五-"],
  },
  {
    id: "script-materials",
    group: "script",
    title: "剧本 · 示例与粘贴模板",
    summary: "附示例、可直接粘贴的提示词与非人角色写法，用来对照自己的输出。",
    keys: ["剧本篇-九-", "剧本篇-十-", "剧本篇-十一-"],
  },
  {
    id: "storyboard-core",
    group: "storyboard",
    title: "分镜 · 核心手法",
    summary: "镜头怎么切、详略到什么程度、分镜表按六列怎么排。",
    keys: ["分镜篇-三-", "分镜篇-四-", "分镜篇-七-"],
  },
  {
    id: "storyboard-video",
    group: "storyboard",
    title: "分镜 · 接 H3 / Seedance",
    summary: "把分镜改写成视频模型能吃的接口描述，附模板与示例。",
    keys: ["分镜篇-八-", "分镜篇-十一-", "分镜篇-十二-"],
  },
  {
    id: "storyboard-vertical",
    group: "storyboard",
    title: "分镜 · 竖屏约束",
    summary: "9:16 竖屏下的构图与安全区限制。",
    keys: ["分镜篇-五-"],
  },
  {
    id: "novel-core",
    group: "novel",
    title: "小说 · 核心手法",
    summary: "动笔前先立人物小传，再按档位决定落笔的密度。",
    keys: ["小说篇-三-", "小说篇-五-", "小说篇-九-"],
  },
  {
    id: "novel-craft",
    group: "novel",
    title: "小说 · 示例与去 AI 味",
    summary: "读者侧写法、示例、去 AI 味六条与范文库，用来收尾润色。",
    keys: ["小说篇-八-", "小说篇-十三-", "小说篇-十四-", "小说篇-十五-", "小说篇-附录-"],
  },
  {
    id: "novel-nonhuman",
    group: "novel",
    title: "小说 · 非人角色",
    summary: "妖、鬼、AI、外神这类非人角色的假定性与分寸。",
    keys: ["小说篇-六-", "小说篇-七-"],
  },
  {
    id: "shared-continuity",
    group: "shared",
    title: "跨镜一致性",
    summary: "同一角色与场景在多镜头之间锁定外观、服装与光线。",
    keys: ["cross-shot-lock"],
  },
  {
    id: "shared-negative",
    group: "shared",
    title: "负向词分层",
    summary: "把要避免的内容分层写进负向词，而不是堆成一长串。",
    keys: ["negative-layer"],
  },
];

/** Plain-language labels for the chapters users actually see. */
const MODULE_LABELS: ReadonlyArray<{ prefix: string; label: string }> = [
  { prefix: "剧本篇-三-", label: "角色动机怎么落到动作与台词（剧本版）" },
  { prefix: "剧本篇-五-", label: "剧本的写法档位（克制 / 标准 / 强戏剧）" },
  { prefix: "剧本篇-九-", label: "可直接粘贴的剧本提示词模板" },
  { prefix: "剧本篇-十-", label: "剧本示例" },
  { prefix: "剧本篇-十一-", label: "非人角色的剧本写法" },
  { prefix: "分镜篇-三-", label: "镜头怎么切（分镜版）" },
  { prefix: "分镜篇-四-", label: "分镜的详略档位" },
  { prefix: "分镜篇-五-", label: "竖屏 9:16 的画面约束" },
  { prefix: "分镜篇-七-", label: "分镜表格式（六列表）" },
  { prefix: "分镜篇-八-", label: "分镜转 H3 / Seedance 视频接口" },
  { prefix: "分镜篇-九-", label: "非人角色的分镜" },
  { prefix: "分镜篇-十一-", label: "可直接粘贴的分镜提示词" },
  { prefix: "分镜篇-十二-", label: "分镜示例" },
  { prefix: "分镜篇-十三-", label: "一条完整链路示范" },
  { prefix: "小说篇-三-", label: "小说版的核心工具" },
  { prefix: "小说篇-五-", label: "小说落笔档位" },
  { prefix: "小说篇-六-", label: "题材假定性（A 轴）" },
  { prefix: "小说篇-七-", label: "非人角色（妖 / 鬼 / AI / 外神）" },
  { prefix: "小说篇-八-", label: "观众侧：先想读者在哪一刻被击中" },
  { prefix: "小说篇-九-", label: "人物小传模板（动笔前必做）" },
  { prefix: "小说篇-十三-", label: "可直接粘贴的小说提示词" },
  { prefix: "小说篇-十四-", label: "小说示例（三种档位）" },
  { prefix: "小说篇-十五-", label: "去 AI 味六条" },
  { prefix: "小说篇-附录-", label: "范文库（few-shot 参考）" },
  { prefix: "cross-shot-lock", label: "跨镜角色与场景锁定" },
  { prefix: "negative-layer", label: "负向词分层" },
];

/** Label for one chapter; unauthored modules keep their own title. */
export function knowledgeModuleLabel(moduleKey: string, fallbackTitle: string): string {
  const match = MODULE_LABELS.find((entry) => moduleKey.startsWith(entry.prefix));
  return match ? match.label : fallbackTitle;
}

/**
 * Resolves every scene against the modules actually present. A scene with no
 * matching module is reported as unavailable instead of rendering an empty card.
 */
export function resolveKnowledgeScenes(
  modules: Array<Pick<PromptKnowledgeModule, "id" | "moduleKey" | "tokens">>,
): PromptKnowledgeSceneResolution[] {
  const used = new Set<string>();
  return KNOWLEDGE_SCENES.map((scene) => {
    const moduleIds: string[] = [];
    const missingKeys: string[] = [];
    let tokens = 0;
    for (const key of scene.keys) {
      const match = modules.find(
        (module) =>
          !used.has(module.id) &&
          (module.moduleKey === key || module.moduleKey.startsWith(key)),
      );
      if (!match) {
        missingKeys.push(key);
        continue;
      }
      used.add(match.id);
      moduleIds.push(match.id);
      tokens += match.tokens;
    }
    return {
      scene,
      moduleIds,
      missingKeys,
      tokens,
      available: moduleIds.length > 0,
    };
  });
}

/** Scenes worth showing for a project type, including the shared ones. */
export function knowledgeScenesForGroup(
  resolutions: PromptKnowledgeSceneResolution[],
  group: PromptKnowledgeContractGroup | null | undefined,
): PromptKnowledgeSceneResolution[] {
  return resolutions.filter(
    (item) => item.available && (item.scene.group === "shared" || item.scene.group === group),
  );
}