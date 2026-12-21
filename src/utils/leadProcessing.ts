import type {
  JobStats,
  LeadRecord,
  RequiredField,
  SourceCitation,
  TableFilterMode,
  VerificationStatus,
} from '../types/lead.ts';

const PLACEHOLDER_VALUES = new Set([
  '',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  'unknown',
  'not available',
  'not found',
  'not listed',
  '-',
  '--',
  'tbd',
]);

const FAKE_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'domain.com',
  'email.com',
  'sample.com',
  'yoursite.com',
  'yourdomain.com',
  'sentry.io',
  'wixpress.com',
]);

const ASSET_EXTENSION_RE = /\.(png|jpe?g|gif|svg|webp|ico|css|js|woff2?|pdf)$/i;

export function cleanText(value: unknown, fallback = 'Not Found'): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed || PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) {
    return fallback;
  }
  return trimmed;
}

export function cleanPhoneNumbers(raw: unknown): string {
  if (typeof raw !== 'string') return 'Not Found';
  const trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) {
    return 'Not Found';
  }

  // Split by common delimiters while preserving + and area/STD formatting
  const parts = trimmed
    .split(/[,;/|\n]+/)
    .map((part) => part.replace(/^tel:\s*/i, '').trim())
    .filter(Boolean);

  const validFormatted: string[] = [];
  const seenDigits = new Set<string>();

  for (const part of parts) {
    // Strip trailing extensions/labels only if clearly text noise, keep digits, +, -, (), spaces
    const cleaned = part.replace(/[^\d+\-()\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const digitsOnly = cleaned.replace(/\D/g, '');

    // Valid phone numbers must have between 7 and 15 digits and not be a trivial repeating pattern
    if (digitsOnly.length < 7 || digitsOnly.length > 15) continue;
    if (/^(\d)\1{6,}$/.test(digitsOnly)) continue;
    // Reject obvious placeholder sequences
    if (
      digitsOnly.includes('1234567890') ||
      digitsOnly.includes('0000000') ||
      digitsOnly === '9876543210'
    ) {
      continue;
    }

    // Deduplicate using last 10 digits if >=10 digits, else full digits
    const dedupeKey = digitsOnly.length >= 10 ? digitsOnly.slice(-10) : digitsOnly;
    if (seenDigits.has(dedupeKey)) continue;
    seenDigits.add(dedupeKey);

    validFormatted.push(cleaned);
  }

  return validFormatted.length > 0 ? validFormatted.join(', ') : 'Not Found';
}

export function validateAndExtractEmails(raw: unknown): string {
  if (typeof raw !== 'string') return 'Not Found';
  const trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) {
    return 'Not Found';
  }

  const matches =
    trimmed.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];

  const valid: string[] = [];
  const seen = new Set<string>();

  for (const candidate of matches) {
    const email = candidate.toLowerCase().trim();
    if (ASSET_EXTENSION_RE.test(email)) continue;
    const [, domain] = email.split('@');
    if (!domain || !domain.includes('.')) continue;
    if (FAKE_EMAIL_DOMAINS.has(domain)) continue;
    if (email.startsWith('noreply@') || email.startsWith('no-reply@')) continue;
    if (!seen.has(email)) {
      seen.add(email);
      valid.push(email);
    }
  }

  return valid.length > 0 ? valid.join(', ') : 'Not Found';
}

export function cleanWebsiteUrl(raw: unknown): string {
  if (typeof raw !== 'string') return 'Not Found';
  let trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) {
    return 'Not Found';
  }

  // Strip surrounding angle brackets or punctuation
  trimmed = trimmed.replace(/^[<("']+|[>)"'.,;]+$/g, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(trimmed)) {
      trimmed = `https://${trimmed}`;
    } else {
      return 'Not Found';
    }
  }

  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase();
    if (
      !host.includes('.') ||
      host === 'example.com' ||
      host === 'localhost' ||
      host.endsWith('.local')
    ) {
      return 'Not Found';
    }
    return url.toString().replace(/\/+$/, '');
  } catch {
    return 'Not Found';
  }
}

export function extractRootDomain(urlString: string): string {
  if (!urlString || urlString === 'Not Found') return '';
  try {
    const normalized = /^https?:\/\//i.test(urlString)
      ? urlString
      : `https://${urlString}`;
    const url = new URL(normalized);
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function normalizeEntityName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(
      /\b(pvt|private|ltd|limited|llp|inc|corp|co|company|clinic|hospital|centre|center|consultancy|consultants|services|solutions|agency|agencies|the|dr)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractPhoneDigitsList(phoneString: string): string[] {
  if (!phoneString || phoneString === 'Not Found') return [];
  return phoneString
    .split(',')
    .map((p) => p.replace(/\D/g, ''))
    .filter((d) => d.length >= 7)
    .map((d) => (d.length >= 10 ? d.slice(-10) : d));
}

export function computeVerificationStatus(lead: {
  phone: string;
  email: string;
  website: string;
  address: string;
  sourceUrl: string;
}): VerificationStatus {
  const hasPhone = lead.phone !== 'Not Found';
  const hasEmail = lead.email !== 'Not Found';
  const hasWebsite = lead.website !== 'Not Found';
  const hasAddress = lead.address !== 'Not Found';
  const hasSource = lead.sourceUrl !== 'Not Found';

  // Anti-hallucination rule: if phone or email is missing, never claim full Verified unless explicitly both or strong partial rules
  if (hasPhone && hasEmail && (hasWebsite || hasAddress) && hasSource) {
    return 'Verified';
  }
  if ((hasPhone || hasEmail) && (hasWebsite || hasAddress || hasSource)) {
    return 'Partial';
  }
  return 'Needs Review';
}

export interface RawLeadInput {
  name?: unknown;
  category?: unknown;
  area?: unknown;
  website?: unknown;
  phone?: unknown;
  email?: unknown;
  address?: unknown;
  sourceUrl?: unknown;
  citations?: SourceCitation[];
  lat?: number;
  lng?: number;
  placeId?: string;
}

export function sanitizeLeadInput(
  raw: RawLeadInput,
  fallbackId: string,
  fallbackSourceUrl = 'Not Found'
): LeadRecord | null {
  const name = cleanText(raw.name, '');
  if (!name || name.length < 2) return null;

  const category = cleanText(raw.category, 'General');
  const area = cleanText(raw.area, 'Not Found');
  const website = cleanWebsiteUrl(raw.website);
  const phone = cleanPhoneNumbers(raw.phone);
  const email = validateAndExtractEmails(raw.email);
  const address = cleanText(raw.address, 'Not Found');

  const rawSource = cleanWebsiteUrl(raw.sourceUrl);
  const citations = (raw.citations ?? []).filter((c) => Boolean(c?.url));
  const sourceUrl =
    rawSource !== 'Not Found'
      ? rawSource
      : citations[0]?.url || (website !== 'Not Found' ? website : fallbackSourceUrl);

  const verificationStatus = computeVerificationStatus({
    phone,
    email,
    website,
    address,
    sourceUrl,
  });

  const lat = typeof raw.lat === 'number' && Number.isFinite(raw.lat) ? raw.lat : undefined;
  const lng = typeof raw.lng === 'number' && Number.isFinite(raw.lng) ? raw.lng : undefined;
  const placeId = typeof raw.placeId === 'string' && raw.placeId.trim() ? raw.placeId.trim() : undefined;

  return {
    id: fallbackId,
    name,
    category,
    area,
    website,
    phone,
    email,
    address,
    verificationStatus,
    sourceUrl,
    citations,
    ...(lat !== undefined && lng !== undefined ? { lat, lng } : {}),
    ...(placeId ? { placeId } : {}),
  };
}

function mergeTwoStrings(current: string, incoming: string, isCommaList = false): string {
  if (current === 'Not Found') return incoming;
  if (incoming === 'Not Found') return current;
  if (!isCommaList) {
    return current.length >= incoming.length ? current : incoming;
  }
  const existingParts = current.split(',').map((s) => s.trim()).filter(Boolean);
  const incomingParts = incoming.split(',').map((s) => s.trim()).filter(Boolean);
  const merged = [...existingParts];
  for (const part of incomingParts) {
    if (!merged.some((m) => m.toLowerCase() === part.toLowerCase())) {
      merged.push(part);
    }
  }
  return merged.join(', ');
}

const AGGREGATOR_DOMAINS = new Set([
  'justdial.com',
  'sulekha.com',
  'indiamart.com',
  'practo.com',
  'shiksha.com',
  'collegedunia.com',
  'google.com',
  'maps.google.com',
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'twitter.com',
  'x.com',
  'yelp.com',
  'yellowpages.com',
  'clutch.co',
  'goodfirms.co',
]);

export function isMatchingLead(a: LeadRecord, b: LeadRecord): boolean {
  const normA = normalizeEntityName(a.name);
  const normB = normalizeEntityName(b.name);

  if (normA && normB && (normA === normB || (normA.length > 6 && normB.length > 6 && (normA.includes(normB) || normB.includes(normA))))) {
    return true;
  }

  const phonesA = extractPhoneDigitsList(a.phone);
  const phonesB = extractPhoneDigitsList(b.phone);
  if (phonesA.some((pa) => phonesB.includes(pa))) {
    return true;
  }

  const domainA = extractRootDomain(a.website);
  const domainB = extractRootDomain(b.website);
  if (
    domainA &&
    domainB &&
    domainA === domainB &&
    !AGGREGATOR_DOMAINS.has(domainA)
  ) {
    return true;
  }

  return false;
}

export function mergeLeadRecords(existing: LeadRecord, incoming: LeadRecord): LeadRecord {
  const phone = cleanPhoneNumbers(
    mergeTwoStrings(existing.phone, incoming.phone, true)
  );
  const email = validateAndExtractEmails(
    mergeTwoStrings(existing.email, incoming.email, true)
  );
  const website =
    existing.website !== 'Not Found' ? existing.website : incoming.website;
  const area = existing.area !== 'Not Found' ? existing.area : incoming.area;
  const address = mergeTwoStrings(existing.address, incoming.address, false);
  const category =
    existing.category !== 'General' ? existing.category : incoming.category;
  const sourceUrl =
    existing.sourceUrl !== 'Not Found' ? existing.sourceUrl : incoming.sourceUrl;

  const citationMap = new Map<string, SourceCitation>();
  for (const c of [...(existing.citations ?? []), ...(incoming.citations ?? [])]) {
    if (c?.url && !citationMap.has(c.url)) {
      citationMap.set(c.url, c);
    }
  }

  const verificationStatus = computeVerificationStatus({
    phone,
    email,
    website,
    address,
    sourceUrl,
  });

  return {
    ...existing,
    category,
    area,
    website,
    phone,
    email,
    address,
    sourceUrl,
    citations: Array.from(citationMap.values()),
    verificationStatus,
    enriched: existing.enriched || incoming.enriched,
    lat: existing.lat ?? incoming.lat,
    lng: existing.lng ?? incoming.lng,
    placeId: existing.placeId ?? incoming.placeId,
  };
}

export function deduplicateAndMergeLeads(
  existingLeads: LeadRecord[],
  incomingLeads: LeadRecord[]
): {
  leads: LeadRecord[];
  addedCount: number;
  mergedCount: number;
  duplicatesSkipped: number;
} {
  const result = [...existingLeads];
  let addedCount = 0;
  let mergedCount = 0;
  let duplicatesSkipped = 0;

  for (const candidate of incomingLeads) {
    const matchIndex = result.findIndex((item) => isMatchingLead(item, candidate));
    if (matchIndex >= 0) {
      const before = result[matchIndex];
      const merged = mergeLeadRecords(before, candidate);
      result[matchIndex] = merged;
      duplicatesSkipped += 1;
      if (
        merged.email !== before.email ||
        merged.phone !== before.phone ||
        merged.website !== before.website ||
        merged.address !== before.address
      ) {
        mergedCount += 1;
      }
    } else {
      result.push(candidate);
      addedCount += 1;
    }
  }

  return {
    leads: result,
    addedCount,
    mergedCount,
    duplicatesSkipped,
  };
}

export function needsContactEnrichment(
  lead: LeadRecord,
  requiredFields: RequiredField[]
): boolean {
  if (requiredFields.length === 0) {
    return lead.email === 'Not Found' || lead.phone === 'Not Found' || lead.website === 'Not Found';
  }
  return requiredFields.some((field) => {
    if (field === 'email') return lead.email === 'Not Found';
    if (field === 'phone') return lead.phone === 'Not Found';
    if (field === 'website') return lead.website === 'Not Found';
    if (field === 'address') return lead.address === 'Not Found';
    return false;
  });
}

export function filterLeads(
  leads: LeadRecord[],
  searchQuery: string,
  filterMode: TableFilterMode
): LeadRecord[] {
  const q = searchQuery.trim().toLowerCase();

  return leads.filter((lead) => {
    if (filterMode === 'has_email' && lead.email === 'Not Found') return false;
    if (filterMode === 'has_phone' && lead.phone === 'Not Found') return false;
    if (filterMode === 'verified_only' && lead.verificationStatus !== 'Verified') {
      return false;
    }
    if (filterMode === 'missing_email' && lead.email !== 'Not Found') return false;

    if (!q) return true;

    return (
      lead.name.toLowerCase().includes(q) ||
      lead.category.toLowerCase().includes(q) ||
      lead.area.toLowerCase().includes(q) ||
      lead.email.toLowerCase().includes(q) ||
      lead.phone.toLowerCase().includes(q) ||
      lead.website.toLowerCase().includes(q) ||
      lead.address.toLowerCase().includes(q)
    );
  });
}

export function computeJobStats(
  leads: LeadRecord[],
  subQueriesCompleted: number,
  subQueriesTotal: number,
  duplicatesSkipped: number
): JobStats {
  return {
    totalUnique: leads.length,
    phonesCollected: leads.filter((l) => l.phone !== 'Not Found').length,
    emailsCollected: leads.filter((l) => l.email !== 'Not Found').length,
    websitesCollected: leads.filter((l) => l.website !== 'Not Found').length,
    subQueriesCompleted,
    subQueriesTotal,
    duplicatesSkipped,
  };
}
