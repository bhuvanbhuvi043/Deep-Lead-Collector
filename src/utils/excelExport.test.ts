import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import type { ResearchJob } from '../types/lead.ts';
import {
  buildCsvContent,
  buildLeadWorkbook,
  COLLECTED_LEADS_HEADERS,
} from './excelExport.ts';

function createSampleJob(): ResearchJob {
  return {
    id: 'job-test-1',
    query: 'All overseas education companies in Chennai',
    depth: 'quick',
    requiredFields: ['website', 'phone', 'email', 'address'],
    status: 'completed',
    currentStage: 4,
    createdAt: '2026-12-21T08:00:00.000Z',
    updatedAt: '2026-12-21T08:02:00.000Z',
    completedAt: '2026-12-21T08:02:00.000Z',
    entityType: 'Overseas Education Consultancies',
    targetGeography: 'Chennai',
    subQueries: [
      {
        id: 'sq-1',
        query: 'overseas education consultants in Anna Nagar Chennai',
        focusLabel: 'Anna Nagar',
        status: 'completed',
        resultsCount: 2,
        duplicatesSkipped: 0,
      },
      {
        id: 'sq-2',
        query: 'study abroad agencies in Nungambakkam Chennai',
        focusLabel: 'Nungambakkam',
        status: 'completed',
        resultsCount: 1,
        duplicatesSkipped: 1,
      },
    ],
    leads: [
      {
        id: 'l-1',
        name: 'IDP Education India',
        category: 'Overseas Education',
        area: 'Nungambakkam',
        website: 'https://www.idp.com/india',
        phone: '+91 44 4345 6789',
        email: 'info.chennai@idp.com',
        address: 'Nungambakkam High Road, Chennai',
        verificationStatus: 'Verified',
        sourceUrl: 'https://www.idp.com/india',
      },
      {
        id: 'l-2',
        name: 'AECC Global Chennai',
        category: 'Study Abroad Consultancy',
        area: 'Anna Nagar',
        website: 'https://www.aeccglobal.in',
        phone: '+91 44 4855 1234',
        email: 'Not Found',
        address: '2nd Avenue, Anna Nagar, Chennai',
        verificationStatus: 'Partial',
        sourceUrl: 'https://www.aeccglobal.in',
      },
    ],
    logs: [],
    stats: {
      totalUnique: 2,
      phonesCollected: 2,
      emailsCollected: 1,
      websitesCollected: 2,
      subQueriesCompleted: 2,
      subQueriesTotal: 2,
      duplicatesSkipped: 1,
    },
  };
}

test('buildLeadWorkbook creates Collected_Leads and Run_Summary sheets with proper structure', () => {
  const job = createSampleJob();
  const wb = buildLeadWorkbook(job);

  assert.deepEqual(wb.SheetNames, ['Collected_Leads', 'Run_Summary']);

  const wsLeads = wb.Sheets['Collected_Leads'];
  const leadAoA = XLSX.utils.sheet_to_json<Array<string | number>>(wsLeads, { header: 1 });

  assert.deepEqual(leadAoA[0], [...COLLECTED_LEADS_HEADERS]);
  assert.equal(leadAoA.length, 3);
  assert.equal(leadAoA[1][0], 1);
  assert.equal(leadAoA[1][1], 'IDP Education India');
  assert.equal(leadAoA[2][6], 'Not Found');
  assert.equal(leadAoA[2][8], 'Partial');

  assert.ok(Array.isArray(wsLeads['!cols']));
  assert.equal(wsLeads['!cols']?.length, COLLECTED_LEADS_HEADERS.length);
  assert.deepEqual(wsLeads['!views'], [{ state: 'frozen', xSplit: 0, ySplit: 1 }]);

  const wsSummary = wb.Sheets['Run_Summary'];
  const summaryAoA = XLSX.utils.sheet_to_json<Array<string | number>>(wsSummary, { header: 1 });
  const summaryMap = new Map(summaryAoA.map((row) => [String(row[0]), row[1]]));

  assert.equal(summaryMap.get('Original Query'), job.query);
  assert.equal(summaryMap.get('Total Unique Records Found'), 2);
  assert.equal(summaryMap.get('Records with Phone Numbers'), 2);
  assert.equal(summaryMap.get('Records with Emails'), 1);
  assert.equal(summaryMap.get('Records with Websites'), 2);
  assert.equal(summaryMap.get('Sub-Queries Executed'), 2);
});

test('buildCsvContent escapes commas and quotes properly', () => {
  const job = createSampleJob();
  job.leads[0].address = 'No. 12, "Apex" Tower, Chennai';
  const csv = buildCsvContent(job.leads);
  assert.ok(csv.includes('"No. 12, ""Apex"" Tower, Chennai"'));
});
