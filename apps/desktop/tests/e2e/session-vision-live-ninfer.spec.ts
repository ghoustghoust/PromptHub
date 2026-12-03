import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { LocalLlamaEngineConfig } from "@prompthub/shared/types";
import { closePromptHub, launchPromptHub, setAppLanguage, setAppSettings } from "./helpers/electron";

const CONFIG = path.resolve(__dirname, "../../../../.userdata/profile-ninfer/config/local-llama.json");
const IMAGE = path.resolve(__dirname, "../../../../prompt/library/image-library/models/GHIL/portrait/thumbs/f000a1c4200.webp");
const MODEL_ID = "model_local_llama_cpp";

test.skip(
  process.env.PROMPTHUB_LIVE_NINJER !== "1" ||
    !fs.existsSync(CONFIG) ||
    !fs.existsSync(IMAGE),
  "Requires PROMPTHUB_LIVE_NINJER=1, the local NInfer config and the portrait fixture.",
);

test("Session describes a real image with the local vision engine", async () => {
  test.setTimeout(900_000);
  const source = JSON.parse(fs.readFileSync(CONFIG, "utf8")) as LocalLlamaEngineConfig;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prompthub-session-vision-"));
  const profile = path.join(root, "profile");
  const { app, page } = await launchPromptHub(null, { userDataDir: profile });
  const started = Date.now();
  try {
    await setAppSettings(page, {
      language: "en",
      autoCheckUpdate: false,
      modelRouteDefaults: { mainText: MODEL_ID, visionText: MODEL_ID },
      aiModels: [{
        id: MODEL_ID,
        type: "chat",
        provider: "llama",
        apiProtocol: "openai",
        apiKey: "",
        apiUrl: `http://127.0.0.1:${source.port ?? 8080}/v1`,
        model: source.inferModelId || "local",
        isDefault: true,
        capabilities: { chat: true, vision: true },
      }],
    });
    await page.evaluate(async (nextConfig) => {
      await window.api.localLlama.unload().catch(() => undefined);
      await window.api.localLlama.saveConfig(nextConfig);
    }, source);
    await page.getByRole("button", { name: "Session", exact: true }).click();
    await expect(page.getByTestId("session-composer")).toBeVisible({ timeout: 60_000 });
    const start = page.getByTestId("session-local-engine-start");
    if ((await start.count()) > 0) await start.click();
    await expect(page.getByTestId("session-local-engine-start")).toHaveCount(0, {
      timeout: 300_000,
    });

    await page.getByTestId("session-attachment-input").setInputFiles(IMAGE);
    await expect(page.getByTestId("session-draft-attachment")).toHaveCount(1, {
      timeout: 30_000,
    });
    const describe = page.getByTestId("session-attachment-describe");
    await expect(describe).toBeVisible();
    await describe.click();
    const description = page.getByTestId("session-attachment-description");
    await expect(description).toBeVisible({ timeout: 300_000 });
    const text = (await description.innerText()).trim();
    console.log(JSON.stringify({
      elapsedMs: Date.now() - started,
      descriptionLength: text.length,
      model: MODEL_ID,
    }));
    expect(text.length).toBeGreaterThan(20);
  } finally {
    await app.evaluate(() => window.api.localLlama.unload().catch(() => undefined)).catch(() => undefined);
    await closePromptHub(app, profile, { preserveUserDataDir: false });
    fs.rmSync(root, { recursive: true, force: true });
  }
});
