import type { DepthMode, LeadRecord, PipelineStage, RequiredField, ResearchJob } from '../types/lead';
import { mapOsmElementToLead } from '../../server/publicDiscovery';
import { computeJobStats, deduplicateAndMergeLeads } from './leadProcessing';

const PHOTON = 'https://photon.komoot.io';
const OSM = 'https://api.openstreetmap.org/api/0.6';
const limits = { quick: 12, deep: 25, exhaustive: 40 };
const radii = { quick: 3, deep: 7, exhaustive: 12 };

const categories: [RegExp, string[]][] = [
  [/\b(hospitals?)\b/i, ['amenity:hospital', 'healthcare:hospital']],
  [/\bdent(al|ists?)\b/i, ['amenity:dentist', 'healthcare:dentist']],
  [/\b(doctors?|clinics?|physicians?)\b/i, ['amenity:doctors', 'amenity:clinic', 'healthcare:doctor', 'healthcare:clinic']],
  [/\b(pharmacy|pharmacies|chemists?)\b/i, ['amenity:pharmacy']],
  [/\bhotels?\b/i, ['tourism:hotel']],
  [/\brestaurants?\b/i, ['amenity:restaurant']],
  [/\bcaf[eé]s?\b/i, ['amenity:cafe']],
  [/\btravel (agents?|agency|agencies)\b/i, ['shop:travel_agency', 'office:travel_agent']],
  [/\bbanks?\b/i, ['amenity:bank']],
  [/\bschools?\b/i, ['amenity:school']],
  [/\b(colleges?|universit(y|ies))\b/i, ['amenity:college', 'amenity:university']],
  [/\bsupermarkets?\b/i, ['shop:supermarket']],
  [/\bmarketing agenc(y|ies)\b/i, ['office:advertising_agency']],
];
interface Feature {
  geometry: { coordinates: [number, number] };
  properties: {
    osm_type: 'N' | 'W' | 'R'; osm_id: number; osm_key: string; osm_value: string;
    name?: string; street?: string; housenumber?: string; locality?: string;
    district?: string; city?: string; postcode?: string; state?: string;
  };
}
const osmTypes = { N: 'node', W: 'way', R: 'relation' } as const;
interface ElementTags { id: number; tags?: Record<string, string> }

async function readJson<T>(url: URL, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`The map service returned HTTP ${response.status}. Try again in a moment.`);
  return response.json() as Promise<T>;
}

function toLead(feature: Feature, tags: Record<string, string>, area: string, topic: string) {
  const p = feature.properties;
  const [lng, lat] = feature.geometry.coordinates;
  const lead = mapOsmElementToLead({
    type: osmTypes[p.osm_type], id: p.osm_id, lat, lon: lng,
    tags: {
      name: p.name || '', [p.osm_key]: p.osm_value,
      'addr:housenumber': p.housenumber || '', 'addr:street': p.street || '',
      'addr:suburb': p.locality || p.district || '', 'addr:city': p.city || '',
      'addr:state': p.state || '', 'addr:postcode': p.postcode || '', ...tags,
    },
  }, area, topic);
  return lead ? { ...lead, id: `osm-${p.osm_type}-${p.osm_id}` } : null;
}

export async function runPagesResearch(
  query: string, depth: DepthMode, fields: RequiredField[],
  signal: AbortSignal, checkpoint: () => Promise<'continue' | 'stop'>,
  onUpdate: (job: ResearchJob) => void,
): Promise<ResearchJob> {
  const now = new Date().toISOString();
  const job: ResearchJob = {
    id: crypto.randomUUID(), query, depth, requiredFields: fields, createdAt: now, updatedAt: now,
    currentStage: 1, status: 'planning', leads: [], logs: [], subQueries: [], stats: computeJobStats([], 0, 0, 0),
  };
  function report(stage: PipelineStage, message: string, level: 'info' | 'success' | 'warning' | 'error' = 'info') {
    job.currentStage = stage;
    job.updatedAt = new Date().toISOString();
    job.logs.push({ id: crypto.randomUUID(), timestamp: job.updatedAt, stage, level, message });
    job.stats = computeJobStats(job.leads, job.subQueries.filter(s => s.status === 'completed').length, job.subQueries.length, job.stats.duplicatesSkipped);
    onUpdate(structuredClone(job));
  }
  async function check() {
    if (await checkpoint() === 'stop') throw new DOMException('Stopped', 'AbortError');
    signal.throwIfAborted();
  }
  try {
    const parts = query.match(/^(.+?)\s+(?:in|near|around|across)\s+(.+?)\s*$/i);
    if (!parts) throw new Error('Enter a category or business name followed by a place, for example “Hotels in Chennai”.');
    const topic = parts[1].replace(/^(?:find |all |list of )+/i, '').replace(/\s+list$/i, '').trim();
    const area = parts[2];
    job.entityType = topic;
    job.targetGeography = area;
    job.subQueries.push({id: 'area-search', query, focusLabel: area, status: 'running', resultsCount: 0, duplicatesSkipped: 0});
    report(1, `Locating ${area}.`);
    const geo = new URL('/api/', PHOTON);
    geo.search = new URLSearchParams({ q: area, limit: '1' }).toString();
    const origin = (await readJson<{features: Feature[]}>(geo, signal)).features[0];
    if (!origin) throw new Error(`Could not locate “${area}”. Include a city or country and try again.`);
    const [lng, lat] = origin.geometry.coordinates;
    job.coordinates = { latitude: lat, longitude: lng };
    await check();
    job.status = 'discovering';
    report(2, `Searching for ${topic} within ${radii[depth]} km of ${area}.`);
    const tags = categories.find(([pattern]) => pattern.test(topic))?.[1];
    const search = new URL(tags ? '/reverse' : '/api/', PHOTON);
    const queryParams = new URLSearchParams({ lat: String(lat), lon: String(lng), limit: String(limits[depth]) });
    if (tags) {
      for (const tag of tags) queryParams.append('osm_tag', tag);
      queryParams.set('radius', String(radii[depth]));
    } else {
      const dy = radii[depth] / 111;
      const dx = Math.min(180, dy / Math.max(.001, Math.cos(lat * Math.PI / 180)));
      queryParams.set('q', topic);
      queryParams.set('bbox', [Math.max(-180, lng-dx), Math.max(-90,lat-dy), Math.min(180,lng+dx), Math.min(90,lat+dy)].join(','));
    }
    search.search = queryParams.toString();
    const { features } = await readJson<{features: Feature[]}>(search, signal);
    const places = features.filter(p => p.properties.name && p.properties.osm_type in osmTypes &&
      (tags ? tags.includes(`${p.properties.osm_key}:${p.properties.osm_value}`) :
        !['boundary', 'highway', 'place', 'railway', 'waterway'].includes(p.properties.osm_key)));
    const contactTags = new Map<string, Record<string, string>>();
    function updateLeads() {
      const records = places.map(f => toLead(f, contactTags.get(`${f.properties.osm_type}:${f.properties.osm_id}`) || {}, area, topic))
        .filter((r): r is LeadRecord => r !== null);
      const merged = deduplicateAndMergeLeads([], records);
      job.leads = merged.leads;
      job.stats.duplicatesSkipped = merged.duplicatesSkipped;
      job.subQueries[0].duplicatesSkipped = merged.duplicatesSkipped;
    }
    updateLeads();
    job.subQueries[0].status = 'completed';
    job.subQueries[0].resultsCount = places.length;
    await check();
    job.status = 'enriching';
    report(3, places.length ? 'Reading contact details from the source map records.' : 'No matching mapped listings were returned. Try a nearby area or a simpler business name.');
    for (const [symbol, type] of Object.entries(osmTypes)) {
      const ids = places.filter(f => f.properties.osm_type === symbol).map(f => f.properties.osm_id);
      if (!ids.length) continue;
      await check();
      const url = new URL(`${OSM}/${type}s.json`);
      url.searchParams.set(type + 's', ids.join(','));
      try {
        const { elements } = await readJson<{elements: ElementTags[]}>(url, signal);
        for (const el of elements) contactTags.set(`${symbol}:${el.id}`, el.tags || {});
      } catch (err) {
        if (signal.aborted) throw err;
        report(3, 'Some contact tags were unavailable. The directory keeps the original map listing.', 'warning');
      }
      updateLeads();
    }
    await check();
    job.status = 'completed';
    job.completedAt = new Date().toISOString();
    report(4, `Search complete. ${job.leads.length} unique listings.`, 'success');
  } catch (err) {
    if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      job.status = 'stopped';
      job.completedAt = new Date().toISOString();
      for (const sq of job.subQueries) if (sq.status === 'running') sq.status = 'skipped';
      report(4, `Search stopped. Kept ${job.leads.length} listings.`);
    } else {
      job.status = 'error';
      job.errorMessage = err instanceof Error ? err.message : 'Map search unavailable. Please try again.';
      if (job.errorMessage === 'Failed to fetch') job.errorMessage = 'The map service could not be reached. Please try again.';
      for (const sq of job.subQueries) if (sq.status === 'running') sq.status = 'failed';
      report(job.currentStage, job.errorMessage, 'error');
    }
  }
  return job;
}
