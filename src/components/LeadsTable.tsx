import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  MapPin,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import type { LeadRecord, TableFilterMode } from '../types/lead';
import { filterLeads } from '../utils/leadProcessing';

interface LeadsTableProps {
  leads: LeadRecord[];
  isRunning: boolean;
  onReEnrichRow?: (lead: LeadRecord) => Promise<void>;
  onDeleteRow: (leadId: string) => void;
  onFocusLeadOnMap?: (leadId: string) => void;
  onDownloadExcel: () => void;
  onDownloadCsv: () => void;
  onCopyTable: () => Promise<void>;
}

const FILTER_TABS: Array<{ id: TableFilterMode; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'has_email', label: 'Has Email' },
  { id: 'has_phone', label: 'Has Phone' },
  { id: 'verified_only', label: 'Verified Only' },
  { id: 'missing_email', label: 'Missing Email' },
];

export function LeadsTable({
  leads,
  isRunning,
  onReEnrichRow,
  onDeleteRow,
  onFocusLeadOnMap,
  onDownloadExcel,
  onDownloadCsv,
  onCopyTable,
}: LeadsTableProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<TableFilterMode>('all');
  const [copied, setCopied] = useState(false);

  const filtered = filterLeads(leads, searchQuery, filterMode);

  const handleCopy = async () => {
    await onCopyTable();
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <section
      id="results"
      aria-labelledby="results-heading"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Toolbar & Export Bar */}
      <div className="p-5 border-b border-slate-200 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 id="results-heading" className="text-base font-semibold text-slate-900">
              Collected Leads Directory
            </h2>
            <p className="text-xs text-slate-500 tabular-nums mt-0.5">
              Showing {filtered.length} of {leads.length} deduplicated entries
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onDownloadExcel}
              disabled={leads.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download Excel (.xlsx)</span>
            </button>

            <button
              type="button"
              onClick={onDownloadCsv}
              disabled={leads.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download CSV</span>
            </button>

            <button
              type="button"
              onClick={handleCopy}
              disabled={leads.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{copied ? 'Copied' : 'Copy Table'}</span>
            </button>
          </div>
        </div>

        {/* Search + Filter Controls */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search collected leads"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, area, email, phone..."
              className="w-full h-9 pl-9 pr-3 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
            />
          </div>

          <div
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg"
            role="tablist"
            aria-label="Filter leads"
          >
            {FILTER_TABS.map((tab) => {
              const active = filterMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilterMode(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Table Content */}
      {leads.length === 0 ? (
        <div className="px-6 py-16 text-center">
          {isRunning ? (
            <div className="max-w-md mx-auto space-y-2">
              <p className="text-sm font-medium text-slate-800">
                Discovering verified listings...
              </p>
              <p className="text-xs text-slate-500">
                Rows will stream into this table automatically as Google Maps and Google Search lookups complete.
              </p>
            </div>
          ) : (
            <div className="max-w-md mx-auto space-y-2">
              <p className="text-sm font-semibold text-slate-800">
                No leads collected yet
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                Choose an example query or enter your own search above, then click Start Deep Research to build a verified Excel workbook.
              </p>
            </div>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-6 py-12 text-center space-y-3">
          <p className="text-sm font-medium text-slate-700">
            No leads match your current search or filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setFilterMode('all');
            }}
            className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 pl-4 pr-2 w-10">S.No</th>
                <th className="py-2.5 px-2.5 min-w-[165px]">Name / Organization</th>
                <th className="py-2.5 px-2.5 min-w-[125px]">Area / Category</th>
                <th className="py-2.5 px-2.5 min-w-[135px]">Mobile / Phone</th>
                <th className="py-2.5 px-2.5 min-w-[155px]">Email ID(s)</th>
                <th className="py-2.5 px-2.5 min-w-[125px]">Website</th>
                <th className="py-2.5 px-2.5 min-w-[170px]">Full Address</th>
                <th className="py-2.5 px-2.5 min-w-[95px]">Status</th>
                <th className="py-2.5 px-2.5 min-w-[95px]">Source</th>
                <th className="py-2.5 pl-2.5 pr-4 text-right min-w-[140px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.map((lead, idx) => (
                <tr key={lead.id} className="hover:bg-slate-50/80 transition-colors align-top">
                  <td className="py-3 pl-4 pr-2 font-mono tabular-nums text-slate-400">
                    {idx + 1}
                  </td>
                  <td className="py-3 px-3 font-semibold text-slate-900">
                    {lead.name}
                  </td>
                  <td className="py-3 px-3 text-slate-600">
                    <div className="font-medium text-slate-800">{lead.area}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{lead.category}</div>
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-800">
                    {lead.phone === 'Not Found' ? (
                      <span className="text-slate-400 font-sans">Not Found</span>
                    ) : (
                      lead.phone
                    )}
                  </td>
                  <td className="py-3 px-3 text-slate-800 break-all">
                    {lead.email === 'Not Found' ? (
                      <span className="text-slate-400">Not Found</span>
                    ) : (
                      lead.email
                    )}
                  </td>
                  <td className="py-3 px-3">
                    {lead.website === 'Not Found' ? (
                      <span className="text-slate-400">Not Found</span>
                    ) : (
                      <a
                        href={lead.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-slate-800 hover:text-slate-950 underline underline-offset-2 max-w-[170px] truncate"
                        title={lead.website}
                      >
                        <span className="truncate">
                          {lead.website.replace(/^https?:\/\/(www\.)?/, '')}
                        </span>
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </a>
                    )}
                  </td>
                  <td className="py-3 px-3 text-slate-600 max-w-[220px]">
                    {lead.address === 'Not Found' ? (
                      <span className="text-slate-400">Not Found</span>
                    ) : (
                      <span className="line-clamp-2" title={lead.address}>
                        {lead.address}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        lead.verificationStatus === 'Verified'
                          ? 'text-emerald-700'
                          : lead.verificationStatus === 'Partial'
                            ? 'text-amber-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {lead.verificationStatus === 'Verified' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{lead.verificationStatus}</span>
                    </span>
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {lead.sourceUrl !== 'Not Found' ? (
                      <a
                        href={lead.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-950 underline underline-offset-2"
                      >
                        <span>Verify Source</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="text-slate-400">Not Found</span>
                    )}
                  </td>
                  <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {onFocusLeadOnMap &&
                        typeof lead.lat === 'number' &&
                        typeof lead.lng === 'number' && (
                          <button
                            type="button"
                            onClick={() => onFocusLeadOnMap(lead.id)}
                            aria-label={`Locate ${lead.name} on map`}
                            title="Locate on map"
                            className="p-1.5 text-slate-500 hover:text-emerald-700 rounded-md hover:bg-emerald-50 transition-colors cursor-pointer"
                          >
                            <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      {onReEnrichRow && <button
                        type="button"
                        onClick={() => onReEnrichRow(lead)}
                        disabled={Boolean(lead.isReEnriching)}
                        aria-label={`Re-Search Contacts for ${lead.name}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${lead.isReEnriching ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{lead.isReEnriching ? 'Searching' : 'Re-Search Contacts'}</span>
                      </button>}
                      <button
                        type="button"
                        onClick={() => onDeleteRow(lead.id)}
                        aria-label={`Delete ${lead.name}`}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
