import { useChromeStore } from '../stores/chrome';
import { Button } from './Button';
import { Icon } from './Icon';

export function FullscreenButton({ className }: { className?: string }) {
  const fullscreen = useChromeStore((state) => state.fullscreen);
  const pending = useChromeStore((state) => state.fullscreenPending);

  return (
    <Button
      data-testid="fullscreen-toggle-button"
      data-fullscreen={fullscreen ? 'true' : 'false'}
      aria-pressed={fullscreen}
      aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
      title={fullscreen ? 'Exit fullscreen (F11)' : 'Enter fullscreen (F11)'}
      disabled={pending}
      icon={fullscreen ? 'exit-fullscreen' : 'fullscreen'}
      onClick={() => {
        void useChromeStore.getState().toggleFullscreen();
      }}
      className={className}
    >
      {fullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
    </Button>
  );
}

export function HideTopBarButton({ controlsId }: { controlsId: string }) {
  return (
    <Button
      data-testid="topbar-hide-button"
      aria-label="Hide top bar"
      aria-controls={controlsId}
      title="Hide top bar"
      variant="ghost"
      size="icon"
      icon="panel-hide"
      onClick={() => useChromeStore.getState().setTopBarHidden(true)}
    />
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
      className="lume-floating-button absolute top-2 right-3 z-30"
    >
      <Icon name="panel-show" size={14} />
      <span>Show bar</span>
    </button>
  );
}
