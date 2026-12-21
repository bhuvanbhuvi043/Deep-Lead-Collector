import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertGooglePlaceToLead,
  extractAreaFromPlace,
  isMapsQuotaOrAuthError,
} from './googlePlaceAdapter.ts';

test('extractAreaFromPlace prefers sublocality/neighborhood and falls back cleanly', () => {
  const area = extractAreaFromPlace(
    {
      addressComponents: [
        { longText: 'Chennai', types: ['locality'] },
        { longText: 'Tondiarpet', types: ['sublocality_level_1', 'sublocality'] },
      ],
    },
    'North Chennai'
  );
  assert.equal(area, 'Tondiarpet');

  const fallback = extractAreaFromPlace({ addressComponents: [] }, 'Anna Nagar');
  assert.equal(fallback, 'Anna Nagar');
});

test('convertGooglePlaceToLead preserves phone, website, coords, Maps URI and never fabricates email', () => {
  const lead = convertGooglePlaceToLead(
    {
      id: 'ChIJ12345',
      displayName: 'Apollo Clinic Tondiarpet',
      formattedAddress: '45 T.H. Road, Tondiarpet, Chennai 600081',
      location: { lat: () => 13.128, lng: () => 80.289 },
      nationalPhoneNumber: '044 2595 1122',
      websiteURI: 'https://apolloclinic.com/',
      googleMapsURI: 'https://maps.google.com/?cid=999',
      primaryTypeDisplayName: 'Medical Clinic',
      addressComponents: [
        { longText: 'Tondiarpet', types: ['sublocality_level_1'] },
      ],
    },
    'General Physicians',
    'Doctors / Clinics',
    'lead-1'
  );

  assert.ok(lead);
  assert.equal(lead.name, 'Apollo Clinic Tondiarpet');
  assert.equal(lead.area, 'Tondiarpet');
  assert.equal(lead.category, 'Medical Clinic');
  assert.equal(lead.phone, '044 2595 1122');
  assert.equal(lead.email, 'Not Found');
  assert.equal(lead.website, 'https://apolloclinic.com');
  assert.equal(lead.sourceUrl, 'https://maps.google.com/?cid=999');
  assert.equal(lead.verificationStatus, 'Partial');
  assert.equal(lead.lat, 13.128);
  assert.equal(lead.lng, 80.289);
  assert.equal(lead.placeId, 'ChIJ12345');
});

test('isMapsQuotaOrAuthError classifies 429/OVER_QUERY_LIMIT and 403/PERMISSION_DENIED properly', () => {
  assert.deepEqual(isMapsQuotaOrAuthError(new Error('429 RESOURCE_EXHAUSTED')), {
    isQuota: true,
    isBlocked: true,
    message: '429 RESOURCE_EXHAUSTED',
  });
  assert.equal(isMapsQuotaOrAuthError(new Error('OVER_QUERY_LIMIT')).isQuota, true);
  assert.equal(isMapsQuotaOrAuthError(new Error('PERMISSION_DENIED: RefererNotAllowed')).isBlocked, true);
  assert.equal(isMapsQuotaOrAuthError(new Error('Temporary network timeout')).isBlocked, false);
});
