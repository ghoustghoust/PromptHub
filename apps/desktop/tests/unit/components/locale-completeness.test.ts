import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const LOCALES = path.resolve(__dirname, "../../../src/renderer/i18n/locales");
const LANGUAGES = ["zh", "zh-TW", "ja", "fr", "de", "es"];

function flatten(value: unknown, prefix = ""): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    return entry && typeof entry === "object" && !Array.isArray(entry)
      ? flatten(entry, full)
      : [full];
  });
}

function keysOf(locale: string): Set<string> {
  const file = path.join(LOCALES, `${locale}.json`);
  return new Set(flatten(JSON.parse(fs.readFileSync(file, "utf8"))));
}

describe("locale key coverage", () => {
  const english = keysOf("en");
  it.each(LANGUAGES)("%s has every English key", (locale) => {
    const localeKeys = keysOf(locale);
    const missing = [...english].filter((key) => !localeKeys.has(key));
    expect(missing).toEqual([]);
  });
});