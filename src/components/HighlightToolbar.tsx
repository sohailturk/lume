import { useEffect, useState } from 'react';
import {
  ANNOTATION_COLORS,
  ANNOTATION_COLOR_HEX,
  DEFAULT_ANNOTATION_COLOR,
  type AnnotationColor,
  type SelectionDraft,
} from '../lib/annotations';
import { Button } from './Button';
import { Icon } from './Icon';

interface HighlightToolbarProps {
  draft: SelectionDraft;
  onCreate: (color: AnnotationColor, note: string) => Promise<void> | void;
  onDismiss: () => void;
}

const TOOLBAR_WIDTH = 340;

export function HighlightToolbar({ draft, onCreate, onDismiss }: HighlightToolbarProps) {
  const [note, setNote] = useState('');
  const [selectedColor, setSelectedColor] = useState<AnnotationColor>(DEFAULT_ANNOTATION_COLOR);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setNote('');
    setSelectedColor(DEFAULT_ANNOTATION_COLOR);
    setBusy(false);
  }, [draft]);

  const viewportWidth = typeof window === 'undefined' ? 1200 : window.innerWidth;
  const viewportHeight = typeof window === 'undefined' ? 800 : window.innerHeight;
  const width = Math.min(TOOLBAR_WIDTH, Math.max(220, viewportWidth - 16));
  const centerX = (draft.rect.left + draft.rect.right) / 2;
  const left = Math.min(Math.max(8, centerX - width / 2), Math.max(8, viewportWidth - width - 8));
  const belowTop = draft.rect.bottom + 10;
  const top =
    belowTop + 110 <= viewportHeight
      ? belowTop
      : Math.max(8, draft.rect.top - 118);

  const submit = async (color: AnnotationColor, noteText: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await onCreate(color, noteText);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="highlight-toolbar"
      role="toolbar"
      aria-label="Create highlight"
      onMouseDown={(event) => {
        event.stopPropagation();
        const tag = (event.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT') event.preventDefault();
      }}
      style={{ position: 'fixed', left, top, width, zIndex: 60 }}
      className="rounded-2xl border border-[color:var(--app-border)] bg-[var(--app-panel)] p-2.5 text-sm text-[var(--app-fg)] shadow-2xl shadow-black/30"
    >
      <div className="flex items-center gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--app-muted)]">
          <Icon name="annotations" size={14} className="text-[var(--app-accent-text)]" />
          Highlight
        </span>
        <div className="flex items-center gap-1.5" role="group" aria-label="Highlight color">
          {ANNOTATION_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              data-testid={`highlight-color-${color}`}
              aria-label={`Highlight ${color}`}
              title={`Highlight ${color}`}
              disabled={busy}
              onClick={() => {
                setSelectedColor(color);
                void submit(color, note);
              }}
              className="h-6 w-6 rounded-full border-2 shadow-sm transition-transform hover:scale-110 disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: ANNOTATION_COLOR_HEX[color],
                borderColor: selectedColor === color ? 'var(--app-fg)' : 'transparent',
              }}
            />
          ))}
        </div>
        <Button
          data-testid="highlight-toolbar-close"
          aria-label="Dismiss highlight toolbar"
          title="Dismiss"
          variant="ghost"
          size="iconSm"
          icon="close"
          className="ml-auto"
          onClick={onDismiss}
        />
      </div>
      <div className="mt-2 flex items-center gap-2">
        <input
          type="text"
          data-testid="highlight-note-input"
          aria-label="Highlight note"
          placeholder="Add a note…"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void submit(selectedColor, note);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              onDismiss();
            }
          }}
          className="lume-input min-w-0 flex-1"
        />
        <Button
          data-testid="highlight-save-button"
          variant="primary"
          size="sm"
          icon="check"
          disabled={busy}
          onClick={() => void submit(selectedColor, note)}
        >
          {note.trim() ? 'Save' : 'Highlight'}
        </Button>
      </div>
    </div>
  );
}
