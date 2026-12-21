import * as XLSX from 'xlsx';
import type { LeadRecord, ResearchJob } from '../types/lead.ts';

export const COLLECTED_LEADS_HEADERS = [
  'S.No',
  'Name / Organization',
  'Category / Specialty',
  'Area / Location',
  'Website',
  'Mobile / Phone Number(s)',
  'Email ID(s)',
  'Full Address',
  'Verification Status',
  'Source URL',
] as const;

export function buildLeadWorkbook(job: ResearchJob): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Collected_Leads
  const leadRows = job.leads.map((lead, idx) => [
    idx + 1,
    lead.name,
    lead.category,
    lead.area,
    lead.website,
    lead.phone,
    lead.email,
    lead.address,
    lead.verificationStatus,
    lead.sourceUrl,
  ]);

  const sheet1Data = [
    [...COLLECTED_LEADS_HEADERS],
    ...leadRows,
  ];

  const wsLeads = XLSX.utils.aoa_to_sheet(sheet1Data);

  // Clean header cell styling metadata + hyperlinks for valid URLs
  for (let col = 0; col < COLLECTED_LEADS_HEADERS.length; col++) {
    const cellRef = XLSX.utils.encode_cell({ r: 0, c: col });
    if (wsLeads[cellRef]) {
      wsLeads[cellRef].s = {
        font: { bold: true, color: { rgb: 'FFFFFF' } },
        fill: { fgColor: { rgb: '0F172A' } },
        alignment: { vertical: 'center', horizontal: 'left' },
      };
    }
  }

  // Auto-calculate column widths with reasonable bounds
  const colWidths = COLLECTED_LEADS_HEADERS.map((header, colIdx) => {
    let maxLen = header.length;
    for (let rowIdx = 1; rowIdx < sheet1Data.length; rowIdx++) {
      const val = String(sheet1Data[rowIdx][colIdx] ?? '');
      if (val.length > maxLen) {
        maxLen = val.length;
      }
    }
    const minW = colIdx === 0 ? 7 : 14;
    const maxW = colIdx === 7 ? 52 : colIdx === 9 ? 44 : 38;
    return { wch: Math.min(Math.max(maxLen + 3, minW), maxW) };
  });

  wsLeads['!cols'] = colWidths;
  wsLeads['!views'] = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  wsLeads['!autofilter'] = {
    ref: XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: Math.max(leadRows.length, 1), c: COLLECTED_LEADS_HEADERS.length - 1 },
    }),
  };

  XLSX.utils.book_append_sheet(wb, wsLeads, 'Collected_Leads');

  // Sheet 2: Run_Summary
  const timestamp = job.completedAt || job.updatedAt || job.createdAt;
  const summaryRows: Array<[string, string | number]> = [
    ['Original Query', job.query],
    ['Timestamp', timestamp],
    ['Depth Mode', job.depth],
    ['Job Status', job.status],
    ['Entity Type', job.entityType || 'General Entities'],
    ['Target Geography', job.targetGeography || 'Not Specified'],
    ['Total Unique Records Found', job.leads.length],
    ['Records with Phone Numbers', job.leads.filter((l) => l.phone !== 'Not Found').length],
    ['Records with Emails', job.leads.filter((l) => l.email !== 'Not Found').length],
    ['Records with Websites', job.leads.filter((l) => l.website !== 'Not Found').length],
    ['Duplicates Skipped', job.stats.duplicatesSkipped],
    ['Sub-Queries Executed', job.subQueries.filter((sq) => sq.status === 'completed').length],
    ['', ''],
    ['Sub-Query Index', 'Sub-Query Executed (Focus / Area)'],
    ...job.subQueries.map((sq, idx): [string, string] => [
      `Sub-Query ${idx + 1} (${sq.status})`,
      `${sq.query}${sq.focusLabel ? ` — [${sq.focusLabel}]` : ''} (${sq.resultsCount} found)`,
    ]),
  ];

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 32 }, { wch: 76 }];
  wsSummary['!views'] = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];

  XLSX.utils.book_append_sheet(wb, wsSummary, 'Run_Summary');

  return wb;
}

export function makeSafeFilename(query: string, ext: 'xlsx' | 'csv'): string {
  const slug = query
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const datePart = new Date().toISOString().slice(0, 10);
  return `deeplead-${slug || 'leads'}-${datePart}.${ext}`;
}

export function downloadExcelWorkbook(job: ResearchJob): string {
  const wb = buildLeadWorkbook(job);
  const filename = makeSafeFilename(job.query, 'xlsx');
  XLSX.writeFile(wb, filename);
  return filename;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvContent(leads: LeadRecord[]): string {
  const headerLine = COLLECTED_LEADS_HEADERS.map(escapeCsvCell).join(',');
  const rows = leads.map((lead, idx) =>
    [
      idx + 1,
      lead.name,
      lead.category,
      lead.area,
      lead.website,
      lead.phone,
      lead.email,
      lead.address,
      lead.verificationStatus,
      lead.sourceUrl,
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return [headerLine, ...rows].join('\r\n');
}

export function downloadCsvFile(job: ResearchJob): string {
  const csv = buildCsvContent(job.leads);
  const filename = makeSafeFilename(job.query, 'csv');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return filename;
}

export function buildTsvClipboardContent(leads: LeadRecord[]): string {
  const headerLine = COLLECTED_LEADS_HEADERS.join('\t');
  const rows = leads.map((lead, idx) =>
    [
      idx + 1,
      lead.name,
      lead.category,
      lead.area,
      lead.website,
      lead.phone,
      lead.email,
      lead.address,
      lead.verificationStatus,
      lead.sourceUrl,
    ]
      .map((cell) => String(cell ?? '').replace(/[\t\r\n]+/g, ' '))
      .join('\t')
  );
  return [headerLine, ...rows].join('\n');
}
