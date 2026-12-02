import { describe, expect, it } from "vitest";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import { installWindowMocks } from "../../helpers/window";

describe("session chat cancel api", () => {
  it("defines a dedicated cancel channel", () => {
    expect(IPC_CHANNELS.PROMPT_SESSION_CHAT_CANCEL).toBe("prompt:session:chat:cancel");
  });

  it("exposes cancel by run id", async () => {
    const { api } = installWindowMocks();
    const reply = await window.api.promptSession.cancel("run-1");
    expect(api.promptSession.cancel).toHaveBeenCalledWith("run-1");
    expect(reply).toEqual({ ok: true, data: { canceled: true } });
  });
});
