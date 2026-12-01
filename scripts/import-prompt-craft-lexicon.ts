import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DatabaseAdapter,
  migratePromptVocabSchema,
  SCHEMA_TABLES,
} from "@prompthub/db";
import { importPromptCraftLexicon } from "@prompthub/core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const indexPath = path.join(
  ROOT,
  "prompt",
  "corpus",
  "prompt-craft",
  "lexicon",
  "index.json",
);
const dbPath =
  process.argv[2] ??
  (process.env.APPDATA
    ? path.join(process.env.APPDATA, "PromptHub", "data", "prompthub.db")
    : "");

if (!dbPath) {
  console.error(
    "Usage: tsx scripts/import-prompt-craft-lexicon.ts <db-path>",
  );
  process.exit(1);
}
if (!fs.existsSync(indexPath)) {
  console.error(`Lexicon index is missing: ${indexPath}`);
  process.exit(1);
}

const db = new DatabaseAdapter(path.resolve(dbPath));
try {
  db.exec(SCHEMA_TABLES);
  migratePromptVocabSchema(db);
  const index: unknown = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  const result = importPromptCraftLexicon(db, index);
  console.log("PROMPT_CRAFT_LEXICON", JSON.stringify(result));
} finally {
  db.close();
}