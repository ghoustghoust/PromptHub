import path from "node:path";
import { DatabaseAdapter, migratePromptCorpus, SCHEMA_TABLES } from "@prompthub/db";
import { linkPromptCorpusTerms } from "@prompthub/core";

const dbPath =
  process.argv[2] ??
  (process.env.APPDATA
    ? path.join(process.env.APPDATA, "PromptHub", "data", "prompthub.db")
    : "");

if (!dbPath) {
  console.error("Usage: tsx scripts/link-prompt-craft-corpus.ts <db-path>");
  process.exit(1);
}

const db = new DatabaseAdapter(path.resolve(dbPath));
try {
  db.exec(SCHEMA_TABLES);
  migratePromptCorpus(db);
  const result = linkPromptCorpusTerms(db);
  console.log("PROMPT_CORPUS_LINKS", JSON.stringify(result));
} finally {
  db.close();
}