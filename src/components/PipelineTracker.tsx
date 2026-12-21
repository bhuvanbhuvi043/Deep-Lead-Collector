import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { useState } from 'react';
import type { ResearchJob } from '../types/lead';

interface PipelineTrackerProps {
  job: ResearchJob | null;
}

const STAGES = [
  { stage: 1, title: import.meta.env.MODE === 'pages' ? 'Locate Area' : 'Deep Query Planning' },
  { stage: 2, title: import.meta.env.MODE === 'pages' ? 'Find Map Listings' : 'Grounded Discovery' },
  { stage: 3, title: 'Contact Enrichment' },
  { stage: 4, title: 'Excel Packaging' },
] as const;

export function PipelineTracker({ job }: PipelineTrackerProps) {
  const [showSubQueries, setShowSubQueries] = useState(true);

  const stats = job?.stats ?? {
    totalUnique: 0,
    phonesCollected: 0,
    emailsCollected: 0,
    websitesCollected: 0,
    subQueriesCompleted: 0,
    subQueriesTotal: 0,
    duplicatesSkipped: 0,
  };

  const kpis = [
    { label: 'Total Unique Found', value: stats.totalUnique },
    { label: 'Phones Collected', value: stats.phonesCollected },
    { label: 'Emails Collected', value: stats.emailsCollected },
    { label: 'Websites Collected', value: stats.websitesCollected },
    {
      label: 'Sub-Queries Completed',
      value: `${stats.subQueriesCompleted} / ${stats.subQueriesTotal}`,
    },
  ];

  const isRunning =
    job &&
    (job.status === 'planning' ||
      job.status === 'discovering' ||
      job.status === 'enriching' ||
      job.status === 'packaging');

  return (
    <section id="pipeline" aria-labelledby="pipeline-heading" className="space-y-4">
      {/* Real-time KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="bg-white border border-slate-200 rounded-xl px-4 py-3.5"
          >
            <div className="text-xs font-medium text-slate-500 truncate">{kpi.label}</div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
              {kpi.value}
            </div>
          </div>
        ))}
      </div>

      {/* Pipeline Stepper + Live Console */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <h2 id="pipeline-heading" className="text-base font-semibold text-slate-900">
              Live Research Pipeline &amp; Activity Log
            </h2>
            {isRunning && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
                <span>Running</span>
              </span>
            )}
            {job?.status === 'paused' && (
              <span className="text-xs font-medium text-amber-700">Paused</span>
            )}
          </div>

          {job && (
            <div className="text-xs text-slate-500 tabular-nums">
              <span>{job.entityType || 'Research Job'}</span>
              {job.targetGeography ? (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>{job.targetGeography}</span>
                </>
              ) : null}
              <span aria-hidden="true"> · </span>
              <span>{stats.duplicatesSkipped} duplicates skipped</span>
            </div>
          )}
        </div>

        {/* 4-Stage Stepper */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 my-4">
          {STAGES.map((item) => {
            const currentStage = job?.currentStage ?? 0;
            const isDone =
              job?.status === 'completed' ||
              job?.status === 'stopped' ||
              currentStage > item.stage;
            const isCurrent = isRunning && currentStage === item.stage;

            return (
              <div
                key={item.stage}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-xs font-medium ${
                  isCurrent
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : isDone
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                      : 'border-slate-200 bg-slate-50 text-slate-500'
                }`}
              >
                {isCurrent ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                ) : isDone ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                ) : (
                  <span className="w-4 h-4 rounded-full border border-current inline-flex items-center justify-center text-[10px] font-mono shrink-0">
                    {item.stage}
                  </span>
                )}
                <span className="truncate">
                  {item.stage}. {item.title}
                </span>
              </div>
            );
          })}
        </div>

        {job?.errorMessage && (
          <div className="mb-4 flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">Pipeline Error</p>
              <p className="mt-0.5">{job.errorMessage}</p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Sub-query expansion plan */}
          <div className="lg:col-span-5">
            <button
              type="button"
              onClick={() => setShowSubQueries((v) => !v)}
              aria-expanded={showSubQueries}
              className="flex items-center justify-between w-full text-left text-xs font-semibold text-slate-700 mb-2 cursor-pointer"
            >
              <span>Sub-Query Expansion Plan ({job?.subQueries.length ?? 0})</span>
              {showSubQueries ? (
                <ChevronDown className="w-4 h-4 text-slate-400" aria-hidden="true" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-400" aria-hidden="true" />
              )}
            </button>

            {showSubQueries && (
              <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 divide-y divide-slate-200/80">
                {!job || job.subQueries.length === 0 ? (
                  <p className="p-3 text-xs text-slate-500">
                    Sub-queries planned in Stage 1 will appear here with locality/specialty coverage.
                  </p>
                ) : (
                  job.subQueries.map((sq, idx) => (
                    <div
                      key={sq.id}
                      className="px-3 py-2 flex items-start justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800 truncate">
                          {idx + 1}. {sq.focusLabel}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">{sq.query}</div>
                      </div>
                      <span
                        className={`text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 ${
                          sq.status === 'completed'
                            ? 'text-emerald-700'
                            : sq.status === 'running'
                              ? 'text-slate-900 font-semibold'
                              : sq.status === 'failed'
                                ? 'text-red-600'
                                : 'text-slate-400'
                        }`}
                      >
                        {sq.status === 'completed'
                          ? `${sq.resultsCount} hits`
                          : sq.status === 'running'
                            ? 'Active'
                            : sq.status}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Live Thinking & Execution Log */}
          <div className="lg:col-span-7">
            <div className="text-xs font-semibold text-slate-700 mb-2">
              Live Research Console
            </div>
            <div
              data-testid="live-console"
              className="max-h-56 overflow-y-auto rounded-lg bg-slate-900 text-slate-100 p-3 font-mono text-xs space-y-1.5"
            >
              {!job || job.logs.length === 0 ? (
                <p className="text-slate-400">
                  Ready. Submit a query above to start multi-stage grounded discovery.
                </p>
              ) : (
                job.logs.map((entry) => (
                  <div key={entry.id} className="leading-relaxed">
                    <span className="text-slate-500 tabular-nums mr-2">
                      {entry.timestamp.slice(11, 19)}
                    </span>
                    <span
                      className={
                        entry.level === 'success'
                          ? 'text-emerald-400'
                          : entry.level === 'warning'
                            ? 'text-amber-300'
                            : entry.level === 'error'
                              ? 'text-red-400'
                              : 'text-slate-200'
                      }
                    >
                      {entry.message}
                    </span>
                    {entry.detail && (
                      <div className="pl-16 text-[11px] text-slate-400 break-words">
                        {entry.detail}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
