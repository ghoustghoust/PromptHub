import {
  LEGACY_FLOW_TEMPLATE_ID,
  type PromptFlowStep,
  type PromptFlowTemplate,
} from "@prompthub/shared/types";

/** Raised when a Skill `flow.json` template does not match the v2 contract. */
export class PromptFlowTemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromptFlowTemplateError";
  }
}

const STEP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const MAX_STEPS = 30;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readDependsOn(value: unknown, stepId: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new PromptFlowTemplateError(
      `Flow step ${stepId} dependsOn must be an array`,
    );
  }
  const dependencies: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") {
      throw new PromptFlowTemplateError(
        `Flow step ${stepId} dependsOn is invalid`,
      );
    }
    dependencies.push(entry);
  }
  return dependencies;
}

/**
 * Parses one step and enforces linearity: a dependency may only name an
 * earlier step, so the template order is the execution order.
 */
function parseStep(
  value: unknown,
  index: number,
  previous: readonly PromptFlowStep[],
): PromptFlowStep {
  if (!isRecord(value)) {
    throw new PromptFlowTemplateError(`Flow step ${index} is invalid`);
  }
  const { id, title, kind, optional, guidance } = value;
  if (typeof id !== "string" || !STEP_ID.test(id)) {
    throw new PromptFlowTemplateError(`Flow step ${index} id is invalid`);
  }
  if (previous.some((step) => step.id === id)) {
    throw new PromptFlowTemplateError(`Flow step id is duplicate: ${id}`);
  }
  if (typeof title !== "string" || !title.trim()) {
    throw new PromptFlowTemplateError(`Flow step ${id} title is required`);
  }
  if (kind !== "text" && kind !== "unit") {
    throw new PromptFlowTemplateError(`Flow step ${id} kind is invalid`);
  }
  const dependsOn = readDependsOn(value.dependsOn, id);
  for (const dependency of dependsOn) {
    if (!previous.some((step) => step.id === dependency)) {
      throw new PromptFlowTemplateError(
        `Flow step ${id} has a forward dependency: ${dependency}`,
      );
    }
  }
  return {
    id,
    title: title.trim(),
    kind,
    ...(optional === true ? { optional: true } : {}),
    dependsOn: [...new Set(dependsOn)],
    ...(typeof guidance === "string" && guidance.trim()
      ? { guidance: guidance.trim() }
      : {}),
  };
}

/**
 * Validates a Skill flow template read from `flow.json`. Steps run top to
 * bottom, so the template is linear and capped in size. The legacy four-stage
 * id is reserved: an authored template that claimed it would inherit the legacy
 * owner exemption and could run without a bound Skill.
 */
export function parsePromptFlowTemplate(value: unknown): PromptFlowTemplate {
  if (!isRecord(value)) {
    throw new PromptFlowTemplateError("Flow template must be an object");
  }
  const { id, title, version, steps } = value;
  if (typeof id !== "string" || !STEP_ID.test(id)) {
    throw new PromptFlowTemplateError("Flow template id is invalid");
  }
  if (id === LEGACY_FLOW_TEMPLATE_ID) {
    throw new PromptFlowTemplateError(
      `Flow template id is reserved: ${LEGACY_FLOW_TEMPLATE_ID}`,
    );
  }
  if (typeof title !== "string" || !title.trim()) {
    throw new PromptFlowTemplateError("Flow template title is required");
  }
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    throw new PromptFlowTemplateError(
      "Flow template version must be a positive integer",
    );
  }
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new PromptFlowTemplateError("Flow template needs at least one step");
  }
  if (steps.length > MAX_STEPS) {
    throw new PromptFlowTemplateError(
      `Flow template cannot exceed ${MAX_STEPS} steps`,
    );
  }
  const parsed: PromptFlowStep[] = [];
  steps.forEach((raw, index) => {
    parsed.push(parseStep(raw, index, parsed));
  });
  return { id, title: title.trim(), version, steps: parsed };
}
