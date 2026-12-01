import { ipcRenderer } from "electron";
import { IPC_CHANNELS } from "@prompthub/shared/constants/ipc-channels";
import type {
  BuiltinToolRunRequest,
  BuiltinToolRunResult,
} from "@prompthub/shared/types";

export const builtinToolApi = {
  /** Runs one declared built-in tool; callers narrow the generic to the tool. */
  run: <T = unknown>(
    request: BuiltinToolRunRequest,
  ): Promise<BuiltinToolRunResult<T>> =>
    ipcRenderer.invoke(IPC_CHANNELS.BUILTIN_TOOL_RUN, request) as Promise<
      BuiltinToolRunResult<T>
    >,
};