import { usePreferencesStore } from '../stores/preferences';
import type { ReaderPreferences } from '../types';

const THEME_OPTIONS: { value: ReaderPreferences['theme']; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'sepia', label: 'Sepia' },
  { value: 'dark', label: 'Dark' },
  { value: 'oled', label: 'OLED Black' },
];

const FONT_OPTIONS: { value: ReaderPreferences['fontFamily']; label: string }[] = [
  { value: 'serif', label: 'Serif' },
  { value: 'sans', label: 'Sans' },
];

const optionBase =
  'rounded-md border px-2.5 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-accent)]';
const optionSelected =
  'border-[color:var(--app-accent)] bg-[var(--app-accent)] text-[var(--app-accent-fg)]';
const optionIdle =
  'border-[color:var(--app-border)] bg-[var(--app-control)] text-[var(--app-fg)] hover:bg-[var(--app-control-hover)]';

interface RangeControlProps {
  id: string;
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}

function RangeControl({ id, label, value, display, min, max, step, onChange }: RangeControlProps) {
  return (
    <label className="block" htmlFor={id}>
      <span className="flex items-center justify-between text-xs text-[var(--app-muted)]">
        <span className="font-medium text-[var(--app-fg)]">{label}</span>
        <span data-testid={`${id}-value`}>{display}</span>
      </span>
      <input
        id={id}
        data-testid={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-1.5 w-full accent-[var(--app-accent)]"
      />
    </label>
  );
}

interface ReaderSettingsProps {
  onClose: () => void;
}

export function ReaderSettings({ onClose }: ReaderSettingsProps) {
  const theme = usePreferencesStore((state) => state.theme);
  const fontFamily = usePreferencesStore((state) => state.fontFamily);
  const fontSize = usePreferencesStore((state) => state.fontSize);
  const lineHeight = usePreferencesStore((state) => state.lineHeight);
  const maxWidth = usePreferencesStore((state) => state.maxWidth);
  const setPreference = usePreferencesStore((state) => state.setPreference);

  return (
    <div
      data-testid="reader-settings"
      role="dialog"
      aria-label="Reader settings"
      className="absolute top-full right-0 z-30 mt-2 w-80 rounded-xl border border-[color:var(--app-border)] bg-[var(--app-panel)] p-4 text-[var(--app-fg)] shadow-2xl shadow-black/25"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Reader settings</h2>
        <button
          type="button"
          data-testid="settings-close-button"
          aria-label="Close reader settings"
          onClick={onClose}
          className="rounded-md px-2 py-0.5 text-lg leading-none text-[var(--app-muted)] hover:bg-[var(--app-control)] hover:text-[var(--app-fg)]"
        >
          ×
        </button>
      </div>

      <fieldset className="mb-4">
        <legend className="mb-1.5 text-xs font-semibold tracking-wide text-[var(--app-muted)] uppercase">
          Theme
        </legend>
        <div className="grid grid-cols-2 gap-1.5">
          {THEME_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              data-testid={`theme-${option.value}`}
              aria-pressed={theme === option.value}
              onClick={() => setPreference('theme', option.value)}
              className={`${optionBase} ${theme === option.value ? optionSelected : optionIdle}`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="mb-4">
        <legend className="mb-1.5 text-xs font-semibold tracking-wide text-[var(--app-muted)] uppercase">
          Font
        </legend>
        <div className="grid grid-cols-2 gap-1.5">
          {FONT_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              data-testid={`font-${option.value}`}
              aria-pressed={fontFamily === option.value}
              onClick={() => setPreference('fontFamily', option.value)}
              className={`${optionBase} ${fontFamily === option.value ? optionSelected : optionIdle}`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="space-y-3">
        <RangeControl
          id="font-size-slider"
          label="Font size"
          value={fontSize}
          display={`${fontSize}px`}
          min={12}
          max={32}
          step={1}
          onChange={(value) => setPreference('fontSize', value)}
        />
        <RangeControl
          id="line-height-slider"
          label="Line height"
          value={lineHeight}
          display={lineHeight.toFixed(2)}
          min={1.2}
          max={2.2}
          step={0.05}
          onChange={(value) => setPreference('lineHeight', value)}
        />
        <RangeControl
          id="max-width-slider"
          label="Max reading width"
          value={maxWidth}
          display={`${maxWidth}px`}
          min={480}
          max={1200}
          step={20}
          onChange={(value) => setPreference('maxWidth', value)}
        />
      </div>
    </div>
  );
}
