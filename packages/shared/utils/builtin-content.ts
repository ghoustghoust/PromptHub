import type {
  BuiltinContentEntry,
  BuiltinContentManifest,
  BuiltinSkillTool,
  BuiltinToolPermission,
  BuiltinToolStatus,
} from "../types/builtin-content";

const KEY_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const TOOL_ID_PATTERN = /^[a-z][a-z0-9]*(?:\.[a-z0-9]+)*$/;
const PERMISSIONS: ReadonlySet<string> = new Set([
  "db:read",
  "fs:read",
  "model:call",
  "image:read",
]);
const TOOL_STATUSES: ReadonlySet<string> = new Set(["planned", "available"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readText(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Built-in manifest ${field} must be a non-empty string`);
  }
  return value.trim();
}

function readSource(value: unknown, field: string): string {
  const source = readText(value, field);
  if (source.startsWith("/") || source.startsWith("\\") || source.includes("..")) {
    throw new Error(`Built-in manifest ${field} must stay inside the resources root`);
  }
  return source.replace(/\\/g, "/");
}

function parseTool(value: unknown, entryKey: string, index: number): BuiltinSkillTool {
  if (!isRecord(value)) {
    throw new Error(`Built-in manifest ${entryKey}.tools[${index}] must be an object`);
  }
  const id = readText(value.id, `${entryKey}.tools[${index}].id`);
  if (!TOOL_ID_PATTERN.test(id)) {
    throw new Error(`Built-in tool id is invalid: ${id}`);
  }
  const permissionsValue = value.permissions;
  if (!Array.isArray(permissionsValue)) {
    throw new Error(`Built-in tool ${id} permissions must be an array`);
  }
  const permissions = permissionsValue.map((permission) => {
    if (typeof permission !== "string" || !PERMISSIONS.has(permission)) {
      throw new Error(`Built-in tool ${id} has an unsupported permission`);
    }
    return permission as BuiltinToolPermission;
  });
  const status = readText(value.status, `${id}.status`);
  if (!TOOL_STATUSES.has(status)) {
    throw new Error(`Built-in tool ${id} status must be planned or available`);
  }
  if (!isRecord(value.inputSchema)) {
    throw new Error(`Built-in tool ${id} inputSchema must be an object`);
  }
  return {
    id,
    name: readText(value.name, `${id}.name`),
    description: readText(value.description, `${id}.description`),
    inputSchema: value.inputSchema,
    permissions,
    status: status as BuiltinToolStatus,
  };
}

function parseEntry(value: unknown, index: number): BuiltinContentEntry {
  if (!isRecord(value)) {
    throw new Error(`Built-in manifest entries[${index}] must be an object`);
  }
  const key = readText(value.key, `entries[${index}].key`);
  if (!KEY_PATTERN.test(key)) {
    throw new Error(`Built-in entry key is invalid: ${key}`);
  }
  const slug = readText(value.slug, `${key}.slug`);
  if (!KEY_PATTERN.test(slug)) {
    throw new Error(`Built-in entry slug is invalid: ${slug}`);
  }
  /**
   * The manifest installs skill packages; reference catalogs ship separately.
   * The kind union now also covers references, so reject them explicitly
   * instead of relying on a single-value comparison.
   */
  if (value.kind !== "skill") {
    throw new Error(
      `Built-in manifest entry ${key} must declare kind "skill", received ${JSON.stringify(value.kind)}`,
    );
  }
  const sourceHash = readText(value.sourceHash, `${key}.sourceHash`);
  if (!HASH_PATTERN.test(sourceHash)) {
    throw new Error(`Built-in entry ${key} sourceHash must be a sha256 hex digest`);
  }
  const toolsValue = value.tools;
  let tools: BuiltinSkillTool[] | undefined;
  if (toolsValue !== undefined) {
    if (!Array.isArray(toolsValue)) {
      throw new Error(`Built-in entry ${key}.tools must be an array`);
    }
    const seen = new Set<string>();
    tools = toolsValue.map((tool, toolIndex) => {
      const parsed = parseTool(tool, key, toolIndex);
      if (seen.has(parsed.id)) {
        throw new Error(`Built-in entry ${key} has duplicate tool id ${parsed.id}`);
      }
      seen.add(parsed.id);
      return parsed;
    });
  }
  return {
    key,
    kind: "skill",
    slug,
    version: readText(value.version, `${key}.version`),
    source: readSource(value.source, `${key}.source`),
    sourceHash,
    packName: readText(value.packName, `${key}.packName`),
    ...(tools ? { tools } : {}),
  };
}

/** Throws on a malformed manifest; callers decide whether to skip the seed. */
export function parseBuiltinContentManifest(value: unknown): BuiltinContentManifest {
  if (!isRecord(value)) {
    throw new Error("Built-in manifest must be an object");
  }
  if (value.manifestVersion !== 1) {
    throw new Error("Built-in manifest version must be 1");
  }
  if (!Array.isArray(value.entries) || value.entries.length === 0) {
    throw new Error("Built-in manifest entries must be a non-empty array");
  }
  const seen = new Set<string>();
  const entries = value.entries.map((entry, index) => {
    const parsed = parseEntry(entry, index);
    if (seen.has(parsed.key)) {
      throw new Error(`Built-in manifest has duplicate key ${parsed.key}`);
    }
    seen.add(parsed.key);
    return parsed;
  });
  return {
    manifestVersion: 1,
    generatedAt: readText(value.generatedAt, "generatedAt"),
    entries,
  };
}