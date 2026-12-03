import type {
  PromptKnowledgeModule,
  PromptReferenceItem,
} from "@prompthub/shared/types";
import {
  MAX_SESSION_REFERENCES,
  buildSessionKnowledgeText,
  buildSessionMaterialsText,
  buildSessionReferenceText,
  buildSessionTermText,
  composeSessionSystem,
  nextReferenceIds,
} from "../../../src/renderer/components/prompt/session-materials";

const knowledgeModule: PromptKnowledgeModule = {
  id: "km1",
  packId: "pack-1",
  moduleKey: "scene-rhythm",
  title: "Scene rhythm",
  role: "knowledge",
  contractGroups: [],
  layer: "S",
  triggers: [],
  dependsOn: [],
  content: "Each scene ends on a concrete, shootable action.",
  contentHash: "hash-km1",
  tokens: 20,
  ord: 1,
};

const reference: PromptReferenceItem = {
  id: "ref-1",
  nameZh: "王家卫",
  nameEn: "Wong Kar-wai",
  category: "director",
  summary: "Neon Hong Kong nights, saturated red and green, shallow focus.",
  palette: ["#c1121f", "#0b6e4f"],
  style: { lighting: "hard neon practicals", framing: "close, off-center", avoid: ["flat daylight"] },
  sourcePath: "D:/refs/wong.md",
  sourceHash: "hash-1",
  createdAt: 1,
  updatedAt: 1,
};

describe("session materials", () => {
  it("keeps locked terms verbatim and drops excluded terms", () => {
    const text = buildSessionTermText([
      { id: "t1", category: "style", en: "cinematic lighting", state: "locked" },
      {
        id: "t2",
        category: "light",
        en: "soft rim light",
        zh: "柔和轮廓光",
        template: "soft rim light on the subject",
        state: "recommended",
      },
      { id: "t3", category: "style", en: "pastel palette", state: "excluded" },
    ]);

    expect(text).toContain("locked [style]: cinematic lighting");
    expect(text).toContain("recommended [light]: soft rim light on the subject (柔和轮廓光)");
    expect(text).not.toContain("pastel palette");
  });

  it("returns no term block when every selected term is excluded", () => {
    expect(
      buildSessionTermText([
        { id: "t1", category: "style", en: "pastel palette", state: "excluded" },
      ]),
    ).toBe("");
  });

  it("keeps reference direction without naming the reference", () => {
    const text = buildSessionReferenceText([reference]);

    expect(text).not.toContain("王家卫");
    expect(text).not.toContain("Wong Kar-wai");
    expect(text).toContain("director");
    expect(text).toContain("Neon Hong Kong nights");
    expect(text).toContain("#c1121f");
    expect(text).toContain("hard neon practicals");
    expect(text).toContain("close, off-center");
  });

  it("joins the reference direction block and the term block", () => {
    const text = buildSessionMaterialsText(
      [reference],
      [{ id: "t1", category: "style", en: "cinematic lighting", state: "locked" }],
    );

    expect(text).toContain("Visual style references");
    expect(text).toContain("Neon Hong Kong nights");
    expect(text).toContain("cinematic lighting");
    expect(text.indexOf("Visual style references")).toBeLessThan(
      text.indexOf("User-selected vocabulary"),
    );
  });

  it("appends selected knowledge modules after terms and references", () => {
    const text = buildSessionMaterialsText(
      [reference],
      [{ id: "t1", category: "style", en: "cinematic lighting", state: "locked" }],
      [knowledgeModule],
    );
    expect(text).toContain("Selected knowledge modules");
    expect(text).toContain("Each scene ends on a concrete");
    expect(text.indexOf("Visual style references")).toBeLessThan(
      text.indexOf("Selected knowledge modules"),
    );
    expect(buildSessionKnowledgeText([])).toBe("");
  });

  it("appends materials after the skill content without changing the skill", () => {
    expect(composeSessionSystem("  Skill body  ", "")).toBe("Skill body");
    expect(composeSessionSystem("Skill body", "Visual style references:\n- neon")).toBe(
      "Skill body\n\nVisual style references:\n- neon",
    );
  });

  it("caps reference selection at three cards", () => {
    expect(nextReferenceIds(["a", "b"], "c")).toEqual(["a", "b", "c"]);
    expect(nextReferenceIds(["a", "b", "c"], "d")).toBeNull();
    expect(nextReferenceIds(["a", "b", "c"], "b")).toEqual(["a", "c"]);
    expect(MAX_SESSION_REFERENCES).toBe(3);
  });
});