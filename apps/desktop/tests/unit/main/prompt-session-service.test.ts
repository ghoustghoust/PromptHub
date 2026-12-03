import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PromptKnowledgeDB } from "@prompthub/db";
import type { PromptSessionRecord } from "@prompthub/shared/types";
import {
  SESSION_SKILL_FILE_NOT_FOUND,
  SessionSkillFileNotFoundError,
  buildSessionMarkdown,
  isSessionSkillFileNotFound,
  prepareSessionSkill,
  readSessionSkillCard,
  readSessionSkillFile,
  shortlistSkillFiles,
} from "../../../src/main/services/prompt-session-service";

const roots: string[] = [];

function makeSkill(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-skill-"));
  roots.push(root);
  for (const [relative, content] of Object.entries(files)) {
    const absolute = path.join(root, relative);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, content, "utf8");
  }
  return root;
}

function knowledgeFor(root: string, name = "Test Skill"): PromptKnowledgeDB {
  return {
    listPacks: () => [{
      id: "pack-1",
      name,
      kind: "skill",
      sourcePath: root,
      sourceHash: "hash",
      status: "ready",
      createdAt: 1,
      updatedAt: 1,
    }],
  } as unknown as PromptKnowledgeDB;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("session skill card", () => {
  it("uses the original frontmatter description and file headings", () => {
    const root = makeSkill({
      "SKILL.md": "---\nname: film-kb\ndescription: 影视创作知识库\n---\n# 影视创作知识库\n",
      "小说篇.md": "# 小说篇\n正文结构。\n",
      "剧本篇.md": "# 剧本篇\n场景头与对白。\n",
    });
    const card = readSessionSkillCard(knowledgeFor(root), "pack-1");
    expect(card.description).toBe("影视创作知识库");
    expect(card.files.map((file) => file.path).sort()).toEqual(
      ["SKILL.md", "剧本篇.md", "小说篇.md"].sort(),
    );
    expect(card.entryPaths).toContain("SKILL.md");
    expect(card.totalTokens).toBeGreaterThan(0);
  });
});

describe("session skill routing", () => {
  it("shortlists the lexically relevant file before calling the route model", () => {
    const files = Array.from({ length: 20 }, (_, index) => ({
      path: `模块/${index}/SKILL.md`,
      title: `模块 ${index}`,
      bytes: 100,
      tokens: 100,
    }));
    files.push({ path: "动漫与首尾帧-优化方案.md", title: "动漫与首尾帧优化", bytes: 100, tokens: 100 });
    const card = {
      id: "pack-1",
      name: "Skill",
      sourcePath: "/skill",
      description: "",
      files,
      totalTokens: 2100,
      entryPaths: ["模块/0/SKILL.md"],
    };
    const shortlist = shortlistSkillFiles(card, new Map(), "用动漫与首尾帧的规则写四拍");
    expect(shortlist.length).toBeLessThanOrEqual(12);
    expect(shortlist.some((file) => file.path === "动漫与首尾帧-优化方案.md")).toBe(true);
    expect(shortlist.some((file) => file.path === "模块/0/SKILL.md")).toBe(true);
  });
});

describe("session skill prepare", () => {
  it("loads the only file and returns its original content", async () => {
    const root = makeSkill({ "小说篇.md": "# 小说篇\n先定档位，再写四拍。\n" });
    const result = await prepareSessionSkill(knowledgeFor(root), {
      packId: "pack-1",
      userMessage: "写一个四拍大纲",
      contextTokens: 32768,
    });
    expect(result.file.path).toBe("小说篇.md");
    expect(result.content).toContain("先定档位");
    expect(result.routeSource).toBe("fallback");
    expect(result.plan).toContain("小说篇");
  });

  it("blocks when no skill file fits the available context", async () => {
    const root = makeSkill({ "小说篇.md": `# 小说篇\n${"内容".repeat(4000)}` });
    await expect(prepareSessionSkill(knowledgeFor(root), {
      packId: "pack-1",
      userMessage: "写大纲",
      contextTokens: 4096,
    })).rejects.toThrow(/No skill file fits/);
  });

  it("routes only among files that fit the available context", async () => {
    const root = makeSkill({
      "小说篇.md": `# 小说篇\n${"内容".repeat(4000)}`,
      "剧本篇.md": "# 剧本篇\n短剧本。\n",
    });
    const result = await prepareSessionSkill(knowledgeFor(root), {
      packId: "pack-1",
      userMessage: "写四拍大纲",
      contextTokens: 8192,
    });
    expect(result.file.path).not.toBe("小说篇.md");
    expect(result.file.tokens).toBeLessThanOrEqual(8192 - 4096);
    expect(result.card.files).toHaveLength(2);
  });

  it("keeps a 4096-token reply reserve when choosing files", async () => {
    const root = makeSkill({ "中篇.md": `# 中篇\n${"内容".repeat(2500)}` });
    await expect(prepareSessionSkill(knowledgeFor(root), {
      packId: "pack-1",
      userMessage: "写大纲",
      contextTokens: 8192,
    })).rejects.toThrow(/No skill file fits/);
  });
});

describe("session export", () => {
  it("writes a markdown transcript with the skill and truncation note", () => {
    const record: PromptSessionRecord = {
      id: "s1",
      title: "雨夜信使",
      skillPackId: "pack-1",
      llmModelId: "local",
      messages: [
        {
          id: "m1",
          role: "user",
          content: "写一个场景",
          attachments: [
            { id: "a1", role: "first", fileName: "saved-first.png", label: "开场" },
            { id: "a2", role: "reference", fileName: "saved-ref.png", label: "参考" },
          ],
        },
        { id: "m2", role: "assistant", content: "场景一。", truncated: true },
      ],
      materials: { terms: [], referenceIds: [] },
      createdAt: 1,
      updatedAt: 2,
    };
    const markdown = buildSessionMarkdown(record, "Skill-Film");
    expect(markdown).toContain("# 雨夜信使");
    expect(markdown).toContain("- Skill: Skill-Film");
    expect(markdown).toContain("## User\n\n写一个场景");
    expect(markdown).toContain("- first frame: 开场 (saved-first.png)");
    expect(markdown).toContain("- reference image: 参考 (saved-ref.png)");
    expect(markdown).toContain("## Assistant\n\n场景一。");
    expect(markdown).toContain("truncated");
  });
});

describe("session skill file safety", () => {
  it("rejects a relative path that escapes the skill folder", () => {
    const root = makeSkill({ "小说篇.md": "# 小说篇\n" });
    expect(() => readSessionSkillFile(knowledgeFor(root), "pack-1", "../secret.md")).toThrow(
      /escapes the skill folder/,
    );
  });

  it("signals an absent file with a typed error instead of a message match", () => {
    const root = makeSkill({ "小说篇.md": "# 小说篇\n" });
    let thrown: unknown;
    try {
      readSessionSkillFile(knowledgeFor(root), "pack-1", "flow.json");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SessionSkillFileNotFoundError);
    expect(isSessionSkillFileNotFound(thrown)).toBe(true);
    const error = thrown as SessionSkillFileNotFoundError;
    expect(error.code).toBe(SESSION_SKILL_FILE_NOT_FOUND);
    expect(error.relativePath).toBe("flow.json");
  });

  it("rejects a skill file above the read size limit", () => {
    const root = makeSkill({ "huge.md": "x" });
    fs.truncateSync(path.join(root, "huge.md"), 2 * 1024 * 1024 + 1);

    expect(() => readSessionSkillFile(knowledgeFor(root), "pack-1", "huge.md")).toThrow(
      /2 MB|size limit|exceeds/i,
    );
  });

  it("does not signal a directory at the file path as an absent file", () => {
    const root = makeSkill({ "flow.json/keep.txt": "" });
    let thrown: unknown;
    try {
      readSessionSkillFile(knowledgeFor(root), "pack-1", "flow.json");
    } catch (error) {
      thrown = error;
    }
    expect(isSessionSkillFileNotFound(thrown)).toBe(false);
    expect((thrown as Error).message).toMatch(/not a file: flow\.json/);
  });
});
