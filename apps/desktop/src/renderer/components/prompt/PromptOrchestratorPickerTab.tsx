import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { PromptVocabularySearchItem } from "@prompthub/shared/types";
import { LibraryIcon } from "lucide-react";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { PromptOrchestratorPickerWorkspace } from "./PromptOrchestratorPickerWorkspace";
import { PromptTermPicker } from "./PromptTermPicker";
import type {
  PrefabTerm,
  PrefabTermState,
} from "./usePromptOrchestratorWorkbench";

interface Props {
  prompt: string;
  onPromptChange: (value: string) => void;
  prefabTerms: PrefabTerm[];
  series: string;
  seriesOptions: string[];
  disabled: boolean;
  pickerExpanded: boolean;
  onToggleExpanded: () => void;
  onSeriesChange: (value: string) => void;
  onAdd: (term: PromptVocabularySearchItem) => void;
  onRemove: (id: string) => void;
  onStateChange: (id: string, state: PrefabTermState) => void;
  onClear: () => void;
}

/**
 * The picker tab keeps the term list visible. Corpus browsing opens in a
 * fullscreen assembly so the draft, terms and merged preview share one screen
 * without squeezing the narrow orchestrator column.
 */
export function PromptOrchestratorPickerTab(props: Props) {
  const { t } = useTranslation();
  const [assemblyOpen, setAssemblyOpen] = useState(false);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[11px] text-muted-foreground">
          {props.prompt.trim()
            ? t("session.corpus.draftActive")
            : t("session.corpus.assemblyHint")}
        </span>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => setAssemblyOpen(true)}
          data-testid="orchestrator-open-corpus"
        >
          <LibraryIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {t("session.corpus.openAssembly")}
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <PromptTermPicker
          series={props.series}
          seriesOptions={props.seriesOptions}
          selectedTerms={props.prefabTerms}
          onSeriesChange={props.onSeriesChange}
          onAdd={props.onAdd}
          onRemove={props.onRemove}
          onStateChange={props.onStateChange}
          onClear={props.onClear}
          expanded={props.pickerExpanded}
          onToggleExpanded={props.onToggleExpanded}
        />
      </div>
      <Modal
        isOpen={assemblyOpen}
        onClose={() => setAssemblyOpen(false)}
        title={t("session.corpus.assemblyTitle")}
        subtitle={t("session.corpus.assemblySubtitle")}
        size="fullscreen"
        contentClassName="min-h-0 overflow-hidden p-3"
        footer={
          <div className="flex justify-end">
            <Button size="sm" onClick={() => setAssemblyOpen(false)}>
              {t("session.materials.done")}
            </Button>
          </div>
        }
      >
        <div className="h-full min-h-0" data-testid="orchestrator-corpus-assembly">
          <PromptOrchestratorPickerWorkspace {...props} />
        </div>
      </Modal>
    </div>
  );
}