import { useEffect, useState } from 'react';
import {
  ANNOTATION_COLORS,
  ANNOTATION_COLOR_HEX,
  annotationColorHex,
  formatAnnotationTimestamp,
  type AnnotationColor,
} from '../lib/annotations';
import type { Annotation } from '../types';
import { Button } from './Button';
import { Icon } from './Icon';

interface AnnotationsDrawerProps {
  annotations: Annotation[];
  isUnavailable: (annotation: Annotation) => boolean;
  onUpdate: (id: string, changes: { note?: string; color?: string }) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onJump: (annotation: Annotation) => void;
  onClose: () => void;
}

interface AnnotationItemProps {
  annotation: Annotation;
  unavailable: boolean;
  onUpdate: (id: string, changes: { note?: string; color?: string }) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onJump: (annotation: Annotation) => void;
}

function AnnotationItem({
  annotation,
  unavailable,
  onUpdate,
  onDelete,
  onJump,
}: AnnotationItemProps) {
  const [noteDraft, setNoteDraft] = useState(annotation.note);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setNoteDraft(annotation.note);
  }, [annotation.id, annotation.note]);

  const run = async (action: () => Promise<boolean>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const dirty = noteDraft !== annotation.note;
  const selectedColor = ANNOTATION_COLORS.includes(annotation.color as AnnotationColor)
    ? (annotation.color as AnnotationColor)
    : 'yellow';

  return (
    <li
      data-testid="annotation-item"
      data-annotation-id={annotation.id}
      data-annotation-color={annotation.color}
      className="rounded-xl border border-[color:var(--app-border)] bg-[var(--app-bg)] p-2.5 shadow-sm"
    >
      <div className="flex items-start gap-2">
        <span
          aria-hidden="true"
          data-testid="annotation-color-indicator"
          className="mt-1 h-3 w-3 shrink-0 rounded-full border border-black/10 shadow-sm"
          style={{ backgroundColor: annotationColorHex(annotation.color) }}
        />
        <blockquote
          data-testid="annotation-selected-text"
          className="min-w-0 flex-1 border-l-2 pl-2 text-sm leading-snug text-[var(--app-fg)]"
          style={{ borderColor: annotationColorHex(annotation.color) }}
        >
          {annotation.selectedText}
        </blockquote>
      </div>

      {unavailable && (
        <p
          data-testid="annotation-unavailable"
          role="status"
          className="mt-2 flex items-start gap-1.5 rounded-lg border border-[color:var(--app-border)] bg-[var(--app-control)] px-2 py-1.5 text-xs text-[var(--app-muted)]"
        >
          <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
          <span>Location unavailable — the highlighted text could not be found in this document.</span>
        </p>
      )}

      <label className="mt-2 block">
        <span className="sr-only">Note for highlight</span>
        <textarea
          data-testid="annotation-note-input"
          aria-label="Note for highlight"
          rows={2}
          value={noteDraft}
          disabled={busy}
          onChange={(event) => setNoteDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void run(() => onUpdate(annotation.id, { note: noteDraft }));
            }
          }}
          placeholder="Add a note…"
          className="lume-input w-full resize-y"
        />
      </label>
      <div className="mt-1.5 flex items-center gap-2">
        <Button
          data-testid="annotation-save-note"
          variant="primary"
          size="sm"
          icon="check"
          disabled={busy || !dirty}
          onClick={() => void run(() => onUpdate(annotation.id, { note: noteDraft }))}
        >
          Save note
        </Button>
        <div className="ml-auto flex items-center gap-1.5" role="group" aria-label="Highlight color">
          {ANNOTATION_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              data-testid={`annotation-color-${color}`}
              aria-label={`Set highlight color to ${color}`}
              aria-pressed={selectedColor === color}
              title={`Set color ${color}`}
              disabled={busy}
              onClick={() => void run(() => onUpdate(annotation.id, { color }))}
              className="h-5 w-5 rounded-full border-2 shadow-sm transition-transform hover:scale-110 disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: ANNOTATION_COLOR_HEX[color],
                borderColor: selectedColor === color ? 'var(--app-fg)' : 'transparent',
              }}
            />
          ))}
        </div>
      </div>

      <div className="mt-2 flex items-center gap-2 border-t border-[color:var(--app-border)] pt-2">
        <time
          data-testid="annotation-timestamp"
          dateTime={annotation.createdAt}
          title={annotation.createdAt}
          className="text-[11px] text-[var(--app-muted)]"
        >
          {formatAnnotationTimestamp(annotation.createdAt)}
        </time>
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            data-testid="annotation-jump-button"
            size="sm"
            icon="jump"
            disabled={busy || unavailable}
            title={unavailable ? 'Location unavailable' : 'Jump to highlight'}
            onClick={() => onJump(annotation)}
          >
            Jump
          </Button>
          <Button
            data-testid="annotation-delete-button"
            variant="danger"
            size="sm"
            icon="trash"
            disabled={busy}
            onClick={() => void run(() => onDelete(annotation.id))}
          >
            Delete
          </Button>
        </div>
      </div>
    </li>
  );
}

export function AnnotationsDrawer({
  annotations,
  isUnavailable,
  onUpdate,
  onDelete,
  onJump,
  onClose,
}: AnnotationsDrawerProps) {
  return (
    <aside
      id="annotations-drawer"
      data-testid="annotations-drawer"
      aria-label="Annotations"
      className="absolute inset-y-0 right-0 z-20 flex w-80 flex-col border-l border-[color:var(--app-border)] bg-[var(--app-panel)] shadow-2xl shadow-black/20"
    >
      <div className="flex items-center justify-between border-b border-[color:var(--app-border)] px-3 py-2.5">
        <h2 className="lume-panel-title">
          <Icon name="annotations" size={15} className="text-[var(--app-accent-text)]" />
          Annotations
          <span className="lume-badge">{annotations.length}</span>
        </h2>
        <Button
          data-testid="annotations-close-button"
          aria-label="Close annotations"
          title="Close"
          variant="ghost"
          size="iconSm"
          icon="close"
          onClick={onClose}
        />
      </div>
      {annotations.length === 0 ? (
        <div
          data-testid="annotations-empty"
          className="flex flex-col items-center gap-2 p-6 text-center text-sm text-[var(--app-muted)]"
        >
          <Icon name="annotations" size={24} className="text-[var(--app-border)]" />
          <p>No highlights yet. Select text in the book to add a highlight or note.</p>
        </div>
      ) : (
        <ul className="lume-scroll min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
          {annotations.map((annotation) => (
            <AnnotationItem
              key={annotation.id}
              annotation={annotation}
              unavailable={isUnavailable(annotation)}
              onUpdate={onUpdate}
              onDelete={onDelete}
              onJump={onJump}
            />
          ))}
        </ul>
      )}
    </aside>
  );
}
