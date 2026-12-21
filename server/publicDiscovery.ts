import type { GoogleGenAI } from '@google/genai';
import type { LeadRecord, SourceCitation, SubQueryItem } from '../src/types/lead.ts';
import {
  cleanPhoneNumbers,
  cleanText,
  cleanWebsiteUrl,
  computeVerificationStatus,
  sanitizeLeadInput,
  validateAndExtractEmails,
} from '../src/utils/leadProcessing.ts';

export interface OsmSearchStrategy {
  tagFilters: Array<{ key: string; values: string[] }>;
  nameKeywords: string[];
}

interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

const geoCache = new Map<string, { lat: number; lon: number } | null>();

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export async function geocodeLocality(
  query: string
): Promise<{ lat: number; lon: number } | null> {
  const key = query.trim().toLowerCase();
  if (!key) return null;
  if (geoCache.has(key)) return geoCache.get(key) ?? null;

  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
      query
    )}&format=json&limit=1`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'DeepLeadCollector/1.0 (directory-research)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      geoCache.set(key, null);
      return null;
    }
    const data = (await res.json()) as Array<{ lat?: string; lon?: string }>;
    const first = data[0];
    if (first?.lat && first?.lon) {
      const coords = { lat: Number(first.lat), lon: Number(first.lon) };
      if (Number.isFinite(coords.lat) && Number.isFinite(coords.lon)) {
        geoCache.set(key, coords);
        return coords;
      }
    }
  } catch {
    // Ignore transient geocode failure
  }
  geoCache.set(key, null);
  return null;
}

export async function inferOsmSearchStrategy(
  ai: GoogleGenAI,
  userQuery: string,
  entityType: string
): Promise<OsmSearchStrategy> {
  try {
    const res = await ai.interactions.create(
      {
        model: 'gemini-helium',
        store: false,
        generation_config: { thinking_level: 'low' },
        system_instruction:
          'Map a lead research query to standard OpenStreetMap tag filters (amenity, healthcare, office, shop, craft, tourism) and short lowercase name keywords.',
        input: `Query: "${userQuery}"
Entity Type: "${entityType}"

Provide relevant OpenStreetMap tag filters and short name keywords (single words or 2-word terms) to find matching real organizations.`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              tagFilters: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    key: { type: 'string' },
                    values: { type: 'array', items: { type: 'string' } },
                  },
                  required: ['key', 'values'],
                },
              },
              nameKeywords: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['tagFilters', 'nameKeywords'],
          },
        },
      },
      { maxRetries: 0 }
    );

    const parsed = JSON.parse(res.output_text?.trim() || '{}') as Partial<OsmSearchStrategy>;
    return {
      tagFilters: (parsed.tagFilters ?? []).filter(
        (f) => f?.key && Array.isArray(f.values) && f.values.length > 0
      ),
      nameKeywords: (parsed.nameKeywords ?? [])
        .map((k) => k.trim().toLowerCase())
        .filter((k) => k.length >= 3)
        .slice(0, 6),
    };
  } catch {
    return inferHeuristicOsmStrategy(`${userQuery} ${entityType}`);
  }
}

export function inferHeuristicOsmStrategy(text: string): OsmSearchStrategy {
  const lower = text.toLowerCase();
  if (/(doctor|clinic|hospital|medical|dentist|cardio|pediatric|health|ortho|ent|dermat)/.test(lower)) {
    return {
      tagFilters: [
        { key: 'amenity', values: ['doctors', 'clinic', 'hospital', 'dentist'] },
        { key: 'healthcare', values: ['doctor', 'clinic', 'hospital', 'dentist', 'centre'] },
      ],
      nameKeywords: ['clinic', 'hospital', 'medical', 'dental', 'nursing home', 'doctor'],
    };
  }
  if (/(overseas|study abroad|education|consult|ielts|university|college|training|academy|school)/.test(lower)) {
    return {
      tagFilters: [
        { key: 'office', values: ['educational_institution', 'consulting', 'company'] },
        { key: 'amenity', values: ['college', 'school', 'training'] },
      ],
      nameKeywords: ['overseas', 'education', 'abroad', 'consult', 'ielts', 'academy'],
    };
  }
  if (/(marketing|digital|agency|software|it |tech|design|seo)/.test(lower)) {
    return {
      tagFilters: [{ key: 'office', values: ['company', 'it', 'advertising_agency', 'consulting'] }],
      nameKeywords: ['digital', 'marketing', 'agency', 'media', 'solutions', 'technologies'],
    };
  }
  return {
    tagFilters: [
      { key: 'office', values: ['company', 'consulting'] },
      { key: 'amenity', values: ['clinic', 'school', 'bank', 'restaurant'] },
    ],
    nameKeywords: [],
  };
}

export function refineStrategyForSubQuery(
  baseStrategy: OsmSearchStrategy,
  subQuery: SubQueryItem,
  hasDistinctLocality: boolean
): { strategy: OsmSearchStrategy; radiusMeters: number } {
  const combined = `${subQuery.focusLabel} ${subQuery.query}`.toLowerCase();

  if (hasDistinctLocality) {
    return { strategy: baseStrategy, radiusMeters: 3500 };
  }

  if (/(dentist|dental|orthodont)/.test(combined)) {
    return {
      strategy: {
        tagFilters: [
          { key: 'amenity', values: ['dentist'] },
          { key: 'healthcare', values: ['dentist'] },
        ],
        nameKeywords: ['dental', 'dentist', 'tooth'],
      },
      radiusMeters: 4500,
    };
  }
  if (/(eye|ophthalm|vision|optometr)/.test(combined)) {
    return {
      strategy: {
        tagFilters: [{ key: 'healthcare:speciality', values: ['ophthalmology'] }],
        nameKeywords: ['eye', 'vision', 'ophthalm', 'netralaya'],
      },
      radiusMeters: 4500,
    };
  }
  if (/(\bent\b|ear|nose|throat|otolaryng)/.test(combined)) {
    return {
      strategy: {
        tagFilters: [{ key: 'healthcare:speciality', values: ['otolaryngology'] }],
        nameKeywords: ['ent', 'throat', 'ear'],
      },
      radiusMeters: 4500,
    };
  }
  if (/(pediatric|paediatric|child|children)/.test(combined)) {
    return {
      strategy: {
        tagFilters: [{ key: 'healthcare:speciality', values: ['paediatrics', 'pediatrics'] }],
        nameKeywords: ['child', 'children', 'pediatric', 'paediatric', 'baby'],
      },
      radiusMeters: 4500,
    };
  }
  if (/(gynecol|obstet|maternity|women)/.test(combined)) {
    return {
      strategy: {
        tagFilters: [{ key: 'healthcare:speciality', values: ['gynaecology', 'obstetrics'] }],
        nameKeywords: ['maternity', 'women', 'gynec', 'mother', 'nursing home'],
      },
      radiusMeters: 4500,
    };
  }
  if (/(cardio|heart)/.test(combined)) {
    return {
      strategy: {
        tagFilters: [{ key: 'healthcare:speciality', values: ['cardiology'] }],
        nameKeywords: ['heart', 'cardio'],
      },
      radiusMeters: 4500,
    };
  }
  if (/(dermat|skin)/.test(combined)) {
    return {
      strategy: {
        tagFilters: [{ key: 'healthcare:speciality', values: ['dermatology'] }],
        nameKeywords: ['skin', 'derma'],
      },
      radiusMeters: 4500,
    };
  }
  if (/(ortho|bone|joint|physio)/.test(combined)) {
    return {
      strategy: {
        tagFilters: [{ key: 'healthcare:speciality', values: ['orthopaedics', 'physiotherapy'] }],
        nameKeywords: ['ortho', 'bone', 'physio', 'spine'],
      },
      radiusMeters: 4500,
    };
  }
  if (/(general physician|general practice|primary care|clinic|hospital)/.test(combined)) {
    return {
      strategy: {
        tagFilters: [
          { key: 'amenity', values: ['doctors', 'clinic', 'hospital'] },
          { key: 'healthcare', values: ['doctor', 'clinic', 'hospital', 'centre'] },
        ],
        nameKeywords: ['clinic', 'hospital', 'medical', 'poly', 'doctor'],
      },
      radiusMeters: 3500,
    };
  }

  return { strategy: baseStrategy, radiusMeters: 3500 };
}

export function mapOsmElementToLead(
  el: OsmElement,
  fallbackArea: string,
  fallbackCategory: string
): LeadRecord | null {
  const tags = el.tags ?? {};
  const name = tags.name || tags['name:en'];
  if (!name) return null;

  const rawCategory =
    tags['healthcare:speciality'] ||
    tags.healthcare ||
    tags.amenity ||
    tags.office ||
    tags.shop ||
    fallbackCategory;

  const category = rawCategory
    .replace(/[_;]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

  const area =
    tags['addr:suburb'] ||
    tags['addr:neighbourhood'] ||
    tags['addr:city'] ||
    fallbackArea;

  const addressParts = [
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'] || tags['addr:neighbourhood'],
    tags['addr:city'] || tags['addr:district'],
    tags['addr:state'],
    tags['addr:postcode'],
  ].filter(Boolean);

  const address = tags['addr:full'] || (addressParts.length > 0 ? addressParts.join(', ') : 'Not Found');
  const website = tags.website || tags['contact:website'] || tags.url || 'Not Found';
  const phone =
    tags.phone ||
    tags['contact:phone'] ||
    tags['contact:mobile'] ||
    tags.mobile ||
    'Not Found';
  const email = tags.email || tags['contact:email'] || 'Not Found';

  const osmUrl = `https://www.openstreetmap.org/${el.type}/${el.id}`;
  const citations: SourceCitation[] = [
    { url: osmUrl, title: `${name} (OpenStreetMap)`, sourceType: 'openstreetmap' },
  ];
  const cleanSite = cleanWebsiteUrl(website);
  if (cleanSite !== 'Not Found') {
    citations.unshift({ url: cleanSite, title: name, sourceType: 'website' });
  }

  const lat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
  const lng = typeof el.lon === 'number' ? el.lon : el.center?.lon;

  return sanitizeLeadInput(
    {
      name,
      category,
      area,
      website,
      phone,
      email,
      address,
      sourceUrl: osmUrl,
      citations,
      lat,
      lng,
    },
    makeId('lead'),
    osmUrl
  );
}

const OVERPASS_ENDPOINTS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

const overpassCache = new Map<string, { ts: number; elements: OsmElement[] }>();
const OVERPASS_CACHE_TTL_MS = 5 * 60 * 1000;

function computeBoundingBox(lat: number, lon: number, radiusMeters: number): string {
  const latDelta = radiusMeters / 111320;
  const lonDelta = radiusMeters / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const south = (lat - latDelta).toFixed(5);
  const west = (lon - lonDelta).toFixed(5);
  const north = (lat + latDelta).toFixed(5);
  const east = (lon + lonDelta).toFixed(5);
  return `${south},${west},${north},${east}`;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function runOverpassQuery(ql: string): Promise<OsmElement[]> {
  const cached = overpassCache.get(ql);
  if (cached && Date.now() - cached.ts < OVERPASS_CACHE_TTL_MS) {
    return cached.elements;
  }

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        body: `data=${encodeURIComponent(ql)}`,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'DeepLeadCollector/1.0',
        },
        signal: AbortSignal.timeout(14000),
      });
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('json')) continue;
      const data = (await res.json()) as { elements?: OsmElement[] };
      if (Array.isArray(data.elements)) {
        overpassCache.set(ql, { ts: Date.now(), elements: data.elements });
        return data.elements;
      }
    } catch {
      // Try next Overpass mirror
    }
  }
  return [];
}

const ALLOWED_POI_OSM_KEYS = new Set([
  'amenity',
  'healthcare',
  'office',
  'shop',
  'craft',
  'tourism',
  'leisure',
  'club',
]);

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_type?: 'N' | 'W' | 'R';
    osm_id?: number;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    street?: string;
    housenumber?: string;
    postcode?: string;
    district?: string;
    locality?: string;
    city?: string;
    state?: string;
  };
}

async function fetchOsmElementTags(
  osmType: 'node' | 'way' | 'relation',
  osmId: number
): Promise<OsmElement | null> {
  try {
    const res = await fetch(
      `https://api.openstreetmap.org/api/0.6/${osmType}/${osmId}.json`,
      {
        headers: {
          'User-Agent': 'DeepLeadCollector/1.0',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { elements?: OsmElement[] };
    return data.elements?.[0] ?? null;
  } catch {
    return null;
  }
}

async function discoverViaPhoton(params: {
  searchTerms: string[];
  focusCoords: { lat: number; lon: number };
  maxDistanceMeters: number;
  fallbackArea: string;
  fallbackCategory: string;
  strategy: OsmSearchStrategy;
}): Promise<LeadRecord[]> {
  const {
    searchTerms,
    focusCoords,
    maxDistanceMeters,
    fallbackArea,
    fallbackCategory,
    strategy,
  } = params;

  const allowedTagValues = new Set(
    strategy.tagFilters.flatMap((f) => f.values.map((v) => v.toLowerCase()))
  );

  const seenOsmKeys = new Set<string>();
  const matchedFeatures: Array<{
    osmType: 'node' | 'way' | 'relation';
    osmId: number;
    feature: PhotonFeature;
  }> = [];

  for (const term of searchTerms.slice(0, 4)) {
    try {
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(
        term
      )}&lat=${focusCoords.lat}&lon=${focusCoords.lon}&limit=25`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'DeepLeadCollector/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { features?: PhotonFeature[] };
      for (const f of data.features ?? []) {
        const props = f.properties;
        const coords = f.geometry?.coordinates;
        if (!props?.name || !props.osm_id || !props.osm_type || !coords) continue;

        const osmKey = (props.osm_key || '').toLowerCase();
        const osmVal = (props.osm_value || '').toLowerCase();
        if (!ALLOWED_POI_OSM_KEYS.has(osmKey)) continue;

        // Ensure POI matches entity strategy tag or keyword
        const nameLower = props.name.toLowerCase();
        const matchesStrategy =
          allowedTagValues.size === 0 ||
          allowedTagValues.has(osmVal) ||
          strategy.nameKeywords.some((kw) => nameLower.includes(kw));
        if (!matchesStrategy) continue;

        const dist = haversineMeters(
          focusCoords.lat,
          focusCoords.lon,
          coords[1],
          coords[0]
        );
        if (dist > maxDistanceMeters) continue;

        const osmType =
          props.osm_type === 'N'
            ? 'node'
            : props.osm_type === 'W'
              ? 'way'
              : 'relation';
        const dedupeKey = `${osmType}:${props.osm_id}`;
        if (!seenOsmKeys.has(dedupeKey)) {
          seenOsmKeys.add(dedupeKey);
          matchedFeatures.push({ osmType, osmId: props.osm_id, feature: f });
        }
      }
    } catch {
      // Continue remaining search terms
    }
  }

  // Enrich up to 20 Photon POIs via official OSM 0.6 API for phone/website/email/address tags
  const targets = matchedFeatures.slice(0, 20);
  const leads: LeadRecord[] = [];
  const batchSize = 4;

  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const resolved = await Promise.all(
      batch.map(async ({ osmType, osmId, feature }) => {
        const fullEl = await fetchOsmElementTags(osmType, osmId);
        const props = feature.properties!;
        const fallbackTags: Record<string, string> = {
          name: props.name || '',
          ...(props.osm_key && props.osm_value ? { [props.osm_key]: props.osm_value } : {}),
          ...(props.housenumber ? { 'addr:housenumber': props.housenumber } : {}),
          ...(props.street ? { 'addr:street': props.street } : {}),
          ...(props.locality || props.district
            ? { 'addr:suburb': props.locality || props.district || '' }
            : {}),
          ...(props.city ? { 'addr:city': props.city } : {}),
          ...(props.postcode ? { 'addr:postcode': props.postcode } : {}),
        };
        const coords = feature.geometry?.coordinates;
        const mergedEl: OsmElement = {
          type: osmType,
          id: osmId,
          ...(coords ? { lat: coords[1], lon: coords[0] } : {}),
          tags: {
            ...fallbackTags,
            ...(fullEl?.tags ?? {}),
          },
        };
        return mapOsmElementToLead(mergedEl, fallbackArea, fallbackCategory);
      })
    );
    for (const lead of resolved) {
      if (lead) leads.push(lead);
    }
  }

  return leads;
}

function elementMatchesKeywords(el: OsmElement, keywords: string[]): boolean {
  if (keywords.length === 0) return true;
  const tags = el.tags ?? {};
  const haystack = [
    tags.name,
    tags['name:en'],
    tags['healthcare:speciality'],
    tags.healthcare,
    tags.amenity,
    tags.office,
    tags.description,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return keywords.some((kw) => haystack.includes(kw.toLowerCase()));
}

export async function discoverLeadsFromPublicMaps(params: {
  subQuery: SubQueryItem;
  entityType: string;
  targetGeography: string;
  coordinates?: { latitude: number; longitude: number };
  strategy: OsmSearchStrategy;
}): Promise<LeadRecord[]> {
  const { subQuery, entityType, targetGeography, coordinates, strategy } = params;

  const localityCoords = await geocodeLocality(`${subQuery.focusLabel} ${targetGeography}`);
  const focusCoords =
    localityCoords ||
    (coordinates ? { lat: coordinates.latitude, lon: coordinates.longitude } : null) ||
    (await geocodeLocality(targetGeography));

  if (!focusCoords) {
    return [];
  }

  const { strategy: refinedStrategy, radiusMeters } = refineStrategyForSubQuery(
    strategy,
    subQuery,
    Boolean(localityCoords)
  );

  // 1. Tag-indexed Overpass bbox sweep (NO slow name regex in Overpass; keyword filtering runs in JS)
  const bbox = computeBoundingBox(focusCoords.lat, focusCoords.lon, radiusMeters);
  const clauses: string[] = [];

  for (const filter of strategy.tagFilters.slice(0, 3)) {
    const safeKey = filter.key.replace(/[^a-zA-Z0-9_:]/g, '');
    const regexVals = filter.values
      .map((v) => v.replace(/[^a-zA-Z0-9_ -]/g, ''))
      .filter(Boolean)
      .join('|');
    if (safeKey && regexVals) {
      clauses.push(`node["${safeKey}"~"^(${regexVals})$"];`);
      clauses.push(`way["${safeKey}"~"^(${regexVals})$"];`);
    }
  }

  let overpassLeads: LeadRecord[] = [];
  if (clauses.length > 0) {
    const ql = `[out:json][timeout:10][bbox:${bbox}];(${clauses.join('')});out center 100;`;
    const elements = await runOverpassQuery(ql);
    const refinedTagValues = new Set(
      refinedStrategy.tagFilters.flatMap((f) => f.values.map((v) => v.toLowerCase()))
    );

    for (const el of elements) {
      const tags = el.tags ?? {};
      const tagVals = [
        tags.amenity,
        tags.healthcare,
        tags['healthcare:speciality'],
        tags.office,
        tags.shop,
      ]
        .filter(Boolean)
        .map((v) => v.toLowerCase());

      const matchesRefinedTag =
        refinedStrategy.tagFilters.length === 0 ||
        tagVals.some((v) => refinedTagValues.has(v));
      const matchesRefinedKeyword =
        refinedStrategy.nameKeywords.length > 0 &&
        elementMatchesKeywords(el, refinedStrategy.nameKeywords);

      // Keep if distinct locality OR matches refined specialty tag/keywords
      if (Boolean(localityCoords) || matchesRefinedTag || matchesRefinedKeyword) {
        const lead = mapOsmElementToLead(el, subQuery.focusLabel, entityType);
        if (lead) overpassLeads.push(lead);
      }
    }
  }

  // 2. Supplement with Photon + OSM 0.6 REST API search for the sub-query
  const areaPart = localityCoords ? subQuery.focusLabel : '';
  const keywordTerms = refinedStrategy.nameKeywords
    .slice(0, 3)
    .map((kw) => `${kw} ${areaPart} ${targetGeography}`.replace(/\s+/g, ' ').trim());
  const photonTerms = Array.from(
    new Set([
      subQuery.query,
      ...keywordTerms,
      ...(keywordTerms.length === 0
        ? [`${entityType} ${areaPart} ${targetGeography}`.replace(/\s+/g, ' ').trim()]
        : []),
    ])
  );

  const photonLeads = await discoverViaPhoton({
    searchTerms: photonTerms,
    focusCoords,
    maxDistanceMeters: Math.max(radiusMeters + 2500, 6500),
    fallbackArea: subQuery.focusLabel,
    fallbackCategory: entityType,
    strategy: refinedStrategy,
  });

  return [...overpassLeads, ...photonLeads];
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractContactsFromHtml(html: string, baseUrl: string): {
  emails: string;
  phones: string;
  contactPageUrl?: string;
  visibleText: string;
} {
  const mailtoMatches = Array.from(
    html.matchAll(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi)
  ).map((m) => m[1]);

  const telMatches = Array.from(
    html.matchAll(/tel:([+\d\s().-]{7,20})/gi)
  ).map((m) => m[1]);

  const visibleText = stripHtmlToText(html);

  const textEmails =
    visibleText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];

  // Match only strongly formatted phone numbers in free text to avoid year ranges (e.g. 2024-2025)
  const rawTextPhones = [
    ...(visibleText.match(/\+\d{1,3}[\s-]?(?:\(?\d{2,5}\)?[\s-]?)\d{3,5}[\s-]?\d{3,6}/g) ?? []),
    ...(visibleText.match(/(?:^|[\s:;,(])0\d{2,4}[\s-]?\d{6,8}(?=$|[\s.,;)])/g) ?? []),
    ...(visibleText.match(/(?:^|[\s:;,(])[6-9]\d{4}[\s-]?\d{5}(?=$|[\s.,;)])/g) ?? []),
    ...(visibleText.match(/(?:tel|phone|call|mob|helpline)[:.\s]*(\+?[\d\s().-]{8,18})/gi) ?? []).map(
      (m) => m.replace(/^(?:tel|phone|call|mob|helpline)[:.\s]*/i, '')
    ),
  ].filter((candidate) => !/^(?:19|20)\d{2}\s*[-–]\s*(?:19|20)\d{2}$/.test(candidate.trim()));

  const emails = validateAndExtractEmails([...mailtoMatches, ...textEmails].join(', '));
  const phones = cleanPhoneNumbers([...telMatches, ...rawTextPhones.slice(0, 8)].join(', '));

  let contactPageUrl: string | undefined;
  const linkMatches = Array.from(
    html.matchAll(/href=["']([^"']*(?:contact|reach-us|get-in-touch|appointments)[^"']*)["']/gi)
  );
  for (const m of linkMatches) {
    try {
      const resolved = new URL(m[1], baseUrl).toString();
      if (/^https?:\/\//i.test(resolved) && resolved !== baseUrl) {
        contactPageUrl = resolved;
        break;
      }
    } catch {
      // Ignore invalid relative URL
    }
  }

  return { emails, phones, contactPageUrl, visibleText };
}

export async function enrichLeadFromWebsite(
  lead: LeadRecord,
  ai?: GoogleGenAI
): Promise<LeadRecord> {
  if (lead.website === 'Not Found') {
    return { ...lead, enriched: true };
  }

  const fetchHtml = async (url: string): Promise<string> => {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; DeepLeadCollector/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) return '';
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('text/html') && !ct.includes('application/xhtml')) return '';
      return await res.text();
    } catch {
      return '';
    }
  };

  const homeHtml = await fetchHtml(lead.website);
  if (!homeHtml) {
    return { ...lead, enriched: true };
  }

  const homeParsed = extractContactsFromHtml(homeHtml, lead.website);
  let combinedEmails = homeParsed.emails;
  let combinedPhones = homeParsed.phones;
  let combinedText = homeParsed.visibleText.slice(0, 5000);
  let bestSource = lead.sourceUrl !== 'Not Found' ? lead.sourceUrl : lead.website;

  if (
    (combinedEmails === 'Not Found' || combinedPhones === 'Not Found') &&
    homeParsed.contactPageUrl
  ) {
    const contactHtml = await fetchHtml(homeParsed.contactPageUrl);
    if (contactHtml) {
      const contactParsed = extractContactsFromHtml(contactHtml, homeParsed.contactPageUrl);
      if (combinedEmails === 'Not Found' && contactParsed.emails !== 'Not Found') {
        combinedEmails = contactParsed.emails;
        bestSource = homeParsed.contactPageUrl;
      }
      if (combinedPhones === 'Not Found' && contactParsed.phones !== 'Not Found') {
        combinedPhones = contactParsed.phones;
        bestSource = homeParsed.contactPageUrl;
      }
      combinedText = `${contactParsed.visibleText.slice(0, 4500)}\n${combinedText.slice(0, 2000)}`;
    }
  }

  let extractedAddress = lead.address;
  if (ai && (combinedEmails === 'Not Found' || combinedPhones === 'Not Found' || extractedAddress === 'Not Found')) {
    try {
      const parseRes = await ai.interactions.create(
        {
          model: 'gemini-helium',
          store: false,
          generation_config: { thinking_level: 'low' },
          system_instruction:
            'Extract ONLY explicitly written email addresses, phone numbers, and street address from the website text below. Never invent or guess. Return "Not Found" when missing.',
          input: `Organization: ${lead.name}\nWebsite Text:\n${combinedText.slice(0, 5500)}`,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                phone: { type: 'string' },
                email: { type: 'string' },
                address: { type: 'string' },
              },
              required: ['phone', 'email', 'address'],
            },
          },
        },
        { maxRetries: 0 }
      );
      const parsed = JSON.parse(parseRes.output_text?.trim() || '{}') as {
        phone?: string;
        email?: string;
        address?: string;
      };
      if (combinedPhones === 'Not Found') {
        combinedPhones = cleanPhoneNumbers(parsed.phone);
      }
      if (combinedEmails === 'Not Found') {
        combinedEmails = validateAndExtractEmails(parsed.email);
      }
      if (extractedAddress === 'Not Found') {
        extractedAddress = cleanText(parsed.address, 'Not Found');
      }
    } catch {
      // Keep regex-extracted values
    }
  }

  const nextPhone = lead.phone !== 'Not Found' ? lead.phone : combinedPhones;
  const nextEmail = lead.email !== 'Not Found' ? lead.email : combinedEmails;
  const nextAddress = lead.address !== 'Not Found' ? lead.address : extractedAddress;

  const citationMap = new Map<string, SourceCitation>();
  for (const c of lead.citations ?? []) {
    citationMap.set(c.url, c);
  }
  if (homeParsed.contactPageUrl && !citationMap.has(homeParsed.contactPageUrl)) {
    citationMap.set(homeParsed.contactPageUrl, {
      url: homeParsed.contactPageUrl,
      title: `${lead.name} Contact Page`,
      sourceType: 'website',
    });
  }

  const verificationStatus = computeVerificationStatus({
    phone: nextPhone,
    email: nextEmail,
    website: lead.website,
    address: nextAddress,
    sourceUrl: bestSource,
  });

  return {
    ...lead,
    phone: nextPhone,
    email: nextEmail,
    address: nextAddress,
    sourceUrl: bestSource,
    citations: Array.from(citationMap.values()),
    verificationStatus,
    enriched: true,
  };
}
