import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const handleMock = vi.fn();

vi.mock("electron", () => ({
  ipcMain: { handle: handleMock },
}));

type Handler = (event: unknown, input?: unknown) => Promise<unknown>;
type Reply<T> = { ok: true; data: T } | { ok: false; error: { message: string } };

async function setup() {
  vi.resetModules();
  handleMock.mockReset();
  const [{ registerPromptCorpusIPC }, { IPC_CHANNELS }, dbModule] = await Promise.all([
    import("../../../src/main/ipc/prompt-corpus.ipc"),
    import("@prompthub/shared/constants/ipc-channels"),
    import("@prompthub/db"),
  ]);
  const { DatabaseAdapter, SCHEMA_TABLES, migratePromptCorpus, migratePromptVocabSchema } =
    dbModule;
  const db = new DatabaseAdapter(":memory:");
  db.exec(SCHEMA_TABLES);
  migratePromptVocabSchema(db);
  migratePromptCorpus(db);
  db.prepare(
    `INSERT INTO prompt_terms (
       id, category, subcategory, en, zh, series, template, "function",
       applicable_task, applicable_models, source, domain, validation_status, created_at
     ) VALUES (?, ?, NULL, ?, NULL, NULL, NULL, NULL, NULL, '[]', 'test', 'shared', 'unvalidated', 1)`,
  ).run("term-backlight", "lighting", "backlighting");
  registerPromptCorpusIPC(db);
  const handlers = Object.fromEntries(
    handleMock.mock.calls.map(([channel, handler]) => [channel, handler]),
  ) as Record<string, Handler>;
  return { db, handlers, IPC_CHANNELS };
}

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-corpus-ipc-"));
  fs.mkdirSync(path.join(root, "lexicon"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "lexicon", "index.json"),
    JSON.stringify({ entries: [{ t: "bikini", zh: "比基尼", p: "泳装" }] }),
    "utf8",
  );
  fs.mkdirSync(path.join(root, "packs"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "packs", "pack.json"),
    JSON.stringify({
      id: "ipc-pack",
      type: "pack",
      title: "IPC pack",
      entries: [{ id: "a", tags: "backlighting, solo" }],
    }),
    "utf8",
  );
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("prompt corpus IPC", () => {
  it("returns the link aggregates for an imported corpus folder", async () => {
    const { handlers, IPC_CHANNELS, db } = await setup();
    const response = (await handlers[IPC_CHANNELS.PROMPT_CORPUS_IMPORT](null, {
      folderPath: path.join(root, "packs"),
    })) as Reply<{ imported: number; link: { linkedEntries: number; links: number } }>;

    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(response.data.imported).toBe(1);
      expect(response.data.link.linkedEntries).toBe(1);
      expect(response.data.link.links).toBe(1);
    }
    db.close();
  });

  it("rejects a corpus import without a folder path", async () => {
    const { handlers, IPC_CHANNELS, db } = await setup();
    const response = (await handlers[IPC_CHANNELS.PROMPT_CORPUS_IMPORT](null, {
      folderPath: "   ",
    })) as Reply<unknown>;
    expect(response.ok).toBe(false);
    expect((response as Extract<Reply<unknown>, { ok: false }>).error.message).toMatch(
      /folderPath is required/,
    );
    db.close();
  });

  it("imports a vocabulary lexicon and returns counts only", async () => {
    const { handlers, IPC_CHANNELS, db } = await setup();
    const response = (await handlers[IPC_CHANNELS.PROMPT_VOCAB_IMPORT_LEXICON](null, {
      folderPath: root,
    })) as Reply<{ inserted: number; aliases: number }>;

    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(response.data.inserted).toBe(1);
      expect(response.data.aliases).toBe(1);
    }
    const stored = db.prepare("SELECT en FROM prompt_terms WHERE en = 'bikini'").get() as
      | { en: string }
      | undefined;
    expect(stored?.en).toBe("bikini");
    db.close();
  });

  it("rejects an empty vocabulary folder path", async () => {
    const { handlers, IPC_CHANNELS, db } = await setup();
    const response = (await handlers[IPC_CHANNELS.PROMPT_VOCAB_IMPORT_LEXICON](null, {
      folderPath: "",
    })) as Reply<unknown>;
    expect(response.ok).toBe(false);
    expect((response as Extract<Reply<unknown>, { ok: false }>).error.message).toMatch(
      /folderPath is required/,
    );
    db.close();
  });

  it("surfaces a link failure as an IPC error while keeping the entries", async () => {
    const { handlers, IPC_CHANNELS, db } = await setup();
    db.exec("ALTER TABLE prompt_terms RENAME TO prompt_terms_offline");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = (await handlers[IPC_CHANNELS.PROMPT_CORPUS_IMPORT](null, {
        folderPath: path.join(root, "packs"),
      })) as Reply<unknown>;
      expect(response.ok).toBe(false);
      expect((response as Extract<Reply<unknown>, { ok: false }>).error.message).toMatch(
        /term linking failed/,
      );
    } finally {
      error.mockRestore();
    }
    const stored = db
      .prepare("SELECT COUNT(*) AS count FROM prompt_corpus_entries")
      .get() as { count: number };
    expect(stored.count).toBe(1);
    db.close();
  });

  it("surfaces a vocabulary relink failure while keeping the terms", async () => {
    const { handlers, IPC_CHANNELS, db } = await setup();
    db.exec(
      "ALTER TABLE prompt_corpus_entries RENAME TO prompt_corpus_entries_offline",
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = (await handlers[IPC_CHANNELS.PROMPT_VOCAB_IMPORT_LEXICON](null, {
        folderPath: root,
      })) as Reply<unknown>;
      expect(response.ok).toBe(false);
      expect((response as Extract<Reply<unknown>, { ok: false }>).error.message).toMatch(
        /relink/i,
      );
      expect(logged).toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
    const stored = db.prepare("SELECT en FROM prompt_terms WHERE en = 'bikini'").get() as
      | { en: string }
      | undefined;
    expect(stored?.en).toBe("bikini");
    db.close();
  });
});
