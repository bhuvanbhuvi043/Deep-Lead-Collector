import { Download, History, Trash2, X } from 'lucide-react';
import type { ResearchJob } from '../types/lead';

interface HistorySidebarProps {
  jobs: ResearchJob[];
  activeJobId: string | null;
  onSelectJob: (job: ResearchJob) => void;
  onDownloadJob: (job: ResearchJob) => void;
  onDeleteJob: (jobId: string) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

function formatShortDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16);
  }
}

export function HistorySidebar({
  jobs,
  activeJobId,
  onSelectJob,
  onDownloadJob,
  onDeleteJob,
  isOpenMobile,
  onCloseMobile,
}: HistorySidebarProps) {
  const sidebarBody = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      <div className="flex items-center justify-between px-4 py-4 border-b border-slate-200">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-slate-600" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900">Saved Job History</h2>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close history sidebar"
          className="lg:hidden p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {jobs.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-xs font-medium text-slate-600">No saved runs yet</p>
            <p className="mt-1 text-xs text-slate-400 leading-relaxed">
              Completed and paused research runs are saved here so you can reopen or export them anytime.
            </p>
          </div>
        ) : (
          jobs.map((job) => {
            const isSelected = job.id === activeJobId;
            return (
              <div
                key={job.id}
                className={`rounded-lg border transition-colors ${
                  isSelected
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectJob(job);
                    onCloseMobile();
                  }}
                  className="w-full text-left px-3 pt-3 pb-2 focus-visible:outline-2 focus-visible:outline-slate-900 rounded-t-lg"
                >
                  <p className="text-xs font-semibold text-slate-900 line-clamp-2 leading-snug">
                    {job.query}
                  </p>
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                    <span className="capitalize">{job.depth}</span>
                    <span aria-hidden="true">·</span>
                    <span>{job.leads.length} leads</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{job.status}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
                    {formatShortDate(job.completedAt || job.updatedAt || job.createdAt)}
                  </p>
                </button>

                <div className="flex items-center justify-between px-3 py-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => onDownloadJob(job)}
                    disabled={job.leads.length === 0}
                    aria-label={`Download Excel for ${job.query}`}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Download .xlsx</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteJob(job.id)}
                    aria-label={`Delete saved run ${job.query}`}
                    className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside id="history" className="hidden lg:block w-72 shrink-0">
        <div className="sticky top-16 h-[calc(100vh-4rem)]">{sidebarBody}</div>
      </aside>

      {/* Mobile slide-over drawer */}
      {isOpenMobile && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-80 max-w-[85vw] h-full z-10 shadow-xl">
            {sidebarBody}
          </aside>
        </div>
      )}
    </>
  );
}
