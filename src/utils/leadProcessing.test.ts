import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanPhoneNumbers,
  cleanWebsiteUrl,
  computeJobStats,
  computeVerificationStatus,
  deduplicateAndMergeLeads,
  filterLeads,
  sanitizeLeadInput,
  validateAndExtractEmails,
} from './leadProcessing.ts';

test('cleanPhoneNumbers preserves valid STD/country codes and rejects placeholders', () => {
  assert.equal(cleanPhoneNumbers('+91 44 2815 4455, 98401 12345'), '+91 44 2815 4455, 98401 12345');
  assert.equal(cleanPhoneNumbers('044-28154455; +91-44-28154455'), '044-28154455');
  assert.equal(cleanPhoneNumbers('1234567890'), 'Not Found');
  assert.equal(cleanPhoneNumbers('9999999999'), 'Not Found');
  assert.equal(cleanPhoneNumbers('N/A'), 'Not Found');
  assert.equal(cleanPhoneNumbers(''), 'Not Found');
});

test('validateAndExtractEmails extracts valid emails and blocks fake/asset addresses', () => {
  assert.equal(
    validateAndExtractEmails('Contact: info@globalstudy.in or admissions@globalstudy.in'),
    'info@globalstudy.in, admissions@globalstudy.in'
  );
  assert.equal(validateAndExtractEmails('logo@2x.png'), 'Not Found');
  assert.equal(validateAndExtractEmails('user@example.com'), 'Not Found');
  assert.equal(validateAndExtractEmails('noreply@agency.com'), 'Not Found');
  assert.equal(validateAndExtractEmails('Not listed'), 'Not Found');
});

test('cleanWebsiteUrl normalizes URLs and blocks placeholders', () => {
  assert.equal(cleanWebsiteUrl('https://www.idp.com/india/'), 'https://www.idp.com/india');
  assert.equal(cleanWebsiteUrl('edwiseinternational.com'), 'https://edwiseinternational.com');
  assert.equal(cleanWebsiteUrl('example.com'), 'Not Found');
  assert.equal(cleanWebsiteUrl('N/A'), 'Not Found');
});

test('computeVerificationStatus enforces strict anti-hallucination rules', () => {
  assert.equal(
    computeVerificationStatus({
      phone: '+91 44 2815 1122',
      email: 'chennai@agency.in',
      website: 'https://agency.in',
      address: 'Anna Nagar, Chennai',
      sourceUrl: 'https://agency.in/contact',
    }),
    'Verified'
  );

  assert.equal(
    computeVerificationStatus({
      phone: '+91 44 2815 1122',
      email: 'Not Found',
      website: 'https://agency.in',
      address: 'Anna Nagar, Chennai',
      sourceUrl: 'https://agency.in',
    }),
    'Partial'
  );

  assert.equal(
    computeVerificationStatus({
      phone: 'Not Found',
      email: 'Not Found',
      website: 'Not Found',
      address: 'Anna Nagar, Chennai',
      sourceUrl: 'Not Found',
    }),
    'Needs Review'
  );
});

test('deduplicateAndMergeLeads merges duplicate entities by normalized name, phone, or domain', () => {
  const existing = sanitizeLeadInput(
    {
      name: 'IDP Education India Pvt Ltd',
      category: 'Overseas Education',
      area: 'Nungambakkam',
      website: 'https://www.idp.com/india',
      phone: '+91 44 4345 6789',
      email: 'Not Found',
      address: 'Nungambakkam High Road, Chennai',
      sourceUrl: 'https://maps.google.com/?cid=123',
    },
    'lead-1'
  );

  const duplicateByName = sanitizeLeadInput(
    {
      name: 'IDP Education',
      category: 'Study Abroad',
      area: 'Chennai',
      website: 'https://www.idp.com/india',
      phone: '+91 44 4345 6789',
      email: 'info.chennai@idp.com',
      address: 'Nungambakkam High Road, Chennai 600034',
      sourceUrl: 'https://www.idp.com/india/contact',
    },
    'lead-2'
  );

  const uniqueLead = sanitizeLeadInput(
    {
      name: 'Edwise International',
      category: 'Overseas Education',
      area: 'Adyar',
      website: 'https://edwiseinternational.com',
      phone: '+91 44 2445 0011',
      email: 'chennai@edwiseinternational.com',
      address: 'Adyar, Chennai',
      sourceUrl: 'https://edwiseinternational.com',
    },
    'lead-3'
  );

  assert.ok(existing && duplicateByName && uniqueLead);

  const res = deduplicateAndMergeLeads([existing], [duplicateByName, uniqueLead]);
  assert.equal(res.leads.length, 2);
  assert.equal(res.addedCount, 1);
  assert.equal(res.duplicatesSkipped, 1);
  assert.equal(res.mergedCount, 1);
  assert.equal(res.leads[0].email, 'info.chennai@idp.com');
  assert.equal(res.leads[0].verificationStatus, 'Verified');
});

test('filterLeads and computeJobStats accurately filter and aggregate leads', () => {
  const leadA = sanitizeLeadInput(
    {
      name: 'Alpha Study Abroad',
      category: 'Consultancy',
      area: 'Anna Nagar',
      website: 'https://alpha.in',
      phone: '044-26210001',
      email: 'hello@alpha.in',
      address: 'Anna Nagar East, Chennai',
      sourceUrl: 'https://alpha.in',
    },
    'a'
  )!;

  const leadB = sanitizeLeadInput(
    {
      name: 'Beta Doctors Clinic',
      category: 'Cardiology',
      area: 'Velachery',
      website: 'Not Found',
      phone: '044-22430002',
      email: 'Not Found',
      address: 'Velachery Main Road, Chennai',
      sourceUrl: 'https://maps.google.com/?cid=456',
    },
    'b'
  )!;

  assert.equal(filterLeads([leadA, leadB], '', 'verified_only').length, 1);
  assert.equal(filterLeads([leadA, leadB], '', 'missing_email').length, 1);
  assert.equal(filterLeads([leadA, leadB], 'velachery', 'all')[0].id, 'b');

  const stats = computeJobStats([leadA, leadB], 4, 4, 2);
  assert.deepEqual(stats, {
    totalUnique: 2,
    phonesCollected: 2,
    emailsCollected: 1,
    websitesCollected: 1,
    subQueriesCompleted: 4,
    subQueriesTotal: 4,
    duplicatesSkipped: 2,
  });
});
