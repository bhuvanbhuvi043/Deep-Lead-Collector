import type { LeadRecord } from '../types/lead.ts';
import { sanitizeLeadInput } from './leadProcessing.ts';

export interface GooglePlaceAddressComponentLike {
  longText?: string | null;
  shortText?: string | null;
  types?: string[];
}

export interface GooglePlaceLocationLike {
  lat: (() => number) | number;
  lng: (() => number) | number;
}

export interface GooglePlaceLike {
  id?: string | null;
  displayName?: string | null;
  formattedAddress?: string | null;
  location?: GooglePlaceLocationLike | null;
  nationalPhoneNumber?: string | null;
  internationalPhoneNumber?: string | null;
  websiteURI?: string | null;
  googleMapsURI?: string | null;
  primaryTypeDisplayName?: string | null;
  addressComponents?: GooglePlaceAddressComponentLike[] | null;
}

function readCoord(value: (() => number) | number | undefined): number | undefined {
  if (typeof value === 'function') {
    const n = value();
    return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function extractAreaFromPlace(
  place: GooglePlaceLike,
  fallbackArea: string
): string {
  const components = place.addressComponents ?? [];
  const preferredTypes = [
    'sublocality_level_1',
    'sublocality',
    'neighborhood',
    'locality',
  ];

  for (const targetType of preferredTypes) {
    const match = components.find((c) => c.types?.includes(targetType));
    const text = match?.longText || match?.shortText;
    if (text && text.trim()) {
      return text.trim();
    }
  }

  return fallbackArea?.trim() || 'Not Found';
}

export function convertGooglePlaceToLead(
  place: GooglePlaceLike,
  fallbackArea: string,
  fallbackCategory: string,
  leadId: string
): LeadRecord | null {
  const name = place.displayName?.trim() || '';
  if (!name) return null;

  const lat = place.location ? readCoord(place.location.lat) : undefined;
  const lng = place.location ? readCoord(place.location.lng) : undefined;
  const phone = place.nationalPhoneNumber || place.internationalPhoneNumber || 'Not Found';
  const website = place.websiteURI || 'Not Found';
  const mapsUri = place.googleMapsURI || 'Not Found';
  const address = place.formattedAddress || 'Not Found';
  const area = extractAreaFromPlace(place, fallbackArea);
  const category = place.primaryTypeDisplayName?.trim() || fallbackCategory || 'General';

  const citations = [];
  if (mapsUri !== 'Not Found') {
    citations.push({
      url: mapsUri,
      title: `${name} — Google Maps`,
      sourceType: 'google_maps' as const,
    });
  }
  if (website !== 'Not Found') {
    citations.push({
      url: website,
      title: `${name} — Official Website`,
      sourceType: 'website' as const,
    });
  }

  return sanitizeLeadInput(
    {
      name,
      category,
      area,
      website,
      phone,
      // Strict anti-hallucination: Google Places API does not return emails; Stage 3 crawls websites for emails
      email: 'Not Found',
      address,
      sourceUrl: mapsUri !== 'Not Found' ? mapsUri : website,
      citations,
      lat,
      lng,
      placeId: place.id || undefined,
    },
    leadId,
    mapsUri !== 'Not Found' ? mapsUri : 'Not Found'
  );
}

export function isMapsQuotaOrAuthError(err: unknown): {
  isQuota: boolean;
  isBlocked: boolean;
  message: string;
} {
  const message = err instanceof Error ? err.message : String(err);
  const upper = message.toUpperCase();
  const isQuota =
    upper.includes('429') ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('OVER_QUERY_LIMIT') ||
    upper.includes('QUOTA');
  const isAuth =
    upper.includes('403') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('REQUEST_DENIED') ||
    upper.includes('API_KEY') ||
    upper.includes('NOT ACTIVATED') ||
    upper.includes('REFERER') ||
    upper.includes('BILLING');

  return {
    isQuota,
    isBlocked: isQuota || isAuth,
    message,
  };
}
