import { useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { FolderPlusIcon, LoaderCircleIcon } from "lucide-react";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { SessionKnowledgePicker } from "./SessionKnowledgePicker";
import { PromptReferencePicker } from "./PromptReferencePicker";
import { PromptTermPicker } from "./PromptTermPicker";
import type { useSessionMaterials } from "./useSessionMaterials";

type MaterialsState = ReturnType<typeof useSessionMaterials>;

export interface SessionMaterialsModalProps {
  isOpen: boolean;
  onClose: () => void;
  materials: MaterialsState;
}

/**
 * The full materials picker: terms, reference cards, and imported knowledge
 * modules. All three write the same materials state the sidebar summarizes.
 */
export function SessionMaterialsModal({
  isOpen,
  onClose,
  materials,
}: SessionMaterialsModalProps): ReactElement {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"terms" | "references" | "knowledge">("terms");

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t("session.materials.title")}
      subtitle={t("session.materials.subtitle")}
      size="fullscreen"
      contentClassName="min-h-0 overflow-hidden p-3"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className="text-[11px] text-muted-foreground"
            data-testid="session-material-token-count"
          >
            {t("session.materials.summary", {
              tokens: materials.materialTokens,
            })}
          </span>
          <Button size="sm" onClick={onClose}>
            {t("session.materials.done")}
          </Button>
        </div>
      }
    >
      <div className="flex h-full min-h-0 flex-col gap-3">
        <div
          className="flex shrink-0 items-center gap-1"
          role="tablist"
          aria-label={t("session.materials.title")}
        >
          {(
            [
              ["terms", "session.materials.termsTab"],
              ["references", "session.materials.referencesTab"],
              ["knowledge", "session.materials.knowledgeTab"],
            ] as const
          ).map(([value, labelKey]) => {
            const active = tab === value;
            return (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(value)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
                data-testid={`session-material-tab-${value}`}
              >
                {t(labelKey)}
                <span className="ml-1.5 tabular-nums opacity-70">
                  {value === "terms"
                    ? materials.usableTermCount
                    : value === "references"
                      ? materials.referenceIds.length
                      : materials.knowledgeModuleIds.length}
                </span>
              </button>
            );
          })}
        </div>
        {materials.error && (
          <p className="shrink-0 text-[11px] text-destructive">
            {materials.error}
          </p>
        )}
        <div className="min-h-0 flex-1">
          {tab === "terms" ? (
            <PromptTermPicker
              series={materials.series}
              seriesOptions={materials.seriesOptions}
              selectedTerms={materials.terms}
              onSeriesChange={materials.setSeries}
              onAdd={materials.addTerm}
              onRemove={materials.removeTerm}
              onStateChange={materials.setTermState}
              onClear={materials.clearTerms}
            />
          ) : tab === "references" ? (
            <div className="h-full space-y-2 overflow-y-auto">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void materials.importReferences()}
                  disabled={materials.importingReferences}
                  data-testid="session-import-references"
                >
                  {materials.importingReferences ? (
                    <LoaderCircleIcon
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <FolderPlusIcon
                      className="h-3.5 w-3.5"
                      aria-hidden="true"
                    />
                  )}
                  {materials.importingReferences
                    ? t("session.importingReferences")
                    : t("session.importReferences")}
                </Button>
                {materials.referenceImportNote && (
                  <span className="text-[11px] text-muted-foreground">
                    {materials.referenceImportNote}
                  </span>
                )}
              </div>
              <PromptReferencePicker
                items={materials.referenceItems}
                selectedIds={materials.referenceIds}
                referenceTokens={materials.referenceTokens}
                onToggle={materials.toggleReference}
              />
            </div>
          ) : (
            <SessionKnowledgePicker
              packs={materials.knowledgePacks}
              modules={materials.knowledgeModules}
              selectedIds={materials.knowledgeModuleIds}
              loading={materials.loadingKnowledge}
              onToggle={materials.toggleKnowledgeModule}
              onClear={materials.clearKnowledge}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
