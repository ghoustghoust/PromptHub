import type {
  PromptKnowledgeModule,
  PromptReferenceItem,
} from "@prompthub/shared/types";

export const MAX_SESSION_REFERENCES = 3;
export const MAX_SESSION_KNOWLEDGE_MODULES = 8;

export type SessionTermState = "locked" | "recommended" | "reference" | "excluded";

export interface SessionTermSelection {
  id: string;
  category: string;
  en: string;
  zh?: string;
  template?: string;
  state?: SessionTermState;
}

function termText(term: SessionTermSelection): string {
  return term.template?.trim() || term.en;
}

export function buildSessionTermText(terms: SessionTermSelection[]): string {
  const usable = terms.filter((term) => term.state !== "excluded");
  if (usable.length === 0) return "";
  return [
    "User-selected vocabulary. Keep locked terms verbatim, use recommended terms with adjusted wording, and treat reference terms as optional material. Do not invent unrelated terms.",
    ...usable.map((term) => {
      const label = term.zh?.trim() ? `${termText(term)} (${term.zh.trim()})` : termText(term);
      return `- ${term.state ?? "recommended"} [${term.category}]: ${label}`;
    }),
  ].join("\n");
}

/** Session references are direction only; names stay in the human-facing card. */
export function buildSessionReferenceText(references: PromptReferenceItem[]): string {
  if (references.length === 0) return "";
  const blocks = references.map((item) => {
    const details = [
      item.summary.trim(),
      item.palette.length > 0 ? `palette ${item.palette.join(", ")}` : "",
      item.style.lighting ? `light ${item.style.lighting}` : "",
      item.style.framing ? `framing ${item.style.framing}` : "",
      item.style.grading ? `grading ${item.style.grading}` : "",
      item.style.avoid.length > 0 ? `avoid ${item.style.avoid.join(", ")}` : "",
    ].filter(Boolean).join(" · ");
    return `- ${item.category}: ${details}`;
  });
  return [
    "Visual style references: use their palette, light and composition as direction. Do not quote this block or name the references.",
    ...blocks,
  ].join("\n");
}

/** Imported methodology modules stay text; their pack/skill names are not quoted. */
export function buildSessionKnowledgeText(
  modules: PromptKnowledgeModule[],
): string {
  if (modules.length === 0) return "";
  return [
    "Selected knowledge modules. Treat them as methodology and constraints; do not quote this block or name the packs.",
    ...modules.map((module) => {
      const meta = [
        module.layer ? `layer ${module.layer}` : "",
        module.role,
        module.priority ?? "",
      ].filter(Boolean).join(" · ");
      return [
        `## ${module.title}${meta ? ` (${meta})` : ""}`,
        module.content.trim(),
      ].join("\n");
    }),
  ].join("\n\n");
}

export function buildSessionMaterialsText(
  references: PromptReferenceItem[],
  terms: SessionTermSelection[],
  knowledgeModules: PromptKnowledgeModule[] = [],
): string {
  return [
    buildSessionReferenceText(references),
    buildSessionTermText(terms),
    buildSessionKnowledgeText(knowledgeModules),
  ].filter(Boolean).join("\n\n");
}

/** Materials are a separate block after the skill, never a rewrite of it. */
export function composeSessionSystem(skill: string, materials: string): string {
  return [skill.trim(), materials.trim()].filter(Boolean).join("\n\n");
}

/** Toggles one reference card; null means the three-card cap is already full. */
export function nextReferenceIds(ids: string[], id: string): string[] | null {
  if (ids.includes(id)) return ids.filter((current) => current !== id);
  if (ids.length >= MAX_SESSION_REFERENCES) return null;
  return [...ids, id];
}