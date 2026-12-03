import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  PromptFlowTemplateError,
  parsePromptFlowTemplate,
} from "@prompthub/core/prompt-flow-template";

/**
 * The three shipped flow templates live as real Skill packages under
 * `tests/fixtures`, and the author guide quotes the same `flow.json` files.
 * Parsing both through the one template parser keeps the fixtures, the guide and
 * the contract from drifting apart, and proves an authored template cannot claim
 * the reserved legacy id.
 */
const FIXTURES_DIR = path.resolve(__dirname, "../../fixtures");
const GUIDE_PATH = path.resolve(process.cwd(), "../../docs/skills/flow-json.md");

interface FixtureSpec {
  /** Directory under `tests/fixtures`. */
  dir: string;
  /** `name` declared in the package's SKILL.md frontmatter. */
  packName: string;
  stepIds: string[];
  kinds: string[];
  dependencies: Record<string, string[]>;
}

const FIXTURES: FixtureSpec[] = [
  {
    dir: "flow-novel-to-script",
    packName: "novel-to-script",
    stepIds: ["chapter", "beats", "scenes", "dialogue"],
    kinds: ["text", "text", "text", "text"],
    dependencies: {
      chapter: [],
      beats: ["chapter"],
      scenes: ["beats"],
      dialogue: ["scenes"],
    },
  },
  {
    dir: "flow-image-prompt",
    packName: "image-prompt",
    stepIds: ["concept", "prompt", "variants"],
    kinds: ["text", "text", "text"],
    dependencies: {
      concept: [],
      prompt: ["concept"],
      variants: ["prompt"],
    },
  },
  {
    dir: "flow-two-units",
    packName: "film-two-units",
    stepIds: ["outline", "storyboard", "unit-a", "unit-b"],
    kinds: ["text", "text", "unit", "unit"],
    dependencies: {
      outline: [],
      storyboard: ["outline"],
      "unit-a": ["storyboard"],
      "unit-b": ["storyboard"],
    },
  },
];

/** Skill names the package validator accepts: lowercase words joined by hyphens. */
const SKILL_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

function fixtureFile(spec: FixtureSpec, name: string): string {
  return path.join(FIXTURES_DIR, spec.dir, name);
}

function readJson(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** The `name` field of a SKILL.md YAML frontmatter block. */
function frontmatterName(markdown: string): string {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  if (!frontmatter) throw new Error("SKILL.md has no frontmatter block");
  const name = /^name:\s*(.+)$/m.exec(frontmatter[1])?.[1]?.trim();
  if (!name) throw new Error("SKILL.md frontmatter has no name");
  return name;
}

/** Every `json` fenced block in the guide, in document order. */
function guideExamples(markdown: string): unknown[] {
  return [...markdown.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match) =>
    JSON.parse(match[1]),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function templateId(value: unknown): string {
  if (!isRecord(value)) throw new Error("a flow template must be an object");
  const id = value.id;
  if (typeof id !== "string") throw new Error("a flow template needs a string id");
  return id;
}

describe("shipped flow template fixtures", () => {
  it("declares a valid Skill name and a parsable template for each fixture", () => {
    for (const spec of FIXTURES) {
      const skillMd = fs.readFileSync(fixtureFile(spec, "SKILL.md"), "utf8");
      const name = frontmatterName(skillMd);
      expect(name, `${spec.dir} SKILL.md name`).toMatch(SKILL_NAME);
      expect(name, `${spec.dir} SKILL.md name`).toBe(spec.packName);

      const raw = readJson(fixtureFile(spec, "flow.json"));
      const parsed = parsePromptFlowTemplate(raw);
      expect(parsed.id).toBe(spec.packName);
      expect(parsed.steps.map((step) => step.id)).toEqual(spec.stepIds);
      expect(parsed.steps.map((step) => step.kind)).toEqual(spec.kinds);
      for (const step of parsed.steps) {
        expect(step.dependsOn, `${spec.dir} ${step.id} dependsOn`).toEqual(
          spec.dependencies[step.id],
        );
      }
    }
  });

  it("parses each fixture as a linear template under the 30-step ceiling", () => {
    for (const spec of FIXTURES) {
      const parsed = parsePromptFlowTemplate(
        readJson(fixtureFile(spec, "flow.json")),
      );
      expect(parsed.steps.length).toBeGreaterThan(0);
      expect(parsed.steps.length).toBeLessThanOrEqual(30);
      // A dependency may only name an earlier step, which the parser enforces.
      const seen = new Set<string>();
      for (const step of parsed.steps) {
        for (const dependency of step.dependsOn) {
          expect(seen.has(dependency), `${step.id} -> ${dependency}`).toBe(true);
        }
        seen.add(step.id);
      }
    }
  });

  it("keeps the guide examples identical to the fixture flow.json files", () => {
    const markdown = fs.readFileSync(GUIDE_PATH, "utf8");
    const examples = guideExamples(markdown);
    expect(examples).toHaveLength(FIXTURES.length);

    const byId = new Map<string, unknown>();
    for (const example of examples) {
      const id = templateId(example);
      expect(byId.has(id), `duplicate guide example ${id}`).toBe(false);
      byId.set(id, example);
    }

    for (const spec of FIXTURES) {
      const fixture = readJson(fixtureFile(spec, "flow.json"));
      const example = byId.get(templateId(fixture));
      expect(example, `guide example for ${spec.packName}`).toEqual(fixture);
    }
  });

  it("rejects the reserved legacy id from an authored flow", () => {
    const raw = readJson(fixtureFile(FIXTURES[0], "flow.json"));
    if (!isRecord(raw)) throw new Error("a fixture flow.json must be an object");
    const authored = { ...raw, id: "legacy-four-stage" };
    expect(() => parsePromptFlowTemplate(authored)).toThrow(
      PromptFlowTemplateError,
    );
    expect(() => parsePromptFlowTemplate(authored)).toThrow(/reserved/i);

    for (const spec of FIXTURES) {
      expect(templateId(readJson(fixtureFile(spec, "flow.json")))).not.toBe(
        "legacy-four-stage",
      );
    }
  });
});
