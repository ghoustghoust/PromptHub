import { createHash } from "node:crypto";
import type Database from "@prompthub/db/adapter";
import { normalizeEntityKey } from "@prompthub/shared/utils/prompt-entity-key";
import { resolveTermKey } from "@prompthub/shared/utils/prompt-term-key";

const SOURCE = "prompt-craft-lexicon";

const CATEGORY_BY_PATH: Record<string, string> = {
  角色图鉴: "character",
  背景: "environment",
  裙子: "clothing",
  套装: "clothing",
  裤子: "clothing",
  衬衫: "clothing",
  上衣: "clothing",
  泳装: "clothing",
  礼服: "clothing",
  传统服饰: "clothing",
  袜子: "clothing",
  鞋子: "clothing",
  发饰: "accessory",
  头饰: "accessory",
  面部配饰: "accessory",
  身体配饰: "accessory",
  颈部配饰: "accessory",
  手部配饰: "accessory",
  耳饰: "accessory",
  面部表情: "expression",
  手势: "pose",
  手臂姿势: "pose",
  腿部姿势与移动: "pose",
  "姿势-基础姿势": "pose",
  日常行为: "pose",
  物体互动: "pose",
  多人互动: "pose",
  画风: "style",
  色彩光影: "lighting",
  视角构图: "composition",
  眼睛: "face",
  身体部位: "body",
  武器: "props",
  二次元属性: "meta",
  二创属性: "meta",
  招牌梗: "meta",
};

const SKIP_TAG_PATTERNS = [
  /^artist\s*:/i,
  /^rating\s*:/i,
  /^year\s+\d{4}$/i,
  /^(?:best|amazing|high|very high|normal|worst|low|bad) quality$/i,
  /^(?:masterpiece|very aesthetic|absurdres|highres|no text|location|signature|watermark|unfinished)$/i,
];

export interface PromptCraftLexiconImportResult {
  inserted: number;
  updatedZh: number;
  aliases: number;
  skipped: number;
}

interface Candidate {
  tag: string;
  display: string;
  zh: string;
  category: string;
  subcategory: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/\u0000/g, "").normalize("NFKC").trim()
    : "";
}

function readEntries(index: unknown): Array<Record<string, unknown>> {
  if (!isRecord(index) || !Array.isArray(index.entries)) {
    throw new Error("Lexicon index must be an object with an entries array");
  }
  return index.entries.flatMap((entry) => (isRecord(entry) ? [entry] : []));
}

function categoryFor(path: string): string {
  const first = path.split("/")[0]?.trim() ?? "";
  return CATEGORY_BY_PATH[first] ?? "meta";
}

function shouldSkip(tag: string): boolean {
  if (tag.length < 2 || tag.length > 80) return true;
  if (/[,{}\[\]<>\n\r]/.test(tag)) return true;
  if (tag.includes("::") || tag.includes(":") || tag.startsWith("-")) return true;
  if (!/[a-z\u3400-\u9fff]/i.test(tag)) return true;
  return SKIP_TAG_PATTERNS.some((pattern) => pattern.test(tag));
}

function candidates(entries: Array<Record<string, unknown>>): Candidate[] {
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const entry of entries) {
    const rawTag = text(entry.t);
    if (!rawTag || shouldSkip(rawTag)) continue;
    const key = resolveTermKey(rawTag);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const path = text(entry.p);
    out.push({
      tag: rawTag,
      display: rawTag.replace(/_+/g, " ").replace(/\s+/g, " ").trim(),
      zh: text(entry.zh),
      category: categoryFor(path),
      subcategory: path ? path.slice(0, 60) : null,
    });
  }
  return out;
}

function termId(key: string): string {
  return `pcl:${createHash("sha1").update(key).digest("hex").slice(0, 16)}`;
}

interface ExistingTerm {
  id: string;
  zh: string;
}

/**
 * Imports the prompt-craft lexicon as ordinary vocabulary terms. Existing
 * terms gain a Chinese translation; new terms keep the exact danbooru tag in
 * `template` while exposing a readable `en`. Re-running replaces this source.
 */
export function importPromptCraftLexicon(
  db: Database.Database,
  index: unknown,
): PromptCraftLexiconImportResult {
  const rawEntries = readEntries(index);
  const entries = candidates(rawEntries);
  const now = Date.now();
  const result: PromptCraftLexiconImportResult = {
    inserted: 0,
    updatedZh: 0,
    aliases: 0,
    skipped: rawEntries.length - entries.length,
  };
  const run = db.transaction(() => {
    db.prepare(
      "DELETE FROM term_aliases WHERE term_id IN (SELECT id FROM prompt_terms WHERE source = ?)",
    ).run(SOURCE);
    db.prepare("DELETE FROM prompt_terms WHERE source = ?").run(SOURCE);

    const byKey = new Map<string, ExistingTerm>();
    const byAlias = new Map<string, ExistingTerm>();
    for (const row of db
      .prepare("SELECT id, en, zh FROM prompt_terms")
      .all() as Array<{ id: string; en: string; zh: string | null }>) {
      const existing: ExistingTerm = { id: row.id, zh: row.zh ?? "" };
      const key = resolveTermKey(row.en);
      if (key && !byKey.has(key)) byKey.set(key, existing);
      const entityKey = normalizeEntityKey(row.en);
      if (entityKey && !byAlias.has(entityKey)) byAlias.set(entityKey, existing);
    }
    for (const row of db
      .prepare("SELECT term_id, alias_key FROM term_aliases")
      .all() as Array<{ term_id: string; alias_key: string }>) {
      if (!byAlias.has(row.alias_key)) {
        byAlias.set(row.alias_key, { id: row.term_id, zh: "" });
      }
    }

    const insertTerm = db.prepare(
      `INSERT OR IGNORE INTO prompt_terms (
         id, category, subcategory, en, zh, series, template, "function",
         applicable_task, applicable_models, source, domain, validation_status, created_at
       ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, NULL, '[]', ?, 'shared', 'unvalidated', ?)`,
    );
    const updateZh = db.prepare(
      "UPDATE prompt_terms SET zh = ? WHERE id = ? AND (zh IS NULL OR trim(zh) = '')",
    );
    const insertAlias = db.prepare(
      `INSERT OR IGNORE INTO term_aliases
         (term_id, alias, alias_key, kind, origin, created_at)
       VALUES (?, ?, ?, 'zh', 'derived', ?)`,
    );

    for (const candidate of entries) {
      const key = resolveTermKey(candidate.tag);
      const entityKey = normalizeEntityKey(candidate.tag);
      const existing = byKey.get(key) ?? byAlias.get(entityKey);
      let id = existing?.id ?? "";
      if (existing) {
        if (candidate.zh && !existing.zh.trim()) {
          const updated = updateZh.run(candidate.zh, existing.id);
          if (Number(updated.changes ?? 0) > 0) result.updatedZh += 1;
        }
      } else {
        id = termId(key);
        const inserted = insertTerm.run(
          id,
          candidate.category,
          candidate.subcategory,
          candidate.display,
          candidate.zh || null,
          candidate.tag,
          SOURCE,
          now,
        );
        if (Number(inserted.changes ?? 0) > 0) {
          result.inserted += 1;
          byKey.set(key, { id, zh: candidate.zh });
        }
      }
      const aliasKey = candidate.zh ? normalizeEntityKey(candidate.zh) : "";
      if (id && aliasKey && aliasKey.length >= 2) {
        const alias = insertAlias.run(id, candidate.zh, aliasKey, now);
        if (Number(alias.changes ?? 0) > 0) result.aliases += 1;
      }
    }
  });
  run();
  return result;
}