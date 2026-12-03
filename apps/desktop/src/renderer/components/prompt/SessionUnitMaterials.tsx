import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { LoaderCircleIcon, SparklesIcon } from "lucide-react";
import {
  MAX_UNIT_DURATION_SECONDS,
  MIN_UNIT_DURATION_SECONDS,
  type PromptUnitDialogue,
  type PromptUnitMaterialKind,
  type PromptUnitMaterialMode,
  type PromptUnitMaterials,
} from "@prompthub/core/prompt-script-flow";
import { resolveLocalImageSrc } from "../../utils/media-url";

const MATERIAL_MODES: PromptUnitMaterialMode[] = [
  "text",
  "first-frame",
  "first-last",
  "references",
];

const DIALOGUE_MODES: PromptUnitDialogue[] = ["required", "optional", "none"];

type UnitModeKey = "text" | "firstFrame" | "firstLast" | "references";
type UnitKindKey = "firstFrame" | "lastFrame" | "reference";

/** i18n suffix for a material mode; the stored value uses hyphens. */
export function unitModeKey(mode: PromptUnitMaterialMode): UnitModeKey {
  if (mode === "first-frame") return "firstFrame";
  if (mode === "first-last") return "firstLast";
  if (mode === "references") return "references";
  return "text";
}

/** i18n suffix for a slot kind; the stored value uses hyphens. */
export function unitKindKey(kind: PromptUnitMaterialKind): UnitKindKey {
  if (kind === "first-frame") return "firstFrame";
  if (kind === "last-frame") return "lastFrame";
  return "reference";
}

interface SessionUnitMaterialsProps {
  durationSeconds: number;
  materials: PromptUnitMaterials;
  dialogue: PromptUnitDialogue;
  aspectRatio: string;
  resolution: string;
  disabled?: boolean;
  onDurationChange: (seconds: number) => void;
  onMaterialMode: (mode: PromptUnitMaterialMode) => void;
  onDialogueChange: (dialogue: PromptUnitDialogue) => void;
  onAspectRatioChange: (value: string) => void;
  onResolutionChange: (value: string) => void;
  onFillSlot: (kind: PromptUnitMaterialKind, index?: number) => void;
  onDescribeSlot: (kind: PromptUnitMaterialKind, index?: number) => void;
  describingSlot: string | null;
  onClearSlot: (kind: PromptUnitMaterialKind, index?: number) => void;
}

/**
 * Unit-only settings: how long the clip is and which image branch it is planned
 * for. Text materials need no slots; frame and reference modes prove each slot
 * individually so the run button can name exactly what is still missing.
 */
export function SessionUnitMaterials({
  durationSeconds,
  materials,
  dialogue,
  aspectRatio,
  resolution,
  disabled = false,
  onDurationChange,
  onMaterialMode,
  onDialogueChange,
  onAspectRatioChange,
  onResolutionChange,
  onFillSlot,
  onDescribeSlot,
  describingSlot,
  onClearSlot,
}: SessionUnitMaterialsProps): ReactElement {
  const { t } = useTranslation();
  return (
    <div
      className="mt-2 space-y-2 rounded-md border border-border/60 bg-background/40 px-2.5 py-2"
      data-testid="session-unit-materials"
    >
      <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <span>{t("session.flow.unit.duration")}</span>
        <input
          type="number"
          min={MIN_UNIT_DURATION_SECONDS}
          max={MAX_UNIT_DURATION_SECONDS}
          step={1}
          value={durationSeconds}
          disabled={disabled}
          aria-label={t("session.flow.unit.duration")}
          onChange={(event) => {
            const next = Number.parseInt(event.target.value, 10);
            if (Number.isFinite(next)) onDurationChange(next);
          }}
          data-testid="session-unit-duration"
          className="h-7 w-16 rounded-md border border-border bg-background px-2 text-xs"
        />
      </label>

      <div className="flex flex-wrap items-center gap-1">
        <span className="text-[11px] text-muted-foreground">
          {t("session.flow.unit.modeLabel")}
        </span>
        <div
          role="listbox"
          aria-label={t("session.flow.unit.modeLabel")}
          data-testid="session-unit-material-mode"
          className="flex flex-wrap gap-1"
        >
          {MATERIAL_MODES.map((mode) => {
            const active = materials.mode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="option"
                aria-selected={active}
                data-testid={`session-unit-material-mode-${mode}`}
                data-active={active}
                disabled={disabled}
                onClick={() => onMaterialMode(mode)}
                className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                  active
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border/60 bg-muted/20 text-muted-foreground hover:bg-muted"
                }`}
              >
                {t(`session.flow.unit.mode.${unitModeKey(mode)}`)}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <span className="text-[11px] text-muted-foreground">
          {t("session.flow.unit.dialogueLabel")}
        </span>
        <div
          role="listbox"
          aria-label={t("session.flow.unit.dialogueLabel")}
          data-testid="session-unit-dialogue"
          className="flex flex-wrap gap-1"
        >
          {DIALOGUE_MODES.map((mode) => {
            const active = dialogue === mode;
            return (
              <button
                key={mode}
                type="button"
                role="option"
                aria-selected={active}
                data-testid={`session-unit-dialogue-${mode}`}
                data-active={active}
                disabled={disabled}
                onClick={() => onDialogueChange(mode)}
                className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                  active
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border/60 bg-muted/20 text-muted-foreground hover:bg-muted"
                }`}
              >
                {t(`session.flow.unit.dialogue.options.${mode}`)}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <label className="flex items-center gap-1">
          <span>{t("session.flow.unit.aspectRatio")}</span>
          <select
            value={aspectRatio}
            disabled={disabled}
            onChange={(event) => onAspectRatioChange(event.target.value)}
            aria-label={t("session.flow.unit.aspectRatio")}
            data-testid="session-unit-aspect-ratio"
            className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground"
          >
            <option value="">—</option>
            {["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"].map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          <span>{t("session.flow.unit.resolution")}</span>
          <input
            value={resolution}
            disabled={disabled}
            placeholder="1920x1080"
            onChange={(event) => onResolutionChange(event.target.value)}
            aria-label={t("session.flow.unit.resolution")}
            data-testid="session-unit-resolution"
            className="h-7 w-28 rounded-md border border-border bg-background px-2 text-xs"
          />
        </label>
      </div>

      {materials.slots.length > 0 && (
        <ul className="space-y-1">
          {materials.slots.map((slot) => {
            const key = `${slot.kind}-${slot.index ?? 0}`;
            const kindKey = unitKindKey(slot.kind);
            return (
              <li
                key={key}
                className="flex items-center gap-2 text-[11px]"
                data-testid={`session-unit-slot-${key}`}
              >
                {slot.fileName ? (
                  <img
                    src={resolveLocalImageSrc(slot.fileName)}
                    alt={slot.label ?? ""}
                    className="h-8 w-8 shrink-0 rounded border border-border/60 object-cover"
                  />
                ) : (
                  <span className="h-8 w-8 shrink-0 rounded border border-dashed border-border/60" />
                )}
                <span className="min-w-0 flex-1 truncate">
                  {t(`session.flow.unit.slot.${kindKey}`, { index: slot.index ?? 1 })}
                </span>
                <span
                  className={
                    slot.fileName
                      ? "shrink-0 text-emerald-600 dark:text-emerald-400"
                      : "shrink-0 text-amber-600 dark:text-amber-400"
                  }
                  data-status={slot.fileName ? "provided" : "missing"}
                >
                  {slot.fileName
                    ? t("session.flow.unit.provided")
                    : t("session.flow.unit.missing")}
                </span>
                <button
                  type="button"
                  className="shrink-0 underline-offset-2 hover:underline disabled:opacity-50"
                  disabled={disabled}
                  onClick={() => onFillSlot(slot.kind, slot.index)}
                >
                  {t("session.flow.unit.fill")}
                </button>
                {slot.fileName && (
                  <button
                    type="button"
                    className="inline-flex shrink-0 items-center gap-1 text-primary underline-offset-2 hover:underline disabled:opacity-50"
                    disabled={disabled || describingSlot !== null}
                    onClick={() => onDescribeSlot(slot.kind, slot.index)}
                    data-testid={`session-unit-slot-describe-${key}`}
                  >
                    {describingSlot === key ? (
                      <LoaderCircleIcon className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <SparklesIcon className="h-3 w-3" aria-hidden="true" />
                    )}
                    {describingSlot === key
                      ? t("session.attachment.describing")
                      : slot.description
                        ? t("session.attachment.describeAgain")
                        : t("session.attachment.describe")}
                  </button>
                )}
                {slot.fileName && (
                  <button
                    type="button"
                    className="shrink-0 underline-offset-2 hover:underline disabled:opacity-50"
                    disabled={disabled}
                    onClick={() => onClearSlot(slot.kind, slot.index)}
                  >
                    {t("session.flow.unit.clear")}
                  </button>
                )}
                {slot.description && (
                  <p
                    className="basis-full pl-10 text-[10px] leading-snug text-muted-foreground"
                    title={slot.description}
                  >
                    {slot.description}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
