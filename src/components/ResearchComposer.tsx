import { Pause, Play, Search, Square, Volume2, VolumeX } from 'lucide-react';
import type { DepthMode, JobStatus, RequiredField } from '../types/lead';

interface ResearchComposerProps {
  query: string;
  onQueryChange: (val: string) => void;
  depth: DepthMode;
  onDepthChange: (val: DepthMode) => void;
  requiredFields: RequiredField[];
  onToggleField: (field: RequiredField) => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  jobStatus: JobStatus;
  isSubmitting: boolean;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}

const PAGES = import.meta.env.MODE === 'pages';
const EXAMPLE_QUERIES = PAGES ? ['Hotels in Chennai', 'Hospitals in Tondiarpet, Chennai', 'Travel agencies in Bengaluru'] : [
  'All overseas education companies in Chennai',
  'All doctors list in Chennai',
  'Digital marketing agencies in Bengaluru',
];

const DEPTH_OPTIONS: Array<{
  value: DepthMode;
  title: string;
  subtitle: string;
}> = [
  {
    value: 'quick',
    title: 'Quick Scan',
    subtitle: '3–5 sub-queries · ~25–40 results',
  },
  {
    value: 'deep',
    title: 'Deep Search',
    subtitle: '8–12 sub-queries · ~60–120 results',
  },
  {
    value: 'exhaustive',
    title: 'Exhaustive Locality Sweep',
    subtitle: '15–20+ sub-queries · neighborhood sweep',
  },
];

const FIELD_OPTIONS: Array<{ id: RequiredField; label: string }> = [
  { id: 'website', label: 'Website' },
  { id: 'phone', label: 'Mobile / Phone' },
  { id: 'email', label: 'Email ID' },
  { id: 'address', label: 'Full Address' },
];

export function ResearchComposer({
  query,
  onQueryChange,
  depth,
  onDepthChange,
  requiredFields,
  onToggleField,
  soundEnabled,
  onToggleSound,
  jobStatus,
  isSubmitting,
  onStart,
  onPause,
  onResume,
  onStop,
}: ResearchComposerProps) {
  const isRunning =
    jobStatus === 'planning' ||
    jobStatus === 'discovering' ||
    jobStatus === 'enriching' ||
    jobStatus === 'packaging';
  const isPaused = jobStatus === 'paused';
  const isActive = isRunning || isPaused;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isActive && !isSubmitting) {
      onStart();
    }
  };

  return (
    <section
      id="research"
      aria-labelledby="research-heading"
      className="bg-white border border-slate-200 rounded-xl p-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-5">
        <div>
          <h1
            id="research-heading"
            className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance"
          >
            {PAGES ? 'Business Directory Search' : 'Autonomous Lead & Directory Research'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
            {PAGES ? 'Search OpenStreetMap for businesses by category or name and location. Export available contact details and source links to Excel or CSV.' : 'Enter any natural-language directory query. The pipeline decomposes neighborhoods and specialties, verifies public web and map listings, enriches contacts, and builds a formatted Excel workbook.'}
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleSound}
          aria-pressed={soundEnabled}
          className="self-start sm:self-auto inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
        >
          {soundEnabled ? (
            <Volume2 className="w-3.5 h-3.5 text-slate-700" aria-hidden="true" />
          ) : (
            <VolumeX className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
          )}
          <span>{soundEnabled ? 'Completion Chime On' : 'Completion Chime Off'}</span>
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label
            htmlFor="research-query-input"
            className="block text-xs font-semibold text-slate-700 mb-2"
          >
            Target Directory or Lead Query
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="research-query-input"
                type="text"
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                disabled={isActive}
                placeholder={PAGES ? 'e.g., Hotels in Chennai' : 'e.g., All overseas education companies in Chennai'}
                className="w-full h-11 pl-10 pr-4 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 disabled:bg-slate-50 disabled:text-slate-500"
              />
            </div>

            {!isActive ? (
              <button
                type="submit"
                disabled={isSubmitting || query.trim().length < 3}
                className="h-11 px-6 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isSubmitting ? 'Starting...' : PAGES ? 'Search Directory' : 'Start Deep Research'}
              </button>
            ) : (
              <div className="flex items-center gap-2 shrink-0">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={onPause}
                    className="h-11 px-4 inline-flex items-center gap-2 text-sm font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Pause className="w-4 h-4" aria-hidden="true" />
                    <span>Pause</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onResume}
                    className="h-11 px-4 inline-flex items-center gap-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play className="w-4 h-4" aria-hidden="true" />
                    <span>Resume</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onStop}
                  className="h-11 px-4 inline-flex items-center gap-2 text-sm font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  <span>Stop &amp; Package</span>
                </button>
              </div>
            )}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500">Examples:</span>
            {EXAMPLE_QUERIES.map((sample) => (
              <button
                key={sample}
                type="button"
                disabled={isActive}
                onClick={() => onQueryChange(sample)}
                className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 hover:text-slate-900 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {sample}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-4 border-t border-slate-100">
          {/* Depth Selector */}
          <div className={PAGES ? "lg:col-span-12" : "lg:col-span-7"}>
            <span className="block text-xs font-semibold text-slate-700 mb-2">
              Research Depth
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5" role="radiogroup" aria-label="Research Depth">
              {DEPTH_OPTIONS.map((opt) => {
                const selected = depth === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={isActive}
                    onClick={() => onDepthChange(opt.value)}
                    className={`text-left p-3 rounded-lg border transition-colors cursor-pointer disabled:opacity-60 ${
                      selected
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-slate-50/70 text-slate-900 hover:border-slate-300'
                    }`}
                  >
                    <div className="text-xs font-semibold whitespace-nowrap truncate">
                      {PAGES && opt.value === 'exhaustive' ? 'Wider Search' : opt.title}
                    </div>
                    <div
                      className={`mt-0.5 text-[11px] tabular-nums ${
                        selected ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {PAGES ? {quick: '3 km · up to 12 listings', deep: '7 km · up to 25 listings', exhaustive: '12 km · up to 40 listings'}[opt.value] : opt.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Required Fields Priority */}
          {!PAGES && <div className="lg:col-span-5">
            <span className="block text-xs font-semibold text-slate-700 mb-2">
              Required Fields Priority (Stage 3 Enrichment)
            </span>
            <div className="grid grid-cols-2 gap-2">
              {FIELD_OPTIONS.map((field) => {
                const checked = requiredFields.includes(field.id);
                return (
                  <label
                    key={field.id}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      checked
                        ? 'border-slate-300 bg-white text-slate-900'
                        : 'border-slate-200 bg-slate-50 text-slate-500'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isActive}
                      onChange={() => onToggleField(field.id)}
                      className="w-4 h-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                    />
                    <span className="whitespace-nowrap">{field.label}</span>
                  </label>
                );
              })}
            </div>
          </div>}
        </div>
      </form>
    </section>
  );
}
