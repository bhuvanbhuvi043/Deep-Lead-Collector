import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractContactsFromHtml,
  inferHeuristicOsmStrategy,
  mapOsmElementToLead,
  refineStrategyForSubQuery,
} from './publicDiscovery.ts';

test('mapOsmElementToLead maps named clinic with verified tags cleanly and preserves Not Found', () => {
  const fullLead = mapOsmElementToLead(
    {
      type: 'node',
      id: 123456,
      tags: {
        name: 'Apollo Clinic Tondiarpet',
        amenity: 'clinic',
        'addr:street': 'T.H. Road',
        'addr:suburb': 'Tondiarpet',
        'addr:city': 'Chennai',
        'addr:postcode': '600081',
        phone: '+91 44 2595 1234',
        email: 'care@apolloclinic-example.in',
        website: 'https://apolloclinic-example.in',
      },
    },
    'Tondiarpet',
    'Doctors / Clinics'
  );

  assert.ok(fullLead);
  assert.equal(fullLead.name, 'Apollo Clinic Tondiarpet');
  assert.equal(fullLead.area, 'Tondiarpet');
  assert.equal(fullLead.phone, '+91 44 2595 1234');
  assert.equal(fullLead.email, 'care@apolloclinic-example.in');
  assert.equal(fullLead.sourceUrl, 'https://www.openstreetmap.org/node/123456');
  assert.equal(fullLead.verificationStatus, 'Verified');
  assert.equal(fullLead.citations?.length, 2);

  const partialLead = mapOsmElementToLead(
    {
      type: 'way',
      id: 98765,
      tags: {
        name: 'North Chennai Dental Care',
        amenity: 'dentist',
      },
    },
    'Tondiarpet',
    'Dentists'
  );
  assert.ok(partialLead);
  assert.equal(partialLead.phone, 'Not Found');
  assert.equal(partialLead.email, 'Not Found');
  assert.equal(partialLead.website, 'Not Found');
  assert.equal(partialLead.verificationStatus, 'Needs Review');

  const unnamed = mapOsmElementToLead(
    { type: 'node', id: 1, tags: { amenity: 'clinic' } },
    'Tondiarpet',
    'Clinics'
  );
  assert.equal(unnamed, null);
});

test('extractContactsFromHtml extracts emails, phones, and contact page while rejecting year ranges', () => {
  const html = `
    <html>
      <body>
        <header>
          <a href="/contact-us">Contact Us</a>
        </header>
        <main>
          <p>Call us at Tel: +91 44 2591 4455 or <a href="tel:04425919988">04425919988</a></p>
          <p>Email: <a href="mailto:info@chennaimedical.org">info@chennaimedical.org</a></p>
          <footer>Copyright 2024-2025 Chennai Medical</footer>
        </main>
      </body>
    </html>
  `;

  const parsed = extractContactsFromHtml(html, 'https://chennaimedical.org/');
  assert.equal(parsed.emails, 'info@chennaimedical.org');
  assert.ok(parsed.phones.includes('2591 4455') || parsed.phones.includes('04425919988'));
  assert.equal(parsed.phones.includes('2024-2025'), false);
  assert.equal(parsed.contactPageUrl, 'https://chennaimedical.org/contact-us');
});

test('inferHeuristicOsmStrategy and refineStrategyForSubQuery map medical and specialty queries', () => {
  const medical = inferHeuristicOsmStrategy('all doctors in Tondiarpet');
  assert.ok(medical.tagFilters.some((f) => f.values.includes('clinic')));

  const dentistRefined = refineStrategyForSubQuery(
    medical,
    {
      id: 'sq-2',
      query: 'dentists and dental clinics in Tondiarpet Chennai',
      focusLabel: 'Dentists & Dental Clinics',
      status: 'pending',
      resultsCount: 0,
      duplicatesSkipped: 0,
    },
    false
  );
  assert.deepEqual(dentistRefined.strategy.tagFilters[0].values, ['dentist']);
  assert.equal(dentistRefined.radiusMeters, 4500);

  const localityRefined = refineStrategyForSubQuery(
    medical,
    {
      id: 'sq-1',
      query: 'doctors in Anna Nagar Chennai',
      focusLabel: 'Anna Nagar',
      status: 'pending',
      resultsCount: 0,
      duplicatesSkipped: 0,
    },
    true
  );
  assert.equal(localityRefined.strategy, medical);
});
