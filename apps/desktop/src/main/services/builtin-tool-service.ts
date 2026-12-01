import {
  alignMossLayoutBoxes,
  diagnoseMossLayout,
  MAX_ALIGN_GRID_PX,
  MIN_ALIGN_GRID_PX,
  mossLayoutValidationError,
  previewMossLayout,
} from "@prompthub/core";
import type { PromptCorpusDB } from "@prompthub/db";
import type {
  BuiltinToolRunResult,
  PromptMossLayoutDraft,
  PromptMossLayoutReferenceMetrics,
} from "@prompthub/shared/types";
import { parseTermExamplesRequest } from "./prompt-corpus-service";

/** Everything a built-in tool may reach outside its own pure computation. */
export interface BuiltinToolDeps {
  corpus: Pick<PromptCorpusDB, "examplesForTerm">;
}

type ToolInput = Record<string, unknown>;
type ToolHandler = (input: ToolInput) => unknown;
/** Domain check that runs after the declared JSON schema has passed. */
type ToolInputCheck = (input: ToolInput) => string | null;

interface BuiltinToolDefinition {
  schema: ToolInput;
  handler: ToolHandler;
  validate?: ToolInputCheck;
}

/** Declared tool surface, including the schema the manifest must mirror. */
export interface BuiltinToolDefinitionSummary {
  id: string;
  schema: Record<string, unknown>;
}

export interface BuiltinToolRegistry {
  run(id: string, input: unknown): BuiltinToolRunResult;
  /** Sorted ids; the manifest `available` set must match this exactly. */
  listIds(): string[];
  /** Sorted definitions; every `available` manifest entry must match one schema. */
  listDefinitions(): BuiltinToolDefinitionSummary[];
}

const CORPUS_EXAMPLES_SCHEMA: ToolInput = {
  type: "object",
  additionalProperties: false,
  required: ["termId"],
  properties: {
    termId: { type: "string" },
    limit: { type: "number", minimum: 1, maximum: 20 },
  },
};

const MOSS_LINT_SCHEMA: ToolInput = {
  type: "object",
  additionalProperties: false,
  required: ["draft"],
  properties: {
    draft: { type: "object" },
    referenceMetrics: {
      type: "object",
      additionalProperties: false,
      properties: {
        width: { type: "number", minimum: 1 },
        height: { type: "number", minimum: 1 },
        aspectRatio: { type: "number", minimum: 0 },
      },
    },
  },
};

const LAYOUT_ALIGN_SCHEMA: ToolInput = {
  type: "object",
  additionalProperties: false,
  required: ["draft"],
  properties: {
    draft: { type: "object" },
    gridPx: {
      type: "integer",
      minimum: MIN_ALIGN_GRID_PX,
      maximum: MAX_ALIGN_GRID_PX,
    },
  },
};

const LAYOUT_PREVIEW_SCHEMA: ToolInput = {
  type: "object",
  additionalProperties: false,
  required: ["draft"],
  properties: { draft: { type: "object" } },
};

function isPlainObject(value: unknown): value is ToolInput {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function prefixed(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

/**
 * Checks only the keywords this repository's manifests use: `type`
 * (object/string/number/integer/boolean/array), `required`,
 * `additionalProperties: false`, `properties`, `minimum`, `maximum`.
 * Unknown keywords are ignored by design.
 */
function validateValue(
  schema: ToolInput,
  value: unknown,
  path: string,
): string | null {
  const type = schema.type;
  if (typeof type === "string") {
    const invalidType = validateType(type, value, path);
    if (invalidType) return invalidType;
  }
  if (typeof value === "number") {
    const minimum = schema.minimum;
    const maximum = schema.maximum;
    if (typeof minimum === "number" && value < minimum) {
      return `${path || "input"} must be >= ${minimum}`;
    }
    if (typeof maximum === "number" && value > maximum) {
      return `${path || "input"} must be <= ${maximum}`;
    }
  }
  if (isPlainObject(value)) return validateObject(schema, value, path);
  if (Array.isArray(value) && isPlainObject(schema.items)) {
    for (let index = 0; index < value.length; index += 1) {
      const invalidItem = validateValue(
        schema.items,
        value[index],
        `${path}[${index}]`,
      );
      if (invalidItem) return invalidItem;
    }
  }
  return null;
}

function validateType(type: string, value: unknown, path: string): string | null {
  const label = path || "input";
  switch (type) {
    case "object":
      return isPlainObject(value) ? null : `${label} must be an object`;
    case "array":
      return Array.isArray(value) ? null : `${label} must be an array`;
    case "string":
      return typeof value === "string" ? null : `${label} must be a string`;
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? null
        : `${label} must be a number`;
    case "integer":
      return typeof value === "number" && Number.isInteger(value)
        ? null
        : `${label} must be an integer`;
    case "boolean":
      return typeof value === "boolean" ? null : `${label} must be a boolean`;
    default:
      // A schema this validator cannot enforce must not be treated as valid.
      return `${label} uses unsupported schema type "${type}"`;
  }
}

function validateObject(
  schema: ToolInput,
  value: ToolInput,
  path: string,
): string | null {
  const properties = isPlainObject(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const key of required) {
    if (typeof key !== "string") continue;
    if (value[key] === undefined) return `${prefixed(path, key)} is required`;
  }
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(value)) {
      if (!Object.prototype.hasOwnProperty.call(properties, key)) {
        return `${prefixed(path, key)} is not an allowed property`;
      }
    }
  }
  for (const [key, propertySchema] of Object.entries(properties)) {
    if (!isPlainObject(propertySchema)) continue;
    const propertyValue = value[key];
    if (propertyValue === undefined) continue;
    const invalidProperty = validateValue(
      propertySchema,
      propertyValue,
      prefixed(path, key),
    );
    if (invalidProperty) return invalidProperty;
  }
  return null;
}

/**
 * Validates one tool input against the declared schema subset. Exported so the
 * registry's own schema contract, including fail-closed type handling, is
 * covered by tests without reaching the handlers.
 */
export function validateToolInput(
  schema: Record<string, unknown>,
  input: unknown,
): string | null {
  return validateValue(schema, input, "");
}

function stringField(input: ToolInput, key: string): string {
  const value = input[key];
  return typeof value === "string" ? value : "";
}

function numberField(input: ToolInput, key: string): number | undefined {
  const value = input[key];
  return typeof value === "number" ? value : undefined;
}

/**
 * The tool's domain check already ran `mossLayoutValidationError`, so the cast
 * only restores the type the validator proved.
 */
function draftField(input: ToolInput): PromptMossLayoutDraft {
  return input.draft as PromptMossLayoutDraft;
}

/**
 * The schema already proved every present metric is a bounded number, so this
 * only copies the declared keys instead of forwarding an unvalidated object.
 */
function referenceMetricsField(
  input: ToolInput,
): PromptMossLayoutReferenceMetrics | undefined {
  const value = input.referenceMetrics;
  if (!isPlainObject(value)) return undefined;
  const metrics: PromptMossLayoutReferenceMetrics = {};
  for (const key of ["width", "height", "aspectRatio"] as const) {
    const metric = value[key];
    if (typeof metric === "number") metrics[key] = metric;
  }
  return Object.keys(metrics).length > 0 ? metrics : undefined;
}

function layoutDraftError(input: ToolInput): string | null {
  return mossLayoutValidationError(input.draft);
}

function defineTools(deps: BuiltinToolDeps): Map<string, BuiltinToolDefinition> {
  const tools = new Map<string, BuiltinToolDefinition>();
  tools.set("corpus.examples", {
    schema: CORPUS_EXAMPLES_SCHEMA,
    validate: (input) => {
      const termId = stringField(input, "termId").replace(/\u0000/g, "").trim();
      return termId ? null : "termId is required";
    },
    handler: (input) => {
      const limit = numberField(input, "limit");
      const request = parseTermExamplesRequest({
        termId: stringField(input, "termId"),
        ...(limit !== undefined ? { limit } : {}),
      });
      return deps.corpus.examplesForTerm(request.termId, request.limit);
    },
  });
  tools.set("moss.lint", {
    schema: MOSS_LINT_SCHEMA,
    validate: layoutDraftError,
    handler: (input) =>
      diagnoseMossLayout(draftField(input), referenceMetricsField(input)),
  });
  tools.set("layout.align", {
    schema: LAYOUT_ALIGN_SCHEMA,
    validate: layoutDraftError,
    handler: (input) =>
      alignMossLayoutBoxes(
        draftField(input),
        numberField(input, "gridPx") ?? MIN_ALIGN_GRID_PX,
      ),
  });
  tools.set("layout.preview", {
    schema: LAYOUT_PREVIEW_SCHEMA,
    validate: layoutDraftError,
    handler: (input) => previewMossLayout(draftField(input)),
  });
  return tools;
}

/** One registry over the declared built-in tools; handlers live in the app. */
export function createBuiltinToolRegistry(
  deps: BuiltinToolDeps,
): BuiltinToolRegistry {
  const tools = defineTools(deps);
  return {
    run(id, input) {
      const tool = tools.get(id);
      if (!tool) {
        return {
          ok: false,
          error: { code: "UNKNOWN_TOOL", message: `Unknown built-in tool: ${id}` },
        };
      }
      const invalidInput = validateToolInput(tool.schema, input);
      if (invalidInput) {
        return {
          ok: false,
          error: { code: "INVALID_INPUT", message: `${id}: ${invalidInput}` },
        };
      }
      const inputObject = isPlainObject(input) ? input : {};
      const invalidDomain = tool.validate?.(inputObject) ?? null;
      if (invalidDomain) {
        return {
          ok: false,
          error: { code: "INVALID_INPUT", message: `${id}: ${invalidDomain}` },
        };
      }
      try {
        return { ok: true, data: tool.handler(inputObject) };
      } catch (error) {
        return {
          ok: false,
          error: {
            code: "TOOL_FAILED",
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
    listIds() {
      return [...tools.keys()].sort();
    },
    listDefinitions() {
      return [...tools.entries()]
        .map(([id, tool]) => ({ id, schema: tool.schema }))
        .sort((left, right) => left.id.localeCompare(right.id));
    },
  };
}

/** Stateless dispatch for callers that already hold the dependencies. */
export function runBuiltinTool(
  id: string,
  input: unknown,
  deps: BuiltinToolDeps,
): BuiltinToolRunResult {
  return createBuiltinToolRegistry(deps).run(id, input);
}