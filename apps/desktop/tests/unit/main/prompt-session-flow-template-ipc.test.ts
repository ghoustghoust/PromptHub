import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PromptKnowledgeDB,
  SCHEMA_TABLES,
  migratePromptKnowledge,
} from "@prompthub/db";
import type {
  PromptKnowledgeModule,
  PromptKnowledgePack,
} from "@prompthub/shared/types";
import DatabaseAdapter from "../../../src/main/database/sqlite";

const handleMock = vi.fn();

vi.mock("electron", () => ({ ipcMain: { handle: handleMock } }));
vi.mock("@prompthub/core", async () => {
  // The template parser is the contract under test, so the real module is used;
  // only the model dependencies the session service imports are stubbed.
  const template = await import("@prompthub/core/prompt-flow-template");
  return {
    ...template,
    coreAIConfigService: { read: () => ({ models: [], modelRouteDefaults: {} }) },
    OpenAiCompatiblePromptLlm: class {
      complete(): Promise<string> {
        return Promise.resolve("");
      }
    },
  };
});

type Handler = (event: unknown, input: unknown) => Promise<unknown>;

const handlers = new Map<string, Handler>();
const roots: string[] = [];
let db: DatabaseAdapter.Database;
let channels: typeof import("@prompthub/shared/constants/ipc-channels").IPC_CHANNELS;

const FLOW = {
  id: "demo-flow",
  title: "Demo",
  version: 1,
  steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }],
};

async function invoke<T>(channel: string, input?: unknown): Promise<T> {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`No handler registered for ${channel}`);
  // Test-only widening: the mocked handler resolves the real reply envelope.
  return (await handler({}, input)) as T;
}

function makeSkillRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompt-flow-skill-ipc-"));
  roots.push(root);
  fs.writeFileSync(path.join(root, "SKILL.md"), "---\nname: demo\n---\n");
  return root;
}

function pack(root: string): PromptKnowledgePack {
  return {
    id: "demo-pack",
    name: "Demo Skill",
    kind: "skill",
    sourcePath: root,
    sourceHash: "hash",
    version: "1.0.0",
    status: "ready",
    createdAt: 1,
    updatedAt: 1,
  };
}

function module(): PromptKnowledgeModule {
  return {
    id: "module-skill",
    packId: "demo-pack",
    moduleKey: "SKILL.md",
    title: "SKILL",
    category: "knowledge",
    priority: "P0",
    role: "knowledge",
    contractGroups: [],
    layer: "P",
    triggers: [],
    dependsOn: [],
    content: "demo",
    contentHash: "hash",
    tokens: 1,
    ord: 0,
  };
}

function seedPack(root: string): void {
  new PromptKnowledgeDB(db).createPack(pack(root), [module()]);
}

beforeEach(async () => {
  handleMock.mockReset();
  handlers.clear();
  handleMock.mockImplementation((channel: string, handler: Handler) => {
    handlers.set(channel, handler);
  });
  db = new DatabaseAdapter(":memory:");
  db.exec(SCHEMA_TABLES);
  migratePromptKnowledge(db);
  const [{ registerPromptSessionIPC }, sharedChannels] = await Promise.all([
    import("../../../src/main/ipc/prompt-session.ipc"),
    import("@prompthub/shared/constants/ipc-channels"),
  ]);
  channels = sharedChannels.IPC_CHANNELS;
  registerPromptSessionIPC(db);
});

afterEach(() => {
  db.close();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("session flow template IPC", () => {
  it("returns the validated template a Skill declares", async () => {
    const root = makeSkillRoot();
    fs.writeFileSync(path.join(root, "flow.json"), JSON.stringify(FLOW));
    seedPack(root);

    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_TEMPLATE, { packId: "demo-pack" }),
    ).toMatchObject({ ok: true, data: { id: "demo-flow", steps: [{ id: "a" }] } });
  });

  it("returns null when the Skill declares no flow.json", async () => {
    const root = makeSkillRoot();
    seedPack(root);

    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_TEMPLATE, { packId: "demo-pack" }),
    ).toEqual({ ok: true, data: null });
  });

  it("reports a broken template as a structured error instead of null", async () => {
    const root = makeSkillRoot();
    fs.writeFileSync(path.join(root, "flow.json"), "{not json");
    seedPack(root);

    expect(
      await invoke(channels.PROMPT_SESSION_FLOW_TEMPLATE, { packId: "demo-pack" }),
    ).toMatchObject({
      ok: false,
      error: { code: "PROMPT_SESSION_IPC_ERROR", message: /not valid JSON for pack demo-pack/ },
    });
  });

  it("rejects a payload without a pack id", async () => {
    seedPack(makeSkillRoot());

    expect(await invoke(channels.PROMPT_SESSION_FLOW_TEMPLATE, {})).toMatchObject({
      ok: false,
      error: { message: /packId is required/ },
    });
  });
});
