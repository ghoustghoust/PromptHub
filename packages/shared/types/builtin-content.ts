/**
 * Built-in content ships with the desktop installer and is registered on first
 * run. Tools are declarations only: implementations stay in the application and
 * skill packages never execute their own scripts.
 */
/**
 * Installable built-in content kinds. Skills ship as packages under the
 * resources root; references ship as the generated director-style catalog.
 */
export type BuiltinContentKind = "skill" | "reference";

export type BuiltinToolStatus = "planned" | "available";

export type BuiltinToolPermission =
  | "db:read"
  | "fs:read"
  | "model:call"
  | "image:read";

export interface BuiltinSkillTool {
  id: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  permissions: BuiltinToolPermission[];
  status: BuiltinToolStatus;
}

export interface BuiltinContentEntry {
  key: string;
  kind: BuiltinContentKind;
  slug: string;
  version: string;
  /** Path relative to the built-in resources root. */
  source: string;
  sourceHash: string;
  packName: string;
  tools?: BuiltinSkillTool[];
}

export interface BuiltinContentManifest {
  manifestVersion: 1;
  generatedAt: string;
  entries: BuiltinContentEntry[];
}

/** One validated dispatch into a declared built-in tool. */
export interface BuiltinToolRunRequest {
  id: string;
  input: unknown;
}

export type BuiltinToolErrorCode =
  | "UNKNOWN_TOOL"
  | "INVALID_INPUT"
  | "TOOL_FAILED";

export type BuiltinToolRunResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: { code: BuiltinToolErrorCode; message: string } };

export interface BuiltinInstallRecord {
  key: string;
  kind: BuiltinContentKind;
  version: string;
  sourceHash: string;
  targetPath: string;
  targetHash: string;
  packId: string | null;
  installedAt: number;
}