import { useChromeStore } from '../stores/chrome';

const secondaryButton =
  'rounded-md border border-[color:var(--app-border)] bg-[var(--app-control)] px-3 py-1.5 text-sm text-[var(--app-fg)] transition-colors hover:bg-[var(--app-control-hover)] disabled:cursor-not-allowed disabled:opacity-40';

const iconButton =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[color:var(--app-border)] bg-[var(--app-control)] text-xs leading-none text-[var(--app-fg)] transition-colors hover:bg-[var(--app-control-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-accent)]';

export function FullscreenButton({ className = secondaryButton }: { className?: string }) {
  const fullscreen = useChromeStore((state) => state.fullscreen);
  const pending = useChromeStore((state) => state.fullscreenPending);

  return (
    <button
      type="button"
      data-testid="fullscreen-toggle-button"
      data-fullscreen={fullscreen ? 'true' : 'false'}
      aria-pressed={fullscreen}
      aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
      title={fullscreen ? 'Exit fullscreen (F11)' : 'Enter fullscreen (F11)'}
      disabled={pending}
      onClick={() => {
        void useChromeStore.getState().toggleFullscreen();
      }}
      className={className}
    >
      {fullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
    </button>
  );
}

export function HideTopBarButton({ controlsId }: { controlsId: string }) {
  return (
    <button
      type="button"
      data-testid="topbar-hide-button"
      aria-label="Hide top bar"
      aria-controls={controlsId}
      title="Hide top bar"
      onClick={() => useChromeStore.getState().setTopBarHidden(true)}
      className={iconButton}
    >
      <span aria-hidden="true">▲</span>
    </button>
  );
}

export function ShowTopBarButton({ controlsId }: { controlsId: string }) {
  return (
    <button
      type="button"
      data-testid="topbar-show-button"
      aria-label="Show top bar"
      aria-controls={controlsId}
      title="Show top bar"
      autoFocus
      onClick={() => useChromeStore.getState().setTopBarHidden(false)}
      className="absolute top-2 right-3 z-30 flex items-center gap-1 rounded-md border border-[color:var(--app-border)] bg-[var(--app-panel)] px-2 py-1 text-xs font-medium text-[var(--app-fg)] opacity-80 shadow-lg transition-opacity hover:bg-[var(--app-control)] hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-accent)]"
    >
      <span aria-hidden="true">▼</span>
      <span>Show bar</span>
    </button>
  );
}
