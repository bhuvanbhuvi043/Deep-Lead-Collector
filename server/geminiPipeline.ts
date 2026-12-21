import { GoogleGenAI } from '@google/genai';
import type {
  ActivityLogEntry,
  DepthMode,
  LeadRecord,
  PipelineStage,
  QueryPlan,
  RequiredField,
  ResearchJob,
  SourceCitation,
  SubQueryItem,
} from '../src/types/lead.ts';
import {
  cleanPhoneNumbers,
  cleanText,
  cleanWebsiteUrl,
  computeJobStats,
  computeVerificationStatus,
  deduplicateAndMergeLeads,
  needsContactEnrichment,
  sanitizeLeadInput,
  validateAndExtractEmails,
} from '../src/utils/leadProcessing.ts';
import {
  discoverLeadsFromPublicMaps,
  enrichLeadFromWebsite,
  geocodeLocality,
  inferOsmSearchStrategy,
  type OsmSearchStrategy,
} from './publicDiscovery.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is missing or unconfigured. Please set a valid Gemini API key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

async function withRetry<T>(
  fn: (modelIndex: number) => Promise<T>,
  onRetry?: (attempt: number, errorMsg: string) => void,
  maxAttempts = 2
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn(attempt - 1);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isNonRetryable =
        msg.includes('API_KEY_INVALID') ||
        msg.includes('PERMISSION_DENIED') ||
        msg.includes('exceeded your current quota') ||
        msg.includes('403') ||
        msg.includes('401');
      if (isNonRetryable || attempt === maxAttempts) {
        throw err;
      }
      const delayMs = 1000 * attempt;
      onRetry?.(attempt, msg);
      await sleep(delayMs);
    }
  }
  throw lastError;
}

function extractCitationsFromInteraction(interaction: {
  steps?: Array<Record<string, unknown>>;
}): {
  citations: SourceCitation[];
  mapsPlacesText: string;
} {
  const byUrl = new Map<string, SourceCitation>();
  const placeLines: string[] = [];

  for (const step of interaction.steps ?? []) {
    if (step.type === 'google_maps_result') {
      const results = (step.result as Array<{ places?: Array<Record<string, unknown>> }>) ?? [];
      for (const res of results) {
        for (const place of res.places ?? []) {
          const url = typeof place.url === 'string' ? place.url : '';
          const name = typeof place.name === 'string' ? place.name : '';
          if (url) {
            if (!byUrl.has(url)) {
              byUrl.set(url, {
                url,
                title: name || 'Google Maps Place',
                sourceType: 'google_maps',
              });
            }
            placeLines.push(`- Place: ${name || 'Unknown'} | Maps URL: ${url}`);
          }
        }
      }
    } else if (step.type === 'model_output') {
      const content = (step.content as Array<Record<string, unknown>>) ?? [];
      for (const block of content) {
        if (block.type === 'text') {
          const annotations = (block.annotations as Array<Record<string, unknown>>) ?? [];
          for (const ann of annotations) {
            const url = typeof ann.url === 'string' ? ann.url : '';
            if (!url) continue;
            if (ann.type === 'place_citation' && !byUrl.has(url)) {
              const name = typeof ann.name === 'string' ? ann.name : 'Google Maps Place';
              byUrl.set(url, { url, title: name, sourceType: 'google_maps' });
            } else if (ann.type === 'url_citation' && !byUrl.has(url)) {
              const title = typeof ann.title === 'string' ? ann.title : 'Web Source';
              byUrl.set(url, { url, title, sourceType: 'google_search' });
            }
          }
        }
      }
    }
  }

  return {
    citations: Array.from(byUrl.values()),
    mapsPlacesText: placeLines.join('\n'),
  };
}

function getSubQueryTargetCount(depth: DepthMode): { min: number; max: number } {
  if (depth === 'quick') return { min: 3, max: 5 };
  if (depth === 'deep') return { min: 8, max: 12 };
  return { min: 15, max: 20 };
}

async function buildFallbackQueryPlan(query: string, depth: DepthMode): Promise<QueryPlan> {
  const { max } = getSubQueryTargetCount(depth);
  const cleaned = query.replace(/\s+/g, ' ').trim();
  const inMatch = cleaned.match(/\b(?:in|near|around|across)\s+(.+)$/i);
  const targetGeography = inMatch?.[1]?.trim() || 'Target Region';
  const baseTopic = (inMatch ? cleaned.slice(0, inMatch.index).trim() : cleaned)
    .replace(/^(all|list of|find|get)\s+/i, '')
    .trim() || 'Businesses';

  const isDoctors = /\b(doctor|doctors|clinic|clinics|hospital|physician|dentist|medical)\b/i.test(baseTopic);
  const subQueries = isDoctors
    ? [
        { query: `general physicians and clinics in ${targetGeography}`, focusLabel: 'General Physicians' },
        { query: `dentists and dental clinics in ${targetGeography}`, focusLabel: 'Dental Clinics' },
        { query: `pediatricians and child specialists in ${targetGeography}`, focusLabel: 'Pediatricians' },
        { query: `cardiologists and heart clinics in ${targetGeography}`, focusLabel: 'Cardiologists' },
        { query: `dermatologists and skin clinics in ${targetGeography}`, focusLabel: 'Dermatologists' },
        { query: `orthopedic doctors and clinics in ${targetGeography}`, focusLabel: 'Orthopedics' },
        { query: `gynecologists and maternity clinics in ${targetGeography}`, focusLabel: 'Gynecology' },
        { query: `ent specialists and eye clinics in ${targetGeography}`, focusLabel: 'ENT & Eye' },
      ].slice(0, max)
    : [
        { query: cleaned, focusLabel: 'Primary Directory Sweep' },
        { query: `top ${baseTopic} in ${targetGeography}`, focusLabel: 'Top Rated' },
        { query: `${baseTopic} offices in ${targetGeography}`, focusLabel: 'Offices & Branches' },
        { query: `best ${baseTopic} in ${targetGeography}`, focusLabel: 'Established Listings' },
      ].slice(0, max);

  const geo = await geocodeLocality(targetGeography).catch(() => null);

  return {
    entityType: baseTopic,
    targetGeography,
    coordinates: geo ? { latitude: geo.lat, longitude: geo.lon } : undefined,
    reasoningSummary: `Split "${cleaned}" into ${subQueries.length} targeted map & directory sub-queries for ${targetGeography}.`,
    subQueries,
  };
}

export async function planSubQueries(
  query: string,
  depth: DepthMode,
  onLog?: (level: ActivityLogEntry['level'], msg: string, detail?: string) => void
): Promise<QueryPlan> {
  const { min, max } = getSubQueryTargetCount(depth);
  const planningModels = ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const;

  let ai: GoogleGenAI | null = null;
  try {
    ai = getAiClient();
  } catch (err) {
    onLog?.(
      'warning',
      'Gemini planning unavailable — using local query decomposition.',
      err instanceof Error ? err.message : String(err)
    );
    return buildFallbackQueryPlan(query, depth);
  }

  let interactionOutput = '';
  try {
    const interaction = await withRetry(
      (attemptIdx) => {
        const model = planningModels[Math.min(attemptIdx, planningModels.length - 1)];
        return ai!.interactions.create({
          model,
          store: false,
          generation_config: {
            thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'medium',
          },
          system_instruction:
            'You are an autonomous lead-research strategist. Decompose broad directory or lead queries into non-overlapping, high-yield local search sub-queries so grounded web and map lookups return comprehensive coverage instead of only 10-15 generic results.',
          input: `Analyze this user lead research query: "${query}"

Depth mode: "${depth}" -> generate between ${min} and ${max} targeted sub-queries.

Rules:
1. Identify the entityType (e.g., Overseas Education Consultancies, Doctors / Medical Clinics, Digital Marketing Agencies).
2. Identify the targetGeography (city, region, or country) and approximate center latitude/longitude if it is a recognizable city/region.
3. Split the query into ${min} to ${max} specific sub-queries by:
   - Major neighborhoods / localities / commercial corridors of the target city (e.g., for Chennai: Anna Nagar, T. Nagar, Adyar, Nungambakkam, Velachery, OMR, Guindy, Mylapore, Porur, Tambaram, Kilpauk, Alwarpet, Kodambakkam, Chromepet, Vadapalani, etc.)
   - AND/OR distinct sub-categories / specialties (e.g., for doctors: General Physicians, Cardiologists, Dermatologists, Dentists, Pediatricians, Orthopedics, Gynecologists, ENT, Ophthalmologists, Neurologists).
4. Each sub-query must be phrased cleanly for Google Maps & Google Search discovery (e.g., "overseas education consultants in Anna Nagar Chennai").
5. Provide a concise 1-2 sentence reasoningSummary explaining the expansion strategy.`,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                entityType: { type: 'string' },
                targetGeography: { type: 'string' },
                latitude: { type: 'number' },
                longitude: { type: 'number' },
                reasoningSummary: { type: 'string' },
                subQueries: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      query: { type: 'string' },
                      focusLabel: { type: 'string' },
                    },
                    required: ['query', 'focusLabel'],
                  },
                },
              },
              required: ['entityType', 'targetGeography', 'reasoningSummary', 'subQueries'],
            },
          },
        }, { maxRetries: 0 });
      },
      (attempt, errMsg) => {
        const nextModel = planningModels[Math.min(attempt, planningModels.length - 1)];
        onLog?.('warning', `Stage 1 retrying with ${nextModel}...`, errMsg);
      },
      planningModels.length
    );
    interactionOutput = interaction.output_text?.trim() || '{}';
  } catch (err) {
    onLog?.(
      'warning',
      'Gemini planner hit temporary rate/availability limit — using structured query decomposition.',
      err instanceof Error ? err.message : String(err)
    );
    return buildFallbackQueryPlan(query, depth);
  }

  const parsed = JSON.parse(interactionOutput) as {
    entityType?: string;
    targetGeography?: string;
    latitude?: number;
    longitude?: number;
    reasoningSummary?: string;
    subQueries?: Array<{ query: string; focusLabel: string }>;
  };

  const subQueries = (parsed.subQueries ?? [])
    .filter((item) => item?.query && item.query.trim().length > 2)
    .slice(0, max);

  if (subQueries.length === 0) {
    subQueries.push({ query, focusLabel: 'Primary Query' });
  }

  let coordinates =
    typeof parsed.latitude === 'number' &&
    typeof parsed.longitude === 'number' &&
    Number.isFinite(parsed.latitude) &&
    Number.isFinite(parsed.longitude)
      ? { latitude: parsed.latitude, longitude: parsed.longitude }
      : undefined;

  if (!coordinates && parsed.targetGeography) {
    const geo = await geocodeLocality(parsed.targetGeography).catch(() => null);
    if (geo) {
      coordinates = { latitude: geo.lat, longitude: geo.lon };
    }
  }

  return {
    entityType: parsed.entityType || 'Organizations / Leads',
    targetGeography: parsed.targetGeography || 'Target Region',
    coordinates,
    reasoningSummary:
      parsed.reasoningSummary ||
      `Expanded query into ${subQueries.length} targeted locality and category sweeps.`,
    subQueries,
  };
}

interface RawExtractedEntity {
  name?: string;
  category?: string;
  area?: string;
  website?: string;
  phone?: string;
  email?: string;
  address?: string;
  sourceUrl?: string;
}

async function discoverSingleSubQuery(
  subQuery: SubQueryItem,
  entityType: string,
  targetGeography: string,
  coordinates?: { latitude: number; longitude: number },
  onLog?: (level: ActivityLogEntry['level'], msg: string, detail?: string) => void
): Promise<LeadRecord[]> {
  const ai = getAiClient();

  let mapsError = '';
  const mapsRes = await withRetry(
    () =>
      ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        generation_config: {
          thinking_level: 'low',
        },
        tools: [
          {
            type: 'google_maps',
            ...(coordinates
              ? { latitude: coordinates.latitude, longitude: coordinates.longitude }
              : {}),
          },
        ],
        input: `Find real verified listings for: ${subQuery.query}.
List as many real matching ${entityType} in ${subQuery.focusLabel}, ${targetGeography} as you find on Google Maps.
For each listing, include its exact name, specialty/category, neighborhood/area, full street address, phone number (only if explicitly shown), website (only if explicitly shown), and Google Maps link. Do not invent any missing contact details.`,
      }, { maxRetries: 0 }),
    (attempt, errMsg) =>
      onLog?.('warning', `Maps lookup retry (${attempt}) for "${subQuery.focusLabel}"`, errMsg)
  ).catch((err) => {
    mapsError = err instanceof Error ? err.message : String(err);
    onLog?.('warning', `Google Maps lookup skipped for "${subQuery.focusLabel}"`, mapsError);
    return null;
  });

  await sleep(250);

  let searchError = '';
  const searchModels = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;
  const searchRes = await withRetry(
    (attemptIdx) => {
      const model = searchModels[Math.min(attemptIdx, searchModels.length - 1)];
      return ai.interactions.create({
        model,
        store: false,
        generation_config: {
          thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low',
        },
        tools: [{ type: 'google_search' }],
        input: `Search verified web directories, official websites, and contact pages for: ${subQuery.query}.
List real ${entityType} located in or serving ${subQuery.focusLabel}, ${targetGeography}.
For each entity, extract ONLY facts explicitly found in search results: exact business/person name, category/specialty, area/locality, official website URL, phone number(s), email address(es), and full street address. Do NOT guess or fabricate any missing phone, email, or website.`,
      }, { maxRetries: 0 });
    },
    (attempt, errMsg) =>
      onLog?.('warning', `Search lookup retry (${attempt}) for "${subQuery.focusLabel}"`, errMsg)
  ).catch((err) => {
    searchError = err instanceof Error ? err.message : String(err);
    onLog?.('warning', `Google Search lookup skipped for "${subQuery.focusLabel}"`, searchError);
    return null;
  });

  if (!mapsRes && !searchRes) {
    const combinedErr = `${mapsError} ${searchError}`;
    if (
      combinedErr.includes('429') ||
      combinedErr.includes('exceeded your current quota') ||
      combinedErr.includes('RESOURCE_EXHAUSTED')
    ) {
      throw new Error(
        'QUOTA_EXCEEDED: Google Search & Maps Grounding quota exceeded (429). Open Settings > Secrets in AI Studio to select a billing-enabled Gemini API key with active grounding quota, then try again.'
      );
    }
    throw new Error(`Both Google Maps and Google Search failed for "${subQuery.query}".`);
  }

  const mapsExtracted = mapsRes
    ? extractCitationsFromInteraction(mapsRes as unknown as { steps?: Array<Record<string, unknown>> })
    : { citations: [], mapsPlacesText: '' };

  const searchExtracted = searchRes
    ? extractCitationsFromInteraction(searchRes as unknown as { steps?: Array<Record<string, unknown>> })
    : { citations: [], mapsPlacesText: '' };

  const allCitations = [
    ...mapsExtracted.citations,
    ...searchExtracted.citations,
  ];

  const citationListText = allCitations
    .slice(0, 40)
    .map((c, idx) => `[${idx + 1}] (${c.sourceType}) ${c.title || 'Source'}: ${c.url}`)
    .join('\n');

  const combinedGroundedContext = [
    mapsRes?.output_text ? `=== GOOGLE MAPS GROUNDED OUTPUT ===\n${mapsRes.output_text}` : '',
    mapsExtracted.mapsPlacesText
      ? `=== GOOGLE MAPS PLACE ENTITIES ===\n${mapsExtracted.mapsPlacesText}`
      : '',
    searchRes?.output_text ? `=== GOOGLE SEARCH GROUNDED OUTPUT ===\n${searchRes.output_text}` : '',
    citationListText ? `=== VERIFIED SOURCE CITATIONS ===\n${citationListText}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  if (!combinedGroundedContext.trim()) {
    return [];
  }

  const extractionModels = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;
  const extraction = await withRetry(
    (attemptIdx) => {
      const model = extractionModels[Math.min(attemptIdx, extractionModels.length - 1)];
      return ai.interactions.create({
        model,
        store: false,
        generation_config: {
          thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low',
        },
        system_instruction:
          'You are a strict data extraction parser. Extract structured records ONLY from the provided grounded search and maps text. Never invent, extrapolate, or guess any phone number, email ID, website, or address. If a field is not explicitly present in the provided text, set it to "Not Found".',
        input: `Extract every distinct real entity matching "${subQuery.query}" from the grounded results below.

Rules:
- Keep every real entity found across both Google Maps and Google Search results.
- Set missing fields strictly to "Not Found".
- For sourceUrl, choose the most relevant URL from VERIFIED SOURCE CITATIONS (or the Maps Place URL / official website explicitly listed in the grounded text).
- Do NOT include generic listicle titles as entities (only real businesses, clinics, doctors, institutes, or organizations).

${combinedGroundedContext}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              entities: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    category: { type: 'string' },
                    area: { type: 'string' },
                    website: { type: 'string' },
                    phone: { type: 'string' },
                    email: { type: 'string' },
                    address: { type: 'string' },
                    sourceUrl: { type: 'string' },
                  },
                  required: [
                    'name',
                    'category',
                    'area',
                    'website',
                    'phone',
                    'email',
                    'address',
                    'sourceUrl',
                  ],
                },
              },
            },
            required: ['entities'],
          },
        },
      });
    },
    (attempt, errMsg) =>
      onLog?.('warning', `Extraction retry (${attempt}) for "${subQuery.focusLabel}"`, errMsg)
  );

  const parsed = JSON.parse(extraction.output_text?.trim() || '{}') as {
    entities?: RawExtractedEntity[];
  };

  const fallbackCitation = allCitations[0]?.url || 'Not Found';
  const leads: LeadRecord[] = [];

  for (const raw of parsed.entities ?? []) {
    const sanitized = sanitizeLeadInput(
      {
        ...raw,
        citations: allCitations.slice(0, 6),
      },
      makeId('lead'),
      fallbackCitation
    );
    if (sanitized) {
      leads.push(sanitized);
    }
  }

  return leads;
}

export async function enrichSingleLeadWithSearch(
  lead: LeadRecord,
  targetGeography: string
): Promise<LeadRecord> {
  const ai = getAiClient();
  const cityHint =
    lead.area !== 'Not Found'
      ? `${lead.area} ${targetGeography}`
      : targetGeography;

  const searchModels = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;
  let searchRes;
  try {
    searchRes = await withRetry((attemptIdx) => {
      const model = searchModels[Math.min(attemptIdx, searchModels.length - 1)];
      return ai.interactions.create({
        model,
        store: false,
        generation_config: {
          thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low',
        },
        tools: [{ type: 'google_search' }],
        input: `Find official public contact details for "${lead.name}" in "${cityHint}".
Search query focus: "${lead.name}" "${cityHint}" official website email contact phone address.
Report ONLY verified phone numbers, email addresses, official website URL, and full street address explicitly found in search results. Do NOT guess or fabricate any contact detail.`,
      }, { maxRetries: 0 });
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isQuotaErr =
      msg.includes('429') ||
      msg.includes('exceeded your current quota') ||
      msg.includes('RESOURCE_EXHAUSTED');
    if (isQuotaErr && lead.website !== 'Not Found') {
      return enrichLeadFromWebsite(lead, ai);
    }
    if (isQuotaErr) {
      throw new Error(
        'Google Search Grounding quota exceeded (429) and this record has no official website URL to scan directly.'
      );
    }
    throw err;
  }

  const { citations } = extractCitationsFromInteraction(
    searchRes as unknown as { steps?: Array<Record<string, unknown>> }
  );

  const outputText = searchRes.output_text || '';
  if (!outputText.trim()) {
    return { ...lead, enriched: true };
  }

  const citationText = citations
    .slice(0, 12)
    .map((c, idx) => `[${idx + 1}] ${c.title || 'Source'}: ${c.url}`)
    .join('\n');

  const parseModels = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;
  const parseRes = await withRetry((attemptIdx) => {
    const model = parseModels[Math.min(attemptIdx, parseModels.length - 1)];
    return ai.interactions.create({
      model,
      store: false,
      generation_config: { thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
      system_instruction:
        'Extract only explicitly verified contact fields from the search text below. Never invent or infer an email address, phone number, or website. Return "Not Found" when absent.',
      input: `Entity: "${lead.name}" (${cityHint})
Search Results:
${outputText}

Citations:
${citationText}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            website: { type: 'string' },
            phone: { type: 'string' },
            email: { type: 'string' },
            address: { type: 'string' },
            sourceUrl: { type: 'string' },
          },
          required: ['website', 'phone', 'email', 'address', 'sourceUrl'],
        },
      },
    });
  });

  const parsed = JSON.parse(parseRes.output_text?.trim() || '{}') as {
    website?: string;
    phone?: string;
    email?: string;
    address?: string;
    sourceUrl?: string;
  };

  const nextWebsite =
    lead.website !== 'Not Found'
      ? lead.website
      : cleanWebsiteUrl(parsed.website);
  const nextPhone =
    lead.phone !== 'Not Found'
      ? lead.phone
      : cleanPhoneNumbers(parsed.phone);
  const nextEmail =
    lead.email !== 'Not Found'
      ? lead.email
      : validateAndExtractEmails(parsed.email);
  const nextAddress =
    lead.address !== 'Not Found'
      ? lead.address
      : cleanText(parsed.address, 'Not Found');
  const nextSource =
    lead.sourceUrl !== 'Not Found'
      ? lead.sourceUrl
      : cleanWebsiteUrl(parsed.sourceUrl) !== 'Not Found'
        ? cleanWebsiteUrl(parsed.sourceUrl)
        : citations[0]?.url || 'Not Found';

  const citationMap = new Map<string, SourceCitation>();
  for (const c of [...(lead.citations ?? []), ...citations]) {
    if (c?.url && !citationMap.has(c.url)) {
      citationMap.set(c.url, c);
    }
  }

  const verificationStatus = computeVerificationStatus({
    phone: nextPhone,
    email: nextEmail,
    website: nextWebsite,
    address: nextAddress,
    sourceUrl: nextSource,
  });

  return {
    ...lead,
    website: nextWebsite,
    phone: nextPhone,
    email: nextEmail,
    address: nextAddress,
    sourceUrl: nextSource,
    citations: Array.from(citationMap.values()),
    verificationStatus,
    enriched: true,
  };
}

export async function enrichLeadsBatchFromWebsites(
  leads: LeadRecord[]
): Promise<LeadRecord[]> {
  let optionalAi: GoogleGenAI | undefined;
  try {
    optionalAi = getAiClient();
  } catch {
    optionalAi = undefined;
  }

  const bounded = leads.slice(0, 10);
  const results: LeadRecord[] = [];
  const concurrency = 3;

  for (let i = 0; i < bounded.length; i += concurrency) {
    const chunk = bounded.slice(i, i + concurrency);
    const enrichedChunk = await Promise.all(
      chunk.map((lead) => enrichLeadFromWebsite(lead, optionalAi).catch(() => ({ ...lead, enriched: true })))
    );
    results.push(...enrichedChunk);
  }

  return results;
}

export interface JobControlHandle {
  job: ResearchJob;
  isPaused: boolean;
  isStopped: boolean;
  listeners: Set<(job: ResearchJob) => void>;
}

const activeJobs = new Map<string, JobControlHandle>();

export function getJobHandle(jobId: string): JobControlHandle | undefined {
  return activeJobs.get(jobId);
}

function emitJobUpdate(handle: JobControlHandle): void {
  handle.job.updatedAt = new Date().toISOString();
  handle.job.stats = computeJobStats(
    handle.job.leads,
    handle.job.subQueries.filter(
      (sq) => sq.status === 'completed' || sq.status === 'failed'
    ).length,
    handle.job.subQueries.length,
    handle.job.stats.duplicatesSkipped
  );
  for (const listener of handle.listeners) {
    listener(handle.job);
  }
}

function appendLog(
  handle: JobControlHandle,
  stage: PipelineStage,
  level: ActivityLogEntry['level'],
  message: string,
  detail?: string
): void {
  handle.job.logs.push({
    id: makeId('log'),
    timestamp: new Date().toISOString(),
    stage,
    level,
    message,
    detail,
  });
  if (handle.job.logs.length > 250) {
    handle.job.logs = handle.job.logs.slice(-250);
  }
  emitJobUpdate(handle);
}

async function waitWhilePaused(handle: JobControlHandle): Promise<'continue' | 'stop'> {
  while (handle.isPaused && !handle.isStopped) {
    await sleep(300);
  }
  return handle.isStopped ? 'stop' : 'continue';
}

export function createAndStartResearchJob(params: {
  query: string;
  depth: DepthMode;
  requiredFields: RequiredField[];
}): ResearchJob {
  const now = new Date().toISOString();
  const job: ResearchJob = {
    id: makeId('job'),
    query: params.query.trim(),
    depth: params.depth,
    requiredFields: params.requiredFields,
    status: 'planning',
    currentStage: 1,
    createdAt: now,
    updatedAt: now,
    subQueries: [],
    leads: [],
    logs: [],
    stats: {
      totalUnique: 0,
      phonesCollected: 0,
      emailsCollected: 0,
      websitesCollected: 0,
      subQueriesCompleted: 0,
      subQueriesTotal: 0,
      duplicatesSkipped: 0,
    },
  };

  const handle: JobControlHandle = {
    job,
    isPaused: false,
    isStopped: false,
    listeners: new Set(),
  };

  activeJobs.set(job.id, handle);

  // Run pipeline asynchronously
  runResearchPipeline(handle).catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    handle.job.status = 'error';
    handle.job.errorMessage = msg;
    appendLog(handle, handle.job.currentStage, 'error', 'Research pipeline failed', msg);
  });

  return job;
}

async function runResearchPipeline(handle: JobControlHandle): Promise<void> {
  const { job } = handle;

  // STAGE 1: Deep Query Planning
  job.status = 'planning';
  job.currentStage = 1;
  appendLog(
    handle,
    1,
    'info',
    `Stage 1: Analyzing "${job.query}" with deep reasoning (${job.depth} mode)...`
  );

  const plan = await planSubQueries(job.query, job.depth, (level, msg, detail) =>
    appendLog(handle, 1, level, msg, detail)
  );
  job.entityType = plan.entityType;
  job.targetGeography = plan.targetGeography;
  job.coordinates = plan.coordinates;
  job.reasoningSummary = plan.reasoningSummary;
  job.subQueries = plan.subQueries.map((sq, idx) => ({
    id: `sq-${idx + 1}`,
    query: sq.query,
    focusLabel: sq.focusLabel,
    status: 'pending',
    resultsCount: 0,
    duplicatesSkipped: 0,
  }));

  appendLog(
    handle,
    1,
    'success',
    `Planned ${job.subQueries.length} targeted sub-queries for ${plan.entityType} in ${plan.targetGeography}.`,
    plan.reasoningSummary
  );

  if ((await waitWhilePaused(handle)) === 'stop') {
    await finalizeJob(handle, 'stopped');
    return;
  }

  // STAGE 2: Grounded Discovery
  job.status = 'discovering';
  job.currentStage = 2;
  appendLog(
    handle,
    2,
    'info',
    `Stage 2: Executing ${job.subQueries.length} grounded Google Maps & Search sweeps...`
  );

  let usePublicFallback = false;
  let osmStrategy: OsmSearchStrategy | null = null;

  for (let i = 0; i < job.subQueries.length; i++) {
    if ((await waitWhilePaused(handle)) === 'stop') {
      for (let j = i; j < job.subQueries.length; j++) {
        if (job.subQueries[j].status === 'pending') {
          job.subQueries[j].status = 'skipped';
        }
      }
      await finalizeJob(handle, 'stopped');
      return;
    }

    const sq = job.subQueries[i];
    sq.status = 'running';
    appendLog(
      handle,
      2,
      'info',
      `[${i + 1}/${job.subQueries.length}] Researching "${sq.focusLabel}"...`,
      sq.query
    );

    try {
      let discovered: LeadRecord[];
      if (!usePublicFallback) {
        try {
          discovered = await discoverSingleSubQuery(
            sq,
            plan.entityType,
            plan.targetGeography,
            plan.coordinates,
            (level, msg, detail) => appendLog(handle, 2, level, msg, detail)
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.includes('QUOTA_EXCEEDED')) {
            throw err;
          }
          usePublicFallback = true;
          appendLog(
            handle,
            2,
            'warning',
            'Google Search & Maps Grounding hit 429 quota limit — switching to verified OpenStreetMap & live website discovery.',
            msg.replace(/^QUOTA_EXCEEDED:\s*/, '')
          );
          osmStrategy = await inferOsmSearchStrategy(
            getAiClient(),
            job.query,
            plan.entityType
          );
          discovered = await discoverLeadsFromPublicMaps({
            subQuery: sq,
            entityType: plan.entityType,
            targetGeography: plan.targetGeography,
            coordinates: plan.coordinates,
            strategy: osmStrategy,
          });
        }
      } else {
        if (!osmStrategy) {
          osmStrategy = await inferOsmSearchStrategy(
            getAiClient(),
            job.query,
            plan.entityType
          );
        }
        discovered = await discoverLeadsFromPublicMaps({
          subQuery: sq,
          entityType: plan.entityType,
          targetGeography: plan.targetGeography,
          coordinates: plan.coordinates,
          strategy: osmStrategy,
        });
      }

      const merged = deduplicateAndMergeLeads(job.leads, discovered);
      job.leads = merged.leads;
      job.stats.duplicatesSkipped += merged.duplicatesSkipped;
      sq.status = 'completed';
      sq.resultsCount = discovered.length;
      sq.duplicatesSkipped = merged.duplicatesSkipped;

      appendLog(
        handle,
        2,
        'success',
        `Found ${merged.addedCount} new unique leads in "${sq.focusLabel}"${
          usePublicFallback ? ' via OpenStreetMap' : ''
        } (${merged.duplicatesSkipped} duplicates merged/skipped).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sq.status = 'failed';
      sq.error = msg;
      appendLog(
        handle,
        2,
        'warning',
        `Sub-query "${sq.focusLabel}" encountered an error and was skipped.`,
        msg
      );
      if (
        msg.includes('API_KEY_INVALID') ||
        msg.includes('PERMISSION_DENIED') ||
        msg.includes('GEMINI_API_KEY')
      ) {
        throw err;
      }
    }

    // Rate-limit-safe pacing between sub-queries
    if (i < job.subQueries.length - 1) {
      await sleep(usePublicFallback ? 450 : 350);
    }
  }

  if (usePublicFallback && job.leads.length === 0 && osmStrategy) {
    appendLog(
      handle,
      2,
      'info',
      `Running broad OpenStreetMap area sweep across ${plan.targetGeography}...`
    );
    const broadLeads = await discoverLeadsFromPublicMaps({
      subQuery: {
        id: 'sq-broad',
        query: job.query,
        focusLabel: plan.targetGeography,
        status: 'running',
        resultsCount: 0,
        duplicatesSkipped: 0,
      },
      entityType: plan.entityType,
      targetGeography: plan.targetGeography,
      coordinates: plan.coordinates,
      strategy: osmStrategy,
    });
    if (broadLeads.length > 0) {
      const merged = deduplicateAndMergeLeads(job.leads, broadLeads);
      job.leads = merged.leads;
      job.stats.duplicatesSkipped += merged.duplicatesSkipped;
      appendLog(
        handle,
        2,
        'success',
        `Broad OpenStreetMap sweep added ${merged.addedCount} unique leads.`
      );
    }
  }

  if (
    job.leads.length === 0 &&
    job.subQueries.length > 0 &&
    job.subQueries.every((sq) => sq.status === 'failed' || sq.status === 'skipped')
  ) {
    const firstError = job.subQueries[0]?.error || 'All sub-queries failed.';
    throw new Error(firstError.replace(/^QUOTA_EXCEEDED:\s*/, ''));
  }

  if ((await waitWhilePaused(handle)) === 'stop') {
    await finalizeJob(handle, 'stopped');
    return;
  }

  // STAGE 3: Contact Enrichment Pass
  job.status = 'enriching';
  job.currentStage = 3;

  const candidatesToEnrich = job.leads.filter((lead) =>
    usePublicFallback
      ? lead.website !== 'Not Found' && needsContactEnrichment(lead, job.requiredFields)
      : needsContactEnrichment(lead, job.requiredFields)
  );
  // Keep enrichment bounded cleanly per depth so runs complete predictably while enriching high-value leads
  const maxEnrichLimit =
    job.depth === 'quick' ? 12 : job.depth === 'deep' ? 24 : 36;
  const enrichTargets = candidatesToEnrich.slice(0, maxEnrichLimit);

  if (enrichTargets.length > 0) {
    appendLog(
      handle,
      3,
      'info',
      usePublicFallback
        ? `Stage 3: Enriching ${enrichTargets.length} leads with official websites via live website contact extraction...`
        : `Stage 3: Enriching ${enrichTargets.length} leads missing contact details via targeted Google Search...`
    );

    const concurrency = 2;
    for (let i = 0; i < enrichTargets.length; i += concurrency) {
      if ((await waitWhilePaused(handle)) === 'stop') {
        await finalizeJob(handle, 'stopped');
        return;
      }

      const batch = enrichTargets.slice(i, i + concurrency);
      await Promise.all(
        batch.map(async (target) => {
          try {
            const enriched = usePublicFallback
              ? await enrichLeadFromWebsite(target, getAiClient())
              : await enrichSingleLeadWithSearch(
                  target,
                  job.targetGeography || 'India'
                );
            const idx = job.leads.findIndex((l) => l.id === target.id);
            if (idx >= 0) {
              job.leads[idx] = enriched;
              const newlyFound: string[] = [];
              if (target.email === 'Not Found' && enriched.email !== 'Not Found') {
                newlyFound.push('Email');
              }
              if (target.phone === 'Not Found' && enriched.phone !== 'Not Found') {
                newlyFound.push('Phone');
              }
              if (target.website === 'Not Found' && enriched.website !== 'Not Found') {
                newlyFound.push('Website');
              }
              if (newlyFound.length > 0) {
                appendLog(
                  handle,
                  3,
                  'success',
                  `Enriched ${enriched.name}: added ${newlyFound.join(', ')}.`
                );
              }
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            appendLog(
              handle,
              3,
              'warning',
              `Contact enrichment skipped for ${target.name}.`,
              msg
            );
          }
        })
      );

      emitJobUpdate(handle);
      await sleep(300);
    }
  } else {
    appendLog(
      handle,
      3,
      'info',
      usePublicFallback
        ? 'Stage 3: No additional official websites available for direct contact page extraction.'
        : 'Stage 3: All discovered leads already contain requested contact fields.'
    );
  }

  await finalizeJob(handle, 'completed');
}

async function finalizeJob(
  handle: JobControlHandle,
  terminalStatus: 'completed' | 'stopped'
): Promise<void> {
  handle.job.status = 'packaging';
  handle.job.currentStage = 4;
  appendLog(
    handle,
    4,
    'info',
    'Stage 4: Packaging deduplicated leads and run summary into Excel (.xlsx) workbook...'
  );

  handle.job.status = terminalStatus;
  handle.job.completedAt = new Date().toISOString();
  appendLog(
    handle,
    4,
    'success',
    terminalStatus === 'completed'
      ? `Excel Sheet Ready! Collected ${handle.job.leads.length} unique records.`
      : `Run stopped early. Packaged ${handle.job.leads.length} unique records collected so far.`
  );
}
