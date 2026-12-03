import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { BookOpenIcon, FileTextIcon, LayersIcon, LibraryIcon, XIcon } from "lucide-react";
import type { PromptSessionSkillCard } from "@prompthub/shared/types";
import { Button } from "../ui/Button";
import { MAX_SESSION_REFERENCES, type SessionTermState } from "./session-materials";
import type { useSessionMaterials } from "./useSessionMaterials";

type MaterialsState = ReturnType<typeof useSessionMaterials>;

const TERM_STATE_CLASS: Record<SessionTermState, string> = {
  locked: "border-primary/40 bg-primary/10 text-primary",
  recommended:
    "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  reference: "border-border bg-muted text-muted-foreground",
  excluded: "border-border bg-transparent text-muted-foreground line-through",
};

export interface SessionSidebarProps {
  card: PromptSessionSkillCard | null;
  materials: MaterialsState;
  onViewOriginal: () => void;
  onOpenMaterials: () => void;
}

/**
 * The Skill card and the selected terms/references of the session. Both modes
 * read the same materials state, so the picker and the summary cannot drift.
 */
export function SessionSidebar({
  card,
  materials,
  onViewOriginal,
  onOpenMaterials,
}: SessionSidebarProps): ReactElement {
  const { t } = useTranslation();
  const activeTerms = materials.terms.filter(
    (term) => term.state !== "excluded",
  );

  return (
    <aside className="shrink-0 space-y-3 overflow-y-auto border-b border-border bg-muted/5 p-3 lg:w-[280px] lg:border-b-0 lg:border-r">
      <section className="rounded-xl border border-border/70 bg-card p-3 shadow-sm">
        <div className="flex items-start gap-2.5">
          <span className="rounded-lg bg-primary/10 p-2 text-primary">
            <LibraryIcon className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              {t("session.skillCard")}
            </p>
            <p className="truncate text-sm font-semibold">
              {card?.name ?? t("session.noSkill")}
            </p>
          </div>
        </div>
        {card ? (
          <>
            <p className="mt-2.5 max-h-24 overflow-y-auto pr-1 text-[11px] leading-relaxed text-muted-foreground">
              {card.description}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                {t("session.skillFiles", {
                  count: card.files.length,
                  tokens: card.totalTokens,
                })}
              </span>
            </div>
            <Button
              className="mt-3 w-full"
              size="sm"
              variant="secondary"
              onClick={onViewOriginal}
              data-testid="session-view-original"
            >
              <FileTextIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t("session.viewOriginal")}
            </Button>
          </>
        ) : (
          <p className="mt-2 text-[11px] text-muted-foreground">
            {t("session.noSkill")}
          </p>
        )}
      </section>

      <section
        className="rounded-xl border border-border/70 bg-card p-3 shadow-sm"
        data-testid="session-materials"
      >
        <div className="flex items-start gap-2.5">
          <span className="rounded-lg bg-primary/10 p-2 text-primary">
            <LayersIcon className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              {t("session.materials.title")}
            </p>
            <p className="truncate text-sm font-semibold">
              {t("session.materials.summaryCount", {
                terms: materials.usableTermCount,
                cards: materials.referenceIds.length,
                max: MAX_SESSION_REFERENCES,
              })}
            </p>
          </div>
        </div>
        {activeTerms.length === 0 &&
        materials.referenceIds.length === 0 &&
        materials.knowledgeModuleIds.length === 0 ? (
          <p className="mt-2.5 text-[11px] leading-relaxed text-muted-foreground">
            {t("session.materials.empty")}
          </p>
        ) : (
          <div className="mt-2.5 max-h-28 space-y-1 overflow-y-auto pr-1">
            {activeTerms.map((term) => {
              const state = term.state ?? "recommended";
              return (
                <span
                  key={term.id}
                  className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] ${TERM_STATE_CLASS[state]}`}
                  data-testid={`session-material-term-${term.id}`}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {term.template?.trim() || term.en}
                  </span>
                  <button
                    type="button"
                    aria-label={`${t("session.materials.removeTerm")} ${term.en}`}
                    onClick={() => materials.removeTerm(term.id)}
                    className="shrink-0 opacity-70 hover:opacity-100"
                  >
                    <XIcon className="h-3 w-3" aria-hidden="true" />
                  </button>
                </span>
              );
            })}
            {materials.selectedReferences.map((item) => (
              <span
                key={item.id}
                className="flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-1 text-[11px] text-primary"
                data-testid={`session-material-reference-${item.id}`}
              >
                <span className="min-w-0 flex-1 truncate">{item.nameZh}</span>
                <button
                  type="button"
                  aria-label={`${t("session.materials.removeReference")} ${item.nameZh}`}
                  onClick={() => materials.toggleReference(item.id)}
                  className="shrink-0 opacity-70 hover:opacity-100"
                >
                  <XIcon className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}
            {materials.selectedKnowledgeModules.map((module) => (
              <span
                key={module.id}
                className="flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/10 px-2 py-1 text-[11px] text-sky-700 dark:text-sky-300"
                data-testid={`session-material-knowledge-${module.id}`}
              >
                <BookOpenIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{module.title}</span>
                <button
                  type="button"
                  aria-label={`${t("session.materials.knowledgeClear")} ${module.title}`}
                  onClick={() => materials.toggleKnowledgeModule(module.id)}
                  className="shrink-0 opacity-70 hover:opacity-100"
                >
                  <XIcon className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
        <Button
          className="mt-3 w-full"
          size="sm"
          variant="secondary"
          onClick={onOpenMaterials}
          data-testid="session-open-materials"
        >
          <LayersIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {t("session.materials.open")}
        </Button>
        {materials.error && (
          <p
            className="mt-2 text-[11px] text-destructive"
            data-testid="session-materials-error"
          >
            {materials.error}
          </p>
        )}
      </section>
    </aside>
  );
}
