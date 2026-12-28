import { usePreferencesStore } from '../stores/preferences';
import type { ReaderPreferences } from '../types';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';

const THEME_OPTIONS: { value: ReaderPreferences['theme']; label: string; icon: IconName }[] = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'sepia', label: 'Sepia', icon: 'coffee' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'oled', label: 'OLED Black', icon: 'contrast' },
];

const FONT_OPTIONS: { value: ReaderPreferences['fontFamily']; label: string; icon: IconName }[] = [
  { value: 'serif', label: 'Serif', icon: 'type' },
  { value: 'sans', label: 'Sans', icon: 'text' },
];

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
        <span
          data-testid={`${id}-value`}
          className="rounded-md bg-[var(--app-control)] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--app-fg)]"
        >
          {display}
        </span>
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
        className="lume-range mt-1.5"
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
      className="absolute top-full right-0 z-40 mt-2 w-80 rounded-2xl border border-[color:var(--app-border)] bg-[var(--app-panel)] p-4 text-[var(--app-fg)] shadow-2xl shadow-black/25"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="lume-panel-title">
          <Icon name="settings" size={15} className="text-[var(--app-accent-text)]" />
          Reader settings
        </h2>
        <Button
          data-testid="settings-close-button"
          aria-label="Close reader settings"
          title="Close"
          variant="ghost"
          size="iconSm"
          icon="close"
          onClick={onClose}
        />
      </div>

      <fieldset className="mb-4">
        <legend className="mb-1.5 text-xs font-semibold tracking-wide text-[var(--app-muted)] uppercase">
          Theme
        </legend>
        <div className="grid grid-cols-2 gap-1.5">
          {THEME_OPTIONS.map((option) => (
            <Button
              key={option.value}
              data-testid={`theme-${option.value}`}
              aria-pressed={theme === option.value}
              active={theme === option.value}
              size="sm"
              icon={option.icon}
              className="w-full"
              onClick={() => setPreference('theme', option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      </fieldset>

      <fieldset className="mb-4">
        <legend className="mb-1.5 text-xs font-semibold tracking-wide text-[var(--app-muted)] uppercase">
          Font
        </legend>
        <div className="grid grid-cols-2 gap-1.5">
          {FONT_OPTIONS.map((option) => (
            <Button
              key={option.value}
              data-testid={`font-${option.value}`}
              aria-pressed={fontFamily === option.value}
              active={fontFamily === option.value}
              size="sm"
              icon={option.icon}
              className="w-full"
              onClick={() => setPreference('fontFamily', option.value)}
            >
              {option.label}
            </Button>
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
