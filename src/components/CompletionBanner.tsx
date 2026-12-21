import { CheckCircle2, Download, X } from 'lucide-react';
import type { ResearchJob } from '../types/lead';

interface CompletionBannerProps {
  job: ResearchJob | null;
  dismissed: boolean;
  onDismiss: () => void;
  onDownloadExcel: () => void;
  toastMessage: string | null;
  onDismissToast: () => void;
}

export function CompletionBanner({
  job,
  dismissed,
  onDismiss,
  onDownloadExcel,
  toastMessage,
  onDismissToast,
}: CompletionBannerProps) {
  const showBanner =
    !dismissed &&
    job &&
    (job.status === 'completed' || job.status === 'stopped') &&
    job.leads.length > 0;

  return (
    <>
      {showBanner && (
        <div
          role="status"
          data-testid="excel-ready-banner"
          className="bg-emerald-50 border border-emerald-200 rounded-xl px-5 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2
              className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Excel Sheet Ready!
              </h2>
              <p className="mt-0.5 text-xs text-slate-700 tabular-nums">
                {job.leads.length} unique records packaged · {job.stats.phonesCollected} phones ·{' '}
                {job.stats.emailsCollected} emails · {job.stats.websitesCollected} websites
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onDownloadExcel}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>Download Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss Excel ready banner"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-emerald-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-sm bg-slate-900 text-white rounded-xl shadow-lg px-4 py-3.5 flex items-start gap-3 border border-slate-800"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold">Excel Sheet Ready!</p>
            <p className="mt-0.5 text-xs text-slate-300">{toastMessage}</p>
            <button
              type="button"
              onClick={onDownloadExcel}
              className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300 hover:text-emerald-200 underline underline-offset-2 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download Excel (.xlsx)</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onDismissToast}
            aria-label="Close notification"
            className="p-1 text-slate-400 hover:text-white rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </>
  );
}
