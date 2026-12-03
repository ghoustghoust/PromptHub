import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DatabaseAdapter,
  PromptVocabDB,
  SCHEMA_INDEXES,
  SCHEMA_TABLES,
} from "@prompthub/db";
import type { PromptOrchestrationInput } from "@prompthub/shared/types";
import { selectPromptTerms } from "../src/prompt-orchestrator-vocabulary";

let database: DatabaseAdapter.Database;
let vocabulary: PromptVocabDB;

beforeEach(() => {
  database = new DatabaseAdapter(":memory:");
  database.exec(SCHEMA_TABLES);
  database.exec(SCHEMA_INDEXES);
  vocabulary = new PromptVocabDB(database);
});

afterEach(() => database.close());

describe("deterministic vocabulary selection", () => {
  it("honors the selected domain on the non-tool path", () => {
    const createdAt = "2026-11-22T00:00:00.000Z";
    vocabulary.addTerm({
      id: "light-anime",
      category: "lighting",
      en: "soft anime light",
      domain: "anime",
      validationStatus: "validated",
      createdAt,
    });
    vocabulary.addTerm({
      id: "light-real",
      category: "lighting",
      en: "soft photo light",
      domain: "real",
      validationStatus: "validated",
      createdAt,
    });

    const input: PromptOrchestrationInput = {
      prompt: "a portrait",
      skill: "moss",
      mode: "professional",
      outputFormat: "caption",
      categories: ["lighting"],
      domain: "anime",
    };

    const selection = selectPromptTerms(vocabulary, input);
    const ids = selection.terms.map((term) => term.id);

    expect(ids).toContain("light-anime");
    expect(ids).not.toContain("light-real");
  });
});