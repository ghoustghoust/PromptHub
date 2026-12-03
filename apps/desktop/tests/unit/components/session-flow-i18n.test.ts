import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import de from "../../../src/renderer/i18n/locales/de.json";
import en from "../../../src/renderer/i18n/locales/en.json";
import es from "../../../src/renderer/i18n/locales/es.json";
import fr from "../../../src/renderer/i18n/locales/fr.json";
import ja from "../../../src/renderer/i18n/locales/ja.json";
import zhTW from "../../../src/renderer/i18n/locales/zh-TW.json";
import zh from "../../../src/renderer/i18n/locales/zh.json";

const LOCALES: Record<string, unknown> = {
  en,
  zh,
  "zh-TW": zhTW,
  ja,
  fr,
  de,
  es,
};

/** Files that render the dual-mode session and its N-step flow surface. */
const FLOW_FILES = [
  "src/renderer/components/prompt/SessionModeTabs.tsx",
  "src/renderer/components/prompt/SessionFlowStepRail.tsx",
  "src/renderer/components/prompt/SessionFlowStepCard.tsx",
  "src/renderer/components/prompt/SessionFlowWorkspace.tsx",
  "src/renderer/components/prompt/session-flow-step-label.ts",
  "src/renderer/components/prompt/SessionUnitMaterials.tsx",
  "src/renderer/components/prompt/PromptSessionWorkbench.tsx",
  "src/renderer/components/prompt/SessionHeaderBar.tsx",
  "src/renderer/components/prompt/SessionChatPane.tsx",
  "src/renderer/components/prompt/SessionAttachmentViews.tsx",
  "src/renderer/components/prompt/SessionFlowPane.tsx",
  "src/renderer/components/prompt/SessionSidebar.tsx",
  "src/renderer/components/prompt/SessionInsightsPane.tsx",
  "src/renderer/components/prompt/SessionMaterialsModal.tsx",
  "src/renderer/components/prompt/SessionKnowledgePicker.tsx",
  "src/renderer/components/prompt/SessionHistoryModal.tsx",
  "src/renderer/components/prompt/SessionOriginalModal.tsx",
];

/**
 * Values a dynamic key can take. A new template in a flow component without an
 * entry here fails the scan instead of silently skipping its keys.
 */
const TEMPLATE_VALUES: Record<string, readonly string[]> = {
  "session.flow.step.": ["done", "next", "stale", "empty", "skipped"],
  "session.flow.blocker.": [
    "model",
    "skill",
    "skillOwnerMismatch",
    "skillOwnerMissing",
    "dependency",
    "duration",
    "materials",
  ],
  "session.flow.unit.mode.": ["text", "firstFrame", "firstLast", "references"],
  "session.flow.unit.slot.": ["firstFrame", "lastFrame", "reference"],
  "session.flow.unit.dialogue.options.": ["required", "optional", "none"],
  "session.attachment.roles.": ["first", "last", "reference"],
};

function readComponent(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), "utf8");
}

function literalKeys(source: string): string[] {
  const keys: string[] = [];
  const patterns = [/\bt\(\s*"([\w.-]+)"/g, /\bt\(\s*'([\w.-]+)'/g];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      if (match[1]) keys.push(match[1]);
    }
  }
  return keys;
}

function templateKeys(source: string): string[] {
  const keys: string[] = [];
  for (const match of source.matchAll(/\bt\(\s*`([^`]+)`/g)) {
    const template = match[1];
    if (!template) continue;
    const withoutExpressions = template.replace(/\$\{[^}]*\}/g, "*");
    // A key with no expression is a plain literal written in backticks.
    if (!withoutExpressions.includes("*")) {
      keys.push(withoutExpressions);
      continue;
    }
    const prefix = withoutExpressions.slice(0, withoutExpressions.indexOf("*"));
    const values = TEMPLATE_VALUES[prefix];
    if (!values) {
      throw new Error(
        `No expansion table for dynamic i18n key ${withoutExpressions}`,
      );
    }
    for (const value of values) keys.push(`${prefix}${value}`);
  }
  return keys;
}

function usedKeys(): string[] {
  const keys = new Set<string>();
  for (const file of FLOW_FILES) {
    const source = readComponent(file);
    for (const key of [...literalKeys(source), ...templateKeys(source)])
      keys.add(key);
  }
  return [...keys].sort();
}

function lookup(locale: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        node !== null && typeof node === "object"
          ? (node as Record<string, unknown>)[part]
          : undefined,
      locale,
    );
}

function leafKeys(value: unknown, prefix: string): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => leafKeys(child, prefix ? `${prefix}.${key}` : key),
  );
}

/** Sorted, de-duplicated `{{name}}` placeholders in one message. */
function placeholders(text: string): string[] {
  const names = [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(
    (match) => match[1],
  );
  return [...new Set(names)].sort();
}

/** Every `session.flow` string leaf mapped to its placeholder set. */
function placeholderMap(locale: unknown): Map<string, string[]> {
  const entries = new Map<string, string[]>();
  const walk = (value: unknown, prefix: string): void => {
    if (typeof value === "string") {
      entries.set(prefix, placeholders(value));
      return;
    }
    if (value === null || typeof value !== "object") return;
    for (const [key, child] of Object.entries(
      value as Record<string, unknown>,
    )) {
      walk(child, `${prefix}.${key}`);
    }
  };
  walk(lookup(locale, "session.flow"), "session.flow");
  return entries;
}

describe("session flow locales", () => {
  it("defines every key the flow components use in all seven locales", () => {
    const keys = usedKeys();
    // The scan only means something if it found the surface it is checking.
    expect(keys).toContain("session.flow.saving");
    expect(keys).toContain("session.flow.step.done");

    const missing: string[] = [];
    for (const [locale, messages] of Object.entries(LOCALES)) {
      for (const key of keys) {
        const text = lookup(messages, key);
        if (typeof text !== "string" || !text.trim())
          missing.push(`${locale}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("keeps the session.flow subtree identical across locales", () => {
    const reference = leafKeys(
      lookup(en, "session.flow"),
      "session.flow",
    ).sort();
    const drift: string[] = [];
    for (const [locale, messages] of Object.entries(LOCALES)) {
      const current = leafKeys(
        lookup(messages, "session.flow"),
        "session.flow",
      ).sort();
      for (const key of reference) {
        if (!current.includes(key)) drift.push(`${locale} missing ${key}`);
      }
      for (const key of current) {
        if (!reference.includes(key)) drift.push(`${locale} extra ${key}`);
      }
    }
    expect(drift).toEqual([]);
  });

  it("keeps the same interpolation placeholders per key in all seven locales", () => {
    const reference = placeholderMap(en);
    // A translation that drops a placeholder renders "Reference " instead of
    // "Reference 2", so the guard needs proof it reads the placeholders at all.
    expect(reference.get("session.flow.unit.slot.reference")).toEqual([
      "index",
    ]);
    expect(reference.get("session.flow.runMeta")).toEqual([
      "duration",
      "model",
    ]);

    const drift: string[] = [];
    for (const [locale, messages] of Object.entries(LOCALES)) {
      const current = placeholderMap(messages);
      for (const [key, expected] of reference) {
        const actual = current.get(key);
        if (!actual) {
          drift.push(`${locale} missing ${key}`);
          continue;
        }
        if (actual.join(",") !== expected.join(",")) {
          drift.push(
            `${locale} ${key}: expected [${expected.join(", ")}], got [${actual.join(", ")}]`,
          );
        }
      }
    }
    expect(drift).toEqual([]);
  });
});
