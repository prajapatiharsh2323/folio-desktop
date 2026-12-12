// Shared presentation primitives for the EPUB and PDF appearance panels.
// Small and deliberately dumb: both panels keep their own preference models,
// these only give their sections/rows/footer a consistent rhythm.
import type { ReactNode } from "react";
import { FolioSectionHeader } from "./FolioSectionHeader";

interface AppearanceSectionProps {
  title: string;
  children: ReactNode;
  /** Optional caption under the section body. */
  description?: ReactNode;
  className?: string;
}

export function AppearanceSection({
  title,
  children,
  description,
  className = "",
}: AppearanceSectionProps) {
  return (
    <section className={`folio-appearance__section ${className}`.trim()}>
      <FolioSectionHeader>{title}</FolioSectionHeader>
      {children}
      {description ? <p className="folio-helper folio-helper--muted">{description}</p> : null}
    </section>
  );
}

interface AppearanceGroupProps {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

/** Collapsible group for compact appearance panels. */
export function AppearanceGroup({ title, defaultOpen = true, children }: AppearanceGroupProps) {
  return (
    <details className="folio-appearance__group" open={defaultOpen}>
      <summary className="folio-appearance__group-summary">{title}</summary>
      <div className="folio-appearance__group-body">{children}</div>
    </details>
  );
}

interface AppearanceLabeledSliderProps {
  id: string;
  label: string;
  valueText: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  disabled?: boolean;
  disabledReason?: string;
  onChange: (value: number) => void;
}

/** Visible label + numeric readout + range slider, with optional disabled reason. */
export function AppearanceLabeledSlider({
  id,
  label,
  valueText,
  min,
  max,
  step = 1,
  value,
  disabled = false,
  disabledReason,
  onChange,
}: AppearanceLabeledSliderProps) {
  return (
    <div className={`folio-appearance__slider-block${disabled ? " is-disabled" : ""}`}>
      <div className="folio-appearance__control-head">
        <label className="folio-appearance__control-label" htmlFor={id}>
          {label}
        </label>
        <span className="folio-control-value">{valueText}</span>
      </div>
      <input
        id={id}
        type="range"
        className="folio-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={valueText}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
      />
      {disabled && disabledReason ? (
        <span className="folio-helper folio-helper--muted">{disabledReason}</span>
      ) : null}
    </div>
  );
}

interface AppearanceSwitchRowProps {
  label: string;
  checked: boolean;
  onChange: () => void;
  /** Accessible name; defaults to the visible label. */
  ariaLabel?: string;
  description?: string;
  disabled?: boolean;
  disabledReason?: string;
}

/** Label + helper on the left, switch on the right (switch is never orphaned). */
export function AppearanceSwitchRow({
  label,
  checked,
  onChange,
  ariaLabel,
  description,
  disabled = false,
  disabledReason,
}: AppearanceSwitchRowProps) {
  const helper = disabled && disabledReason ? disabledReason : description;
  return (
    <div className={`folio-appearance__switch-row${disabled ? " is-disabled" : ""}`}>
      <span className="folio-appearance__switch-copy">
        <span className="folio-appearance__switch-label">{label}</span>
        {helper ? <span className="folio-helper folio-helper--muted">{helper}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel ?? label}
        disabled={disabled}
        title={disabled && disabledReason ? disabledReason : undefined}
        className={`folio-switch${checked ? " is-on" : ""}`}
        onClick={onChange}
      >
        <span className="folio-switch__thumb" />
      </button>
    </div>
  );
}

/** Sticky reset area; lives inside FolioPanel's scrollable content region. */
export function AppearancePanelFooter({ children }: { children: ReactNode }) {
  return <div className="folio-appearance__footer">{children}</div>;
}
