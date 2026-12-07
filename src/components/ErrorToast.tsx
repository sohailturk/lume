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
      className="fixed right-5 bottom-5 z-50 flex max-w-md items-start gap-3 rounded-lg border border-red-500/40 bg-slate-900 p-4 text-sm text-slate-100 shadow-2xl shadow-black/50"
    >
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-red-300">{toast.title}</p>
        <p data-testid="error-toast-detail" className="mt-1 break-words text-slate-300">
          {toast.detail}
        </p>
      </div>
      <button
        type="button"
        data-testid="error-toast-dismiss"
        aria-label="Dismiss error"
        onClick={onDismiss}
        className="rounded-md px-2 py-0.5 text-lg leading-none text-slate-400 hover:bg-slate-800 hover:text-slate-100"
      >
        ×
      </button>
    </div>
  );
}
