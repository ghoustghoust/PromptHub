import { expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  closePromptHub,
  launchPromptHub,
  setAppSettings,
} from "./helpers/electron";

async function listSkills(page: Parameters<typeof setAppSettings>[0]) {
  return page.evaluate(async () => {
    const reply = await window.api.promptSession.listSkills();
    if (reply.ok !== true) throw new Error(reply.error.message);
    return reply.data;
  });
}

test("registers the built-in prompt-craft skill once on first run", async () => {
  test.setTimeout(180_000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-builtin-e2e-"));
  const profile = path.join(root, "profile");
  const env = { PROMPTHUB_E2E_BUILTIN_SEED: "1" };
  try {
    const first = await launchPromptHub(null, { userDataDir: profile, env });
    try {
      await setAppSettings(first.page, { language: "en", autoCheckUpdate: false });
      await expect
        .poll(async () => (await listSkills(first.page)).length, { timeout: 20_000 })
        .toBeGreaterThan(0);
      const skills = await listSkills(first.page);
      const promptCraft = skills.filter((skill) => skill.name === "prompt-craft");
      expect(promptCraft).toHaveLength(1);

      const card = await first.page.evaluate(async (packId) => {
        const reply = await window.api.promptSession.skillCard(packId);
        if (reply.ok !== true) throw new Error(reply.error.message);
        return reply.data;
      }, promptCraft[0]?.id ?? "");
      expect(card.name).toBe("prompt-craft");
      expect(card.files.length).toBeGreaterThan(0);
    } finally {
      await closePromptHub(first.app, profile, { preserveUserDataDir: true });
    }

    const second = await launchPromptHub(null, { userDataDir: profile, env });
    try {
      const skills = await listSkills(second.page);
      expect(skills.filter((skill) => skill.name === "prompt-craft")).toHaveLength(1);
    } finally {
      await closePromptHub(second.app, profile);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});