import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SCHEMA_TABLES } from "@prompthub/db";
import DatabaseAdapter from "../../../src/main/database/sqlite";

let db: DatabaseAdapter.Database;

beforeEach(() => {
  db = new DatabaseAdapter(":memory:");
});

afterEach(() => db.close());

describe("fresh install schema", () => {
  it("creates the custom orchestration, corpus and builtin tables", () => {
    db.exec(SCHEMA_TABLES);
    const names = (
      db.all("SELECT name FROM sqlite_master WHERE type = 'table'") as Array<{
        name: string;
      }>
    ).map((row) => row.name);

    expect(names).toEqual(
      expect.arrayContaining([
        "prompt_orchestration_runs",
        "prompt_corpus_entries",
        "prompt_corpus_term_links",
        "builtin_content_installs",
      ]),
    );
  });
});