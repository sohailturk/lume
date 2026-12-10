import type { ErrorToast as ErrorToastData } from '../stores/reader';

interface ErrorToastProps {
  toast: ErrorToastData;
  onDismiss: () => void;
}

export function ErrorToast({ toast, onDismiss }: ErrorToastProps) {
  return (
    <div
      data-testid="error-toast"
      role="alert"
      className="fixed right-5 bottom-5 z-50 flex max-w-md items-start gap-3 rounded-lg border border-red-500/40 bg-[var(--app-panel)] p-4 text-sm text-[var(--app-fg)] shadow-2xl shadow-black/50"
    >
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-red-500 dark:text-red-300">{toast.title}</p>
        <p data-testid="error-toast-detail" className="mt-1 break-words text-[var(--app-muted)]">
          {toast.detail}
        </p>
      </div>
      <button
        type="button"
        data-testid="error-toast-dismiss"
        aria-label="Dismiss error"
        onClick={onDismiss}
        className="rounded-md px-2 py-0.5 text-lg leading-none text-[var(--app-muted)] hover:bg-[var(--app-control)] hover:text-[var(--app-fg)]"
      >
        ×
      </button>
    </div>
  );
}
