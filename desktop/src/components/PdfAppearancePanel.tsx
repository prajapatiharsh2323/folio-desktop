// Fixed-layout (PDF) appearance panel. Deliberately contains no reflowable
// typography controls — zoom, rotation, page arrangement and page presentation
// belong here, and none of these values live in the schema-1 ReadingPrefs.
import { FolioButton } from "./FolioButton";
import { FolioPanel } from "./FolioPanel";
import { FolioRadioGroup } from "./FolioRadioGroup";
import {
  AppearanceGroup,
  AppearanceLabeledSlider,
  AppearancePanelFooter,
  AppearanceSwitchRow,
} from "./appearancePrimitives";
import { clampBrightness, READER_THEME_COLORS } from "../model/defaults";
import type { PdfPresentation, PdfReaderPrefs, PdfRotation } from "../model/formatPrefs";
import type { ReaderPageInfo } from "../reader/ReaderEngine";
import { MAX_ZOOM, MIN_ZOOM } from "../pdf/pdfLayout";
import { READING_THEME_OPTIONS } from "./readingPrefsOptions";

interface PdfAppearancePanelProps {
  open: boolean;
  modal?: boolean;
  prefs: PdfReaderPrefs;
  zoom: "fit-width" | "fit-page" | "fit-text" | "actual" | number;
  pageInfo?: ReaderPageInfo | null;
  onClose: () => void;
  onChange: (next: PdfReaderPrefs) => void;
  onReset: () => void;
  onZoomBy: (direction: 1 | -1) => void;
  onZoomMode: (mode: "fit-width" | "fit-page" | "fit-text") => void;
  onZoomActual: () => void;
  onZoomPreset?: (scale: number) => void;
  onGoPage?: (page: number) => void;
}

const SCROLLING_OPTIONS = [
  { value: "paginated", label: "Paged" },
  { value: "scrolled", label: "Continuous" },
] as const;

const PAGES_OPTIONS = [
  { value: "none", label: "Single" },
  { value: "both", label: "Two" },
  { value: "auto", label: "Auto" },
] as const;

const DIRECTION_OPTIONS = [
  { value: "ltr", label: "Left to right" },
  { value: "rtl", label: "Right to left" },
] as const;

const PAGE_COLOR_OPTIONS: { value: PdfPresentation; label: string }[] = [
  { value: "original", label: "Original" },
  { value: "warm", label: "Warm" },
  { value: "dim", label: "Dim" },
  { value: "night", label: "Night" },
];

const PAGE_COLOR_SWATCH: Record<PdfPresentation, { bg: string; fg: string }> = {
  original: { bg: "#ffffff", fg: "#1c1b19" },
  warm: { bg: "#f4ead5", fg: "#33291e" },
  dim: { bg: "#b5b4b0", fg: "#1c1b19" },
  night: { bg: "#1a1c20", fg: "#eceff4" },
};

const SURROUND_OPTIONS = [
  { value: "theme", label: "Theme" },
  { value: "neutral", label: "Neutral" },
  { value: "black", label: "Black" },
] as const;

const ZOOM_PERCENT_PRESETS = [0.5, 0.75, 1.25, 1.5, 2] as const;

export function PdfAppearancePanel({
  open,
  modal = false,
  prefs,
  zoom,
  onClose,
  onChange,
  onReset,
  onZoomBy,
  onZoomMode,
  onZoomActual,
  onZoomPreset,
}: PdfAppearancePanelProps) {
  const patch = (part: Partial<PdfReaderPrefs>) => onChange({ ...prefs, ...part });

  const rotateBy = (delta: 90 | 270) => {
    const next = ((prefs.rotation + delta) % 360) as PdfRotation;
    patch({ rotation: next });
  };

  const selectValue = (() => {
    if (zoom === "fit-width" || zoom === "fit-page" || zoom === "fit-text" || zoom === "actual") {
      return zoom;
    }
    if (Math.abs(zoom - 1) < 0.005) return "actual";
    const rounded = Math.round(zoom * 100) / 100;
    const matched = ZOOM_PERCENT_PRESETS.find((p) => Math.abs(p - rounded) < 0.005);
    return matched !== undefined ? String(matched) : "custom";
  })();

  const customZoomLabel = typeof zoom === "number" ? `${Math.round(zoom * 100)}%` : "Custom";

  const handleZoomSelect = (value: string) => {
    if (value === "fit-width" || value === "fit-page" || value === "fit-text") {
      onZoomMode(value);
      return;
    }
    if (value === "actual") {
      onZoomActual();
      return;
    }
    const scale = Number(value);
    if (Number.isFinite(scale) && scale > 0) {
      if (onZoomPreset) onZoomPreset(scale);
      else patch({ zoom: scale });
    }
  };

  return (
    <FolioPanel open={open} onClose={onClose} title="Page appearance" width={360} modal={modal}>
      <div className="folio-appearance folio-appearance--pdf">
        <AppearanceGroup title="View" defaultOpen={true}>
          <div className="folio-appearance__control-block">
            <div className="folio-appearance__control-head">
              <label className="folio-appearance__control-label" htmlFor="folio-pdf-zoom-preset">
                Zoom
              </label>
            </div>
            <div className="folio-appearance__zoom-row">
              <div className="folio-appearance__quick-stepper" role="group" aria-label="Zoom step">
                <button
                  type="button"
                  className="folio-appearance__quick-btn"
                  aria-label="Zoom out"
                  disabled={typeof zoom === "number" && zoom <= MIN_ZOOM}
                  onClick={() => onZoomBy(-1)}
                >
                  −
                </button>
                <select
                  id="folio-pdf-zoom-preset"
                  aria-label="Zoom preset"
                  className="folio-appearance__zoom-select"
                  value={selectValue}
                  onChange={(e) => handleZoomSelect(e.currentTarget.value)}
                >
                  <option value="fit-width">Fit width</option>
                  <option value="fit-page">Fit page</option>
                  <option value="fit-text">Fit text width</option>
                  <option value="actual">Actual size (100%)</option>
                  {ZOOM_PERCENT_PRESETS.map((p) => (
                    <option key={p} value={String(p)}>
                      {Math.round(p * 100)}%
                    </option>
                  ))}
                  {selectValue === "custom" && <option value="custom">{customZoomLabel}</option>}
                </select>
                <button
                  type="button"
                  className="folio-appearance__quick-btn"
                  aria-label="Zoom in"
                  disabled={typeof zoom === "number" && zoom >= MAX_ZOOM}
                  onClick={() => onZoomBy(1)}
                >
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="folio-appearance__control-block">
            <div className="folio-appearance__control-head">
              <span className="folio-appearance__control-label">Rotation</span>
              <span className="folio-control-value">{prefs.rotation}°</span>
            </div>
            <div className="folio-appearance__rotate-row" role="group" aria-label="Page rotation">
              <FolioButton
                variant="secondary"
                aria-label="Rotate left"
                onClick={() => rotateBy(270)}
              >
                Rotate left
              </FolioButton>
              <FolioButton
                variant="secondary"
                aria-label="Rotate right"
                onClick={() => rotateBy(90)}
              >
                Rotate right
              </FolioButton>
            </div>
          </div>
        </AppearanceGroup>

        <AppearanceGroup title="Layout" defaultOpen={true}>
          <div className="folio-appearance__control-block">
            <span className="folio-appearance__control-label">Scrolling</span>
            <FolioRadioGroup
              label="Scrolling"
              className="folio-wrap-row"
              value={prefs.flow}
              options={[...SCROLLING_OPTIONS]}
              onChange={(flow) => patch({ flow })}
            />
          </div>

          <div className="folio-appearance__control-block">
            <span className="folio-appearance__control-label">Pages</span>
            <FolioRadioGroup
              label="Pages"
              className="folio-wrap-row"
              value={prefs.spread}
              options={[...PAGES_OPTIONS]}
              onChange={(spread) => patch({ spread })}
            />
          </div>

          <AppearanceSwitchRow
            label="Cover on its own"
            ariaLabel="Cover on its own"
            checked={prefs.coverFirst}
            disabled={prefs.spread === "none"}
            disabledReason={prefs.spread === "none" ? "Available in Two or Auto pages" : undefined}
            onChange={() => patch({ coverFirst: !prefs.coverFirst })}
          />

          <div className="folio-appearance__control-block">
            <span className="folio-appearance__control-label">Direction</span>
            <FolioRadioGroup
              label="Direction"
              className="folio-wrap-row"
              value={prefs.direction}
              options={[...DIRECTION_OPTIONS]}
              onChange={(direction) => patch({ direction })}
            />
          </div>
        </AppearanceGroup>

        <AppearanceGroup title="Colors" defaultOpen={true}>
          <div className="folio-appearance__control-block">
            <span className="folio-appearance__control-label">Theme</span>
            <FolioRadioGroup
              label="Theme"
              className="folio-theme-grid"
              value={prefs.theme}
              options={READING_THEME_OPTIONS}
              onChange={(theme) => patch({ theme })}
              renderOption={({ option, selected, tabIndex, select, setButton }) => {
                const colors = READER_THEME_COLORS[option.value];
                const system = option.value === "system";
                return (
                  <button
                    ref={setButton}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={tabIndex}
                    className={`folio-theme-swatch${selected ? " is-selected" : ""}`}
                    onClick={select}
                  >
                    <span
                      className={`folio-theme-swatch__page${
                        system ? " folio-theme-swatch__page--split" : ""
                      }`}
                      style={system ? undefined : { background: colors.bg, color: colors.text }}
                      aria-hidden="true"
                    >
                      Aa
                    </span>
                    <span className="folio-theme-swatch__label">{option.label}</span>
                  </button>
                );
              }}
            />
          </div>

          <div className="folio-appearance__control-block">
            <span className="folio-appearance__control-label">Page color</span>
            <FolioRadioGroup
              label="Page color"
              className="folio-wrap-row"
              value={prefs.presentation}
              options={PAGE_COLOR_OPTIONS}
              onChange={(presentation) => patch({ presentation })}
              renderOption={({ option, selected, tabIndex, select, setButton }) => {
                const swatch = PAGE_COLOR_SWATCH[option.value];
                return (
                  <button
                    ref={setButton}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={tabIndex}
                    className={`folio-chip folio-chip--swatch${selected ? " is-selected" : ""}`}
                    onClick={select}
                  >
                    <span
                      className="folio-chip__swatch-dot"
                      style={{ background: swatch.bg, color: swatch.fg }}
                      aria-hidden="true"
                    />
                    <span>{option.label}</span>
                  </button>
                );
              }}
            />
          </div>

          <AppearanceLabeledSlider
            id="folio-pdf-brightness"
            label="Brightness"
            valueText={`${prefs.brightness}%`}
            min={30}
            max={100}
            step={1}
            value={prefs.brightness}
            onChange={(value) => patch({ brightness: clampBrightness(value) })}
          />

          <details className="folio-appearance__advanced">
            <summary>Advanced</summary>
            <div className="folio-appearance__advanced-body">
              <div className="folio-appearance__control-block">
                <span className="folio-appearance__control-label">Surround</span>
                <FolioRadioGroup
                  label="Surround"
                  className="folio-wrap-row"
                  value={prefs.background}
                  options={[...SURROUND_OPTIONS]}
                  onChange={(background) => patch({ background })}
                />
              </div>
            </div>
          </details>
        </AppearanceGroup>

        <AppearanceGroup title="Tools" defaultOpen={true}>
          <AppearanceSwitchRow
            label="Thumbnails"
            ariaLabel="Thumbnails"
            checked={prefs.thumbnails}
            onChange={() => patch({ thumbnails: !prefs.thumbnails })}
          />
          <AppearanceSwitchRow
            label="Hand tool"
            ariaLabel="Hand tool"
            checked={prefs.pan}
            onChange={() => patch({ pan: !prefs.pan })}
          />
          <AppearanceSwitchRow
            label="Focus workspace"
            ariaLabel="Focus workspace"
            checked={prefs.focusWorkspace}
            onChange={() => patch({ focusWorkspace: !prefs.focusWorkspace })}
          />
          <AppearanceLabeledSlider
            id="folio-pdf-page-spacing"
            label="Page spacing"
            valueText={`${prefs.pageSpacing}px`}
            min={0}
            max={64}
            step={4}
            value={prefs.pageSpacing}
            disabled={prefs.flow !== "scrolled"}
            disabledReason={prefs.flow !== "scrolled" ? "Only in Continuous scrolling" : undefined}
            onChange={(pageSpacing) => patch({ pageSpacing })}
          />
        </AppearanceGroup>

        <AppearancePanelFooter>
          <FolioButton variant="secondary" onClick={onReset}>
            Reset PDF settings
          </FolioButton>
          <p className="folio-helper">
            Restores your global PDF defaults, including zoom. EPUB typography is not affected.
          </p>
        </AppearancePanelFooter>
      </div>
    </FolioPanel>
  );
}
