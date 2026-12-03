import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { BookOpenIcon, CheckIcon } from "lucide-react";
import type {
  PromptKnowledgeModule,
  PromptKnowledgePack,
} from "@prompthub/shared/types";
import { Button } from "../ui/Button";
import { MAX_SESSION_KNOWLEDGE_MODULES } from "./session-materials";

interface Props {
  packs: PromptKnowledgePack[];
  modules: PromptKnowledgeModule[];
  selectedIds: string[];
  loading: boolean;
  onToggle: (id: string) => void;
  onClear: () => void;
}

/**
 * Imported knowledge modules. The Skill remains the method; selected modules
 * are optional methodology appended after it and counted in the context budget.
 */
export function SessionKnowledgePicker({
  packs,
  modules,
  selectedIds,
  loading,
  onToggle,
  onClear,
}: Props): ReactElement {
  const { t } = useTranslation();
  const selected = new Set(selectedIds);
  const usablePacks = packs.filter((pack) =>
    modules.some((module) => module.packId === pack.id),
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-2" data-testid="session-knowledge-picker">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-3xl text-[11px] text-muted-foreground">
          {t("session.materials.knowledgeHint")}
        </p>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground">
            {t("session.materials.knowledgeSelected", { count: selectedIds.length })}
          </span>
          {selectedIds.length > 0 && (
            <Button size="sm" variant="ghost" onClick={onClear}>
              {t("session.materials.knowledgeClear")}
            </Button>
          )}
        </div>
      </div>

      {usablePacks.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border/60 p-6 text-center text-xs text-muted-foreground">
          {loading
            ? t("common.loading")
            : t("session.materials.knowledgeEmpty")}
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {usablePacks.map((pack) => {
            const packModules = modules
              .filter((module) => module.packId === pack.id)
              .sort((left, right) => left.ord - right.ord);
            return (
              <section key={pack.id} className="rounded-lg border border-border/70">
                <header className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
                  <BookOpenIcon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  <h3 className="min-w-0 flex-1 truncate text-xs font-medium">
                    {pack.name}
                  </h3>
                  <span className="text-[10px] text-muted-foreground">
                    {pack.version ? `v${pack.version} · ` : ""}
                    {pack.kind}
                  </span>
                </header>
                <ul className="divide-y divide-border/40">
                  {packModules.map((module) => {
                    const active = selected.has(module.id);
                    return (
                      <li key={module.id}>
                        <button
                          type="button"
                          onClick={() => onToggle(module.id)}
                          aria-pressed={active}
                          data-testid={`session-knowledge-module-${module.id}`}
                          className={`flex w-full items-start gap-3 px-3 py-2 text-left transition-colors ${
                            active ? "bg-primary/5" : "hover:bg-muted/40"
                          }`}
                        >
                          <span
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              active
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-background"
                            }`}
                          >
                            {active && <CheckIcon className="h-3 w-3" aria-hidden="true" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-medium">{module.title}</span>
                              {module.layer && (
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                                  {module.layer}
                                </span>
                              )}
                              {module.priority && (
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                                  {module.priority}
                                </span>
                              )}
                              <span className="text-[10px] text-muted-foreground">
                                {module.role} · {module.tokens} tokens
                              </span>
                            </span>
                            {module.category && (
                              <span className="mt-0.5 block text-[10px] text-muted-foreground">
                                {module.category}
                                {module.scope ? ` · ${module.scope}` : ""}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          <p className="text-[10px] text-muted-foreground">
            {t("session.materials.knowledgeLimit", {
              max: MAX_SESSION_KNOWLEDGE_MODULES,
            })}
          </p>
        </div>
      )}
    </div>
  );
}