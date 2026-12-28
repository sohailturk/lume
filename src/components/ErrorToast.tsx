import type { ErrorToast as ErrorToastData } from '../stores/reader';
import { Button } from './Button';
import { Icon } from './Icon';

interface ErrorToastProps {
  toast: ErrorToastData;
  onDismiss: () => void;
}

export function ErrorToast({ toast, onDismiss }: ErrorToastProps) {
  return (
    <div
      data-testid="error-toast"
      role="alert"
      className="fixed right-5 bottom-5 z-50 flex max-w-md items-start gap-3 rounded-xl border border-red-500/40 bg-[var(--app-panel)] p-4 text-sm text-[var(--app-fg)] shadow-2xl shadow-black/40"
    >
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-500/15 text-red-500">
        <Icon name="alert" size={17} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-red-500 dark:text-red-300">{toast.title}</p>
        <p data-testid="error-toast-detail" className="mt-1 break-words text-[var(--app-muted)]">
          {toast.detail}
        </p>
      </div>
      <Button
        data-testid="error-toast-dismiss"
        aria-label="Dismiss error"
        title="Dismiss"
        variant="ghost"
        size="iconSm"
        icon="close"
        onClick={onDismiss}
      />
    </div>
  );
}
