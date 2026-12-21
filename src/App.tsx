/// <reference types="google.maps" />
import { APIProvider, useMapsLibrary } from '@vis.gl/react-google-maps';
import { Bell, BellOff, History } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CompletionBanner } from './components/CompletionBanner';
import { DirectoryMap } from './components/DirectoryMap';
import { GoogleMapsExplorer } from './components/GoogleMapsExplorer';
import { HistorySidebar } from './components/HistorySidebar';
import { LeadsTable } from './components/LeadsTable';
import { PipelineTracker } from './components/PipelineTracker';
import { ResearchComposer } from './components/ResearchComposer';
import type {
  ActivityLogEntry,
  DepthMode,
  LeadRecord,
  PipelineStage,
  QueryPlan,
  RequiredField,
  ResearchJob,
  SubQueryItem,
} from './types/lead';
import {
  buildTsvClipboardContent,
  downloadCsvFile,
  downloadExcelWorkbook,
} from './utils/excelExport';
import {
  convertGooglePlaceToLead,
  type GooglePlaceLike,
  isMapsQuotaOrAuthError,
} from './utils/googlePlaceAdapter';
import {
  computeJobStats,
  deduplicateAndMergeLeads,
  needsContactEnrichment,
} from './utils/leadProcessing';
import {
  getNotificationPermission,
  playCompletionChime,
  requestDesktopNotificationPermission,
  sendDesktopNotification,
} from './utils/notifications';

const PAGES = import.meta.env.MODE === 'pages';
const STORAGE_KEY = PAGES ? 'deeplead_pages_jobs_v1' : 'deeplead_saved_jobs_v1';
const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

function makeClientId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadSavedJobs(): ResearchJob[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveJobsToStorage(jobs: ResearchJob[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(jobs.slice(0, 25)));
  } catch {
    // Ignore storage quota errors
  }
}

function PlacesLibraryBridge({
  onPlacesReady,
}: {
  onPlacesReady: (lib: google.maps.PlacesLibrary | null) => void;
}) {
  const placesLib = useMapsLibrary('places');
  useEffect(() => {
    onPlacesReady(placesLib);
  }, [placesLib, onPlacesReady]);
  return null;
}

function DeepLeadWorkspace({ mapsApiConfigured }: { mapsApiConfigured: boolean }) {
  const [query, setQuery] = useState('');
  const [depth, setDepth] = useState<DepthMode>('quick');
  const [requiredFields, setRequiredFields] = useState<RequiredField[]>([
    'website',
    'phone',
    'email',
    'address',
  ]);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getNotificationPermission());

  const [savedJobs, setSavedJobs] = useState<ResearchJob[]>(() => loadSavedJobs());
  const [activeJob, setActiveJob] = useState<ResearchJob | null>(() => {
    const initial = loadSavedJobs();
    return initial[0] ?? null;
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);

  // Visual Google Maps state
  const [placesLib, setPlacesLib] = useState<google.maps.PlacesLibrary | null>(null);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [activeMapQuery, setActiveMapQuery] = useState(() => loadSavedJobs()[0]?.query || '');
  const [activeSubQueryProgress, setActiveSubQueryProgress] = useState<string | null>(null);
  const [isMapSearching, setIsMapSearching] = useState(false);
  const [mapFocusRequest, setMapFocusRequest] = useState(0);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const notifiedJobIdsRef = useRef<Set<string>>(new Set());
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  // Controls for client-side visual Google Maps sweep
  const sweepModeRef = useRef<'server' | 'client' | null>(null);
  const clientPausedRef = useRef(false);
  const clientStoppedRef = useRef(false);
  const sweepTokenRef = useRef(0);
  const pagesAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const handleQuotaEvent = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaEvent);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaEvent);
  }, []);

  const upsertSavedJob = useCallback((job: ResearchJob) => {
    setSavedJobs((prev) => {
      const idx = prev.findIndex((item) => item.id === job.id);
      const next =
        idx >= 0
          ? prev.map((item) => (item.id === job.id ? job : item))
          : [job, ...prev];
      saveJobsToStorage(next);
      return next;
    });
  }, []);

  const closeStream = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      closeStream();
      pagesAbortRef.current?.abort();
    };
  }, [closeStream]);

  const handleCompletionEffects = useCallback((job: ResearchJob) => {
    if (notifiedJobIdsRef.current.has(job.id)) return;
    notifiedJobIdsRef.current.add(job.id);
    setBannerDismissed(false);

    if (job.leads.length > 0) {
      const summary = `${job.leads.length} unique records collected (${job.stats.phonesCollected} phones, ${job.stats.emailsCollected} emails).`;
      setToastMessage(summary);
      sendDesktopNotification('Excel Sheet Ready — DeepLead Collector', summary);
      if (soundEnabledRef.current) {
        playCompletionChime();
      }
    }
  }, []);

  const connectToJobStream = useCallback(
    (jobId: string) => {
      closeStream();
      const es = new EventSource(`/api/research/stream/${encodeURIComponent(jobId)}`);
      eventSourceRef.current = es;

      es.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data) as {
            type: 'job_update' | 'done';
            job?: ResearchJob;
          };

          if (payload.type === 'job_update' && payload.job) {
            const updated = payload.job;
            setActiveJob(updated);
            const runningSq = updated.subQueries.find((sq) => sq.status === 'running');
            if (runningSq) {
              setActiveMapQuery(runningSq.query);
              setActiveSubQueryProgress(`Searching "${runningSq.focusLabel}": ${runningSq.query}`);
            } else if (
              updated.status === 'completed' ||
              updated.status === 'stopped' ||
              updated.status === 'error'
            ) {
              setActiveSubQueryProgress(null);
            }

            if (
              updated.status === 'completed' ||
              updated.status === 'stopped' ||
              updated.status === 'paused' ||
              updated.leads.length > 0
            ) {
              upsertSavedJob(updated);
            }
            if (updated.status === 'completed' || updated.status === 'stopped') {
              handleCompletionEffects(updated);
            }
          } else if (payload.type === 'done') {
            es.close();
            if (eventSourceRef.current === es) {
              eventSourceRef.current = null;
            }
            setActiveSubQueryProgress(null);
          }
        } catch {
          // Ignore malformed keepalive frames
        }
      };

      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED) {
          eventSourceRef.current = null;
        }
      };
    },
    [closeStream, handleCompletionEffects, upsertSavedJob]
  );

  const waitWhileClientPaused = async (token: number): Promise<'continue' | 'stop'> => {
    while (clientPausedRef.current && !clientStoppedRef.current) {
      if (sweepTokenRef.current !== token) return 'stop';
      await sleep(250);
    }
    if (sweepTokenRef.current !== token || clientStoppedRef.current) return 'stop';
    return 'continue';
  };

  const enrichLeadsViaBackend = async (
    leadsToEnrich: LeadRecord[],
    onBatchDone?: (enrichedBatch: LeadRecord[]) => void
  ): Promise<void> => {
    const batchSize = 5;
    for (let i = 0; i < leadsToEnrich.length; i += batchSize) {
      if (clientStoppedRef.current) break;
      const chunk = leadsToEnrich.slice(i, i + batchSize);
      const res = await fetch('/api/research/enrich-websites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leads: chunk }),
      });
      if (res.ok) {
        const data = (await res.json()) as { leads?: LeadRecord[] };
        if (Array.isArray(data.leads) && onBatchDone) {
          onBatchDone(data.leads);
        }
      }
    }
  };

  const runServerResearchFallback = async (
    trimmedQuery: string,
    selectedDepth: DepthMode,
    fields: RequiredField[]
  ) => {
    sweepModeRef.current = 'server';
    const response = await fetch('/api/research/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: trimmedQuery,
        depth: selectedDepth,
        requiredFields: fields,
      }),
    });

    const data = (await response.json()) as { job?: ResearchJob; error?: string };
    if (!response.ok || !data.job) {
      throw new Error(data.error || 'Failed to start research job.');
    }

    setActiveJob(data.job);
    connectToJobStream(data.job.id);
  };

  const handleEnableNotifications = async () => {
    if (notificationPermission === 'denied') {
      setSubmitError(
        'Desktop notifications are blocked by your browser site settings. Allow notifications for this site in your browser address bar to receive tab-switch alerts.'
      );
      return;
    }
    const result = await requestDesktopNotificationPermission();
    setNotificationPermission(result);
    if (result === 'denied') {
      setSubmitError(
        'Desktop notifications were denied. Allow notifications in your browser site settings to receive background completion alerts.'
      );
    }
  };

  const handleToggleField = (field: RequiredField) => {
    setRequiredFields((prev) =>
      prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field]
    );
  };

  const handleStartResearch = async () => {
    const trimmed = query.trim();
    if (trimmed.length < 3) return;

    closeStream();
    sweepTokenRef.current += 1;
    const token = sweepTokenRef.current;
    clientPausedRef.current = false;
    clientStoppedRef.current = false;

    setIsSubmitting(true);
    setSubmitError(null);
    setBannerDismissed(false);
    setToastMessage(null);
    setSelectedLeadId(null);

    if (PAGES) {
      pagesAbortRef.current?.abort();
      const controller = new AbortController();
      pagesAbortRef.current = controller;
      sweepModeRef.current = 'client';
      try {
        const { runPagesResearch } = await import('./utils/pagesResearch');
        const job = await runPagesResearch(trimmed, depth, requiredFields, controller.signal,
          () => waitWhileClientPaused(token),
          next => {
            if (sweepTokenRef.current === token) {
              setActiveJob(clientPausedRef.current ? { ...next, status: 'paused' } : next);
            }
          });
        if (sweepTokenRef.current !== token) return;
        setActiveJob(job);
        if (job.status === 'error') setSubmitError(job.errorMessage || 'Map search failed.');
        else {
          upsertSavedJob(job);
          handleCompletionEffects(job);
        }
      } catch (err) {
        if (sweepTokenRef.current === token) setSubmitError(err instanceof Error ? err.message : 'Search failed.');
      } finally {
        if (sweepTokenRef.current === token) setIsSubmitting(false);
      }
      return;
    }

    // Fallback cleanly to server pipeline if visual Maps SDK isn't ready or quota already hit
    if (!mapsApiConfigured || !placesLib || gmpQuotaExceeded) {
      try {
        await runServerResearchFallback(trimmed, depth, requiredFields);
      } catch (err) {
        setSubmitError(err instanceof Error ? err.message : 'Unable to start research.');
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    sweepModeRef.current = 'client';
    const now = new Date().toISOString();
    let workingJob: ResearchJob = {
      id: makeClientId('job'),
      query: trimmed,
      depth,
      requiredFields: [...requiredFields],
      status: 'planning',
      currentStage: 1,
      createdAt: now,
      updatedAt: now,
      subQueries: [],
      leads: [],
      logs: [
        {
          id: makeClientId('log'),
          timestamp: now,
          stage: 1,
          level: 'info',
          message: `Stage 1: Analyzing "${trimmed}" with deep reasoning (${depth} mode)...`,
        },
      ],
      stats: computeJobStats([], 0, 0, 0),
    };

    const syncWorkingJob = (
      patch: Partial<ResearchJob>,
      newLog?: {
        stage: PipelineStage;
        level: ActivityLogEntry['level'];
        message: string;
        detail?: string;
      }
    ) => {
      if (sweepTokenRef.current !== token) return;
      const nextLogs = newLog
        ? [
            ...workingJob.logs,
            {
              id: makeClientId('log'),
              timestamp: new Date().toISOString(),
              stage: newLog.stage,
              level: newLog.level,
              message: newLog.message,
              detail: newLog.detail,
            },
          ].slice(-250)
        : workingJob.logs;

      const subQueries = patch.subQueries ?? workingJob.subQueries;
      const leads = patch.leads ?? workingJob.leads;
      const dupes = patch.stats?.duplicatesSkipped ?? workingJob.stats.duplicatesSkipped;

      workingJob = {
        ...workingJob,
        ...patch,
        updatedAt: new Date().toISOString(),
        logs: nextLogs,
        stats: computeJobStats(
          leads,
          subQueries.filter((sq) => sq.status === 'completed' || sq.status === 'failed').length,
          subQueries.length,
          dupes
        ),
      };
      setActiveJob(workingJob);
    };

    setActiveJob(workingJob);
    setActiveMapQuery(trimmed);

    try {
      // STAGE 1: Plan sub-queries via backend Gemini Reasoning
      const planRes = await fetch('/api/research/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: trimmed, depth }),
      });
      const planPayload = (await planRes.json()) as {
        plan?: QueryPlan;
        error?: string;
      };
      if (!planRes.ok || !planPayload.plan) {
        throw new Error(planPayload.error || 'Failed to generate query plan.');
      }

      const plan = planPayload.plan;
      const plannedSubQueries: SubQueryItem[] = plan.subQueries.map((sq, idx) => ({
        id: `sq-${idx + 1}`,
        query: sq.query,
        focusLabel: sq.focusLabel,
        status: 'pending',
        resultsCount: 0,
        duplicatesSkipped: 0,
      }));

      syncWorkingJob(
        {
          entityType: plan.entityType,
          targetGeography: plan.targetGeography,
          coordinates: plan.coordinates,
          subQueries: plannedSubQueries,
        },
        {
          stage: 1,
          level: 'success',
          message: `Planned ${plannedSubQueries.length} targeted map queries for ${plan.entityType} in ${plan.targetGeography}.`,
          detail: plan.reasoningSummary,
        }
      );

      setIsSubmitting(false);

      if ((await waitWhileClientPaused(token)) === 'stop') {
        syncWorkingJob({ status: 'stopped', currentStage: 4, completedAt: new Date().toISOString() });
        return;
      }

      // STAGE 2: Apply each sub-query one by one onto the visual Google Map
      setIsMapSearching(true);
      syncWorkingJob(
        { status: 'discovering', currentStage: 2 },
        {
          stage: 2,
          level: 'info',
          message: `Stage 2: Applying ${plannedSubQueries.length} queries sequentially onto the visual Google Map...`,
        }
      );

      let abortVisualMapsSweep = false;

      for (let i = 0; i < workingJob.subQueries.length; i++) {
        if ((await waitWhileClientPaused(token)) === 'stop') {
          const skipped = workingJob.subQueries.map((sq, idx) =>
            idx >= i && sq.status === 'pending' ? { ...sq, status: 'skipped' as const } : sq
          );
          syncWorkingJob({ subQueries: skipped });
          break;
        }

        const currentSq = workingJob.subQueries[i];
        setActiveMapQuery(currentSq.query);
        setActiveSubQueryProgress(
          `[${i + 1}/${workingJob.subQueries.length}] Applying on map: "${currentSq.query}"`
        );

        syncWorkingJob(
          {
            subQueries: workingJob.subQueries.map((sq, idx) =>
              idx === i ? { ...sq, status: 'running' } : sq
            ),
          },
          {
            stage: 2,
            level: 'info',
            message: `[${i + 1}/${workingJob.subQueries.length}] Searching map: "${currentSq.focusLabel}"`,
            detail: currentSq.query,
          }
        );

        try {
          const { places } = await placesLib.Place.searchByText({
            textQuery: currentSq.query,
            fields: [
              'id',
              'displayName',
              'formattedAddress',
              'location',
              'nationalPhoneNumber',
              'internationalPhoneNumber',
              'websiteURI',
              'googleMapsURI',
              'primaryTypeDisplayName',
              'addressComponents',
            ],
            ...(plan.coordinates
              ? {
                  locationBias: {
                    center: {
                      lat: plan.coordinates.latitude,
                      lng: plan.coordinates.longitude,
                    },
                    radius: 15000,
                  },
                }
              : {}),
            maxResultCount: 20,
            language: 'en',
            internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
          });

          const converted: LeadRecord[] = [];
          for (const place of places ?? []) {
            const lead = convertGooglePlaceToLead(
              place as unknown as GooglePlaceLike,
              currentSq.focusLabel,
              plan.entityType,
              makeClientId('lead')
            );
            if (lead) converted.push(lead);
          }

          // Drop pins smoothly in small micro-batches so the user sees pins appear one by one
          let addedForQuery = 0;
          let dupesForQuery = 0;
          const microBatch = 2;
          for (let b = 0; b < converted.length; b += microBatch) {
            if (clientStoppedRef.current || sweepTokenRef.current !== token) break;
            const slice = converted.slice(b, b + microBatch);
            const merged = deduplicateAndMergeLeads(workingJob.leads, slice);
            addedForQuery += merged.addedCount;
            dupesForQuery += merged.duplicatesSkipped;
            syncWorkingJob({
              leads: merged.leads,
              stats: computeJobStats(
                merged.leads,
                workingJob.stats.subQueriesCompleted,
                workingJob.subQueries.length,
                workingJob.stats.duplicatesSkipped + merged.duplicatesSkipped
              ),
            });
            await sleep(85);
          }

          syncWorkingJob(
            {
              subQueries: workingJob.subQueries.map((sq, idx) =>
                idx === i
                  ? {
                      ...sq,
                      status: 'completed',
                      resultsCount: converted.length,
                      duplicatesSkipped: dupesForQuery,
                    }
                  : sq
              ),
            },
            {
              stage: 2,
              level: 'success',
              message: `Collected ${addedForQuery} new pins for "${currentSq.focusLabel}" (${dupesForQuery} duplicates merged).`,
            }
          );
        } catch (err) {
          const classified = isMapsQuotaOrAuthError(err);
          if (classified.isQuota) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }

          if (classified.isBlocked) {
            if (workingJob.leads.length === 0) {
              setIsMapSearching(false);
              setActiveSubQueryProgress(null);
              await runServerResearchFallback(trimmed, depth, requiredFields);
              return;
            }
            abortVisualMapsSweep = true;
            syncWorkingJob(
              {
                subQueries: workingJob.subQueries.map((sq, idx) =>
                  idx === i
                    ? { ...sq, status: 'failed', error: classified.message }
                    : idx > i
                      ? { ...sq, status: 'skipped' }
                      : sq
                ),
              },
              {
                stage: 2,
                level: 'warning',
                message: 'Google Maps Places limit reached mid-sweep — finalizing collected pins.',
                detail: classified.message,
              }
            );
            break;
          }

          syncWorkingJob(
            {
              subQueries: workingJob.subQueries.map((sq, idx) =>
                idx === i ? { ...sq, status: 'failed', error: classified.message } : sq
              ),
            },
            {
              stage: 2,
              level: 'warning',
              message: `Map lookup skipped for "${currentSq.focusLabel}".`,
              detail: classified.message,
            }
          );
        }

        if (abortVisualMapsSweep) break;
        if (i < workingJob.subQueries.length - 1) {
          await sleep(320);
        }
      }

      setIsMapSearching(false);
      setActiveSubQueryProgress(null);

      // If zero pins came back from Maps cleanly, run server discovery fallback automatically
      if (workingJob.leads.length === 0 && !clientStoppedRef.current) {
        await runServerResearchFallback(trimmed, depth, requiredFields);
        return;
      }

      // STAGE 3: Live Website Contact Enrichment (extract email IDs & missing phones)
      if (!clientStoppedRef.current) {
        const maxEnrich = depth === 'quick' ? 12 : depth === 'deep' ? 24 : 36;
        const targets = workingJob.leads
          .filter(
            (lead) =>
              lead.website !== 'Not Found' &&
              needsContactEnrichment(lead, requiredFields)
          )
          .slice(0, maxEnrich);

        syncWorkingJob(
          { status: 'enriching', currentStage: 3 },
          {
            stage: 3,
            level: 'info',
            message:
              targets.length > 0
                ? `Stage 3: Crawling ${targets.length} official websites for public email IDs and phones...`
                : 'Stage 3: No additional official websites available for email crawling.',
          }
        );

        if (targets.length > 0) {
          await enrichLeadsViaBackend(targets, (enrichedChunk) => {
            const byId = new globalThis.Map(enrichedChunk.map((l) => [l.id, l]));
            const updatedLeads = workingJob.leads.map((lead) => byId.get(lead.id) ?? lead);
            const addedEmails = enrichedChunk.filter((item) => {
              const prev = workingJob.leads.find((l) => l.id === item.id);
              return prev && prev.email === 'Not Found' && item.email !== 'Not Found';
            });

            syncWorkingJob(
              { leads: updatedLeads },
              addedEmails.length > 0
                ? {
                    stage: 3,
                    level: 'success',
                    message: `Extracted verified email contacts for ${addedEmails.map((l) => l.name).join(', ')}.`,
                  }
                : undefined
            );
          });
        }
      }

      // STAGE 4: Package & Notify
      const finalStatus = clientStoppedRef.current ? 'stopped' : 'completed';
      syncWorkingJob(
        {
          status: finalStatus,
          currentStage: 4,
          completedAt: new Date().toISOString(),
        },
        {
          stage: 4,
          level: 'success',
          message:
            finalStatus === 'completed'
              ? `Excel Sheet Ready! Collected ${workingJob.leads.length} unique records from Google Maps & websites.`
              : `Sweep stopped. Packaged ${workingJob.leads.length} unique records collected so far.`,
        }
      );

      upsertSavedJob(workingJob);
      handleCompletionEffects(workingJob);
    } catch (err) {
      setIsMapSearching(false);
      setActiveSubQueryProgress(null);
      setIsSubmitting(false);
      const message = err instanceof Error ? err.message : 'Unable to complete research.';
      syncWorkingJob(
        { status: 'error', errorMessage: message },
        { stage: workingJob.currentStage, level: 'error', message: 'Pipeline failed', detail: message }
      );
      setSubmitError(message);
    }
  };

  const handleSingleMapSearch = async (queryText: string) => {
    if (!placesLib || gmpQuotaExceeded) {
      setQuery(queryText);
      return;
    }

    setIsMapSearching(true);
    setSubmitError(null);
    setActiveSubQueryProgress(`Applying single map search: "${queryText}"`);

    try {
      const { places } = await placesLib.Place.searchByText({
        textQuery: queryText,
        fields: [
          'id',
          'displayName',
          'formattedAddress',
          'location',
          'nationalPhoneNumber',
          'internationalPhoneNumber',
          'websiteURI',
          'googleMapsURI',
          'primaryTypeDisplayName',
          'addressComponents',
        ],
        ...(activeJob?.coordinates
          ? {
              locationBias: {
                center: {
                  lat: activeJob.coordinates.latitude,
                  lng: activeJob.coordinates.longitude,
                },
                radius: 15000,
              },
            }
          : {}),
        maxResultCount: 20,
        language: 'en',
        internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
      });

      const discovered: LeadRecord[] = [];
      for (const place of places ?? []) {
        const lead = convertGooglePlaceToLead(
          place as unknown as GooglePlaceLike,
          queryText,
          activeJob?.entityType || 'Map Place',
          makeClientId('lead')
        );
        if (lead) discovered.push(lead);
      }

      // Crawl discovered websites for public email addresses
      const websiteTargets = discovered
        .filter((l) => l.website !== 'Not Found' && l.email === 'Not Found')
        .slice(0, 10);

      let enrichedMap = new globalThis.Map<string, LeadRecord>();
      if (websiteTargets.length > 0) {
        setActiveSubQueryProgress(
          `Found ${discovered.length} places on map — scanning ${websiteTargets.length} official websites for emails...`
        );
        await enrichLeadsViaBackend(websiteTargets, (batch) => {
          for (const item of batch) {
            enrichedMap.set(item.id, item);
          }
        });
      }

      const finalDiscovered = discovered.map((l) => enrichedMap.get(l.id) ?? l);
      const now = new Date().toISOString();

      const baseJob: ResearchJob = activeJob
        ? activeJob
        : {
            id: makeClientId('job'),
            query: queryText,
            depth,
            requiredFields: [...requiredFields],
            status: 'completed',
            currentStage: 4,
            createdAt: now,
            updatedAt: now,
            completedAt: now,
            entityType: 'Google Maps Search',
            targetGeography: queryText,
            subQueries: [],
            leads: [],
            logs: [],
            stats: computeJobStats([], 0, 0, 0),
          };

      const merged = deduplicateAndMergeLeads(baseJob.leads, finalDiscovered);
      const newSubQuery: SubQueryItem = {
        id: makeClientId('sq'),
        query: queryText,
        focusLabel: `Map: ${queryText}`,
        status: 'completed',
        resultsCount: finalDiscovered.length,
        duplicatesSkipped: merged.duplicatesSkipped,
      };
      const nextSubQueries = [...baseJob.subQueries, newSubQuery];
      const nextLeads = merged.leads;
      const firstCoordLead = finalDiscovered.find(
        (l) => typeof l.lat === 'number' && typeof l.lng === 'number'
      );

      const updatedJob: ResearchJob = {
        ...baseJob,
        status: 'completed',
        currentStage: 4,
        updatedAt: now,
        completedAt: now,
        coordinates:
          baseJob.coordinates ??
          (firstCoordLead && firstCoordLead.lat !== undefined && firstCoordLead.lng !== undefined
            ? { latitude: firstCoordLead.lat, longitude: firstCoordLead.lng }
            : undefined),
        subQueries: nextSubQueries,
        leads: nextLeads,
        logs: [
          ...baseJob.logs,
          {
            id: makeClientId('log'),
            timestamp: now,
            stage: 2 as const,
            level: 'success' as const,
            message: `Map Search "${queryText}": added ${merged.addedCount} new leads (${merged.duplicatesSkipped} duplicates skipped).`,
          },
        ].slice(-250),
        stats: computeJobStats(
          nextLeads,
          nextSubQueries.filter((sq) => sq.status === 'completed' || sq.status === 'failed').length,
          nextSubQueries.length,
          baseJob.stats.duplicatesSkipped + merged.duplicatesSkipped
        ),
      };

      setActiveJob(updatedJob);
      upsertSavedJob(updatedJob);
      setBannerDismissed(false);
      if (finalDiscovered.length > 0) {
        setToastMessage(
          `Added ${merged.addedCount} places from Google Maps search (${updatedJob.leads.length} total in workbook).`
        );
      } else {
        setToastMessage(`No additional Google Maps places matched "${queryText}".`);
      }
    } catch (err) {
      const classified = isMapsQuotaOrAuthError(err);
      if (classified.isQuota) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      setSubmitError(`Map search failed: ${classified.message}`);
    } finally {
      setIsMapSearching(false);
      setActiveSubQueryProgress(null);
    }
  };

  const handlePause = async () => {
    if (!activeJob) return;
    if (sweepModeRef.current === 'client') {
      clientPausedRef.current = true;
      setActiveJob((prev) => (prev ? { ...prev, status: 'paused' } : prev));
      return;
    }
    await fetch(`/api/research/${encodeURIComponent(activeJob.id)}/pause`, {
      method: 'POST',
    });
  };

  const handleResume = async () => {
    if (!activeJob) return;
    if (sweepModeRef.current === 'client') {
      clientPausedRef.current = false;
      setActiveJob((prev) =>
        prev
          ? {
              ...prev,
              status:
                prev.currentStage === 1
                  ? 'planning'
                  : prev.currentStage === 2
                    ? 'discovering'
                    : 'enriching',
            }
          : prev
      );
      return;
    }
    await fetch(`/api/research/${encodeURIComponent(activeJob.id)}/resume`, {
      method: 'POST',
    });
  };

  const handleStop = async () => {
    if (!activeJob) return;
    if (sweepModeRef.current === 'client') {
      clientStoppedRef.current = true;
      clientPausedRef.current = false;
      pagesAbortRef.current?.abort();
      return;
    }
    await fetch(`/api/research/${encodeURIComponent(activeJob.id)}/stop`, {
      method: 'POST',
    });
  };

  const handleReEnrichRow = async (lead: LeadRecord) => {
    if (!activeJob) return;

    const setRowLoading = (loading: boolean) => {
      setActiveJob((prev) =>
        prev
          ? {
              ...prev,
              leads: prev.leads.map((item) =>
                item.id === lead.id ? { ...item, isReEnriching: loading } : item
              ),
            }
          : prev
      );
    };

    setRowLoading(true);
    try {
      const res = await fetch('/api/research/re-enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lead,
          targetGeography: activeJob.targetGeography || '',
        }),
      });

      const data = (await res.json()) as { lead?: LeadRecord; error?: string };
      if (!res.ok || !data.lead) {
        throw new Error(data.error || 'Re-search failed');
      }

      const updatedLead = { ...data.lead, isReEnriching: false };
      setActiveJob((prev) => {
        if (!prev) return prev;
        const nextLeads = prev.leads.map((item) =>
          item.id === lead.id ? updatedLead : item
        );
        const nextJob: ResearchJob = {
          ...prev,
          leads: nextLeads,
          stats: computeJobStats(
            nextLeads,
            prev.stats.subQueriesCompleted,
            prev.stats.subQueriesTotal,
            prev.stats.duplicatesSkipped
          ),
        };
        upsertSavedJob(nextJob);
        return nextJob;
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to re-search contacts.');
      setRowLoading(false);
    }
  };

  const handleDeleteRow = (leadId: string) => {
    if (!activeJob) return;
    if (selectedLeadId === leadId) setSelectedLeadId(null);
    const nextLeads = activeJob.leads.filter((item) => item.id !== leadId);
    const nextJob: ResearchJob = {
      ...activeJob,
      leads: nextLeads,
      stats: computeJobStats(
        nextLeads,
        activeJob.stats.subQueriesCompleted,
        activeJob.stats.subQueriesTotal,
        activeJob.stats.duplicatesSkipped
      ),
    };
    setActiveJob(nextJob);
    upsertSavedJob(nextJob);
  };

  const handleFocusLeadOnMap = (leadId: string) => {
    setMapFocusRequest(n => n + 1);
    setSelectedLeadId(leadId);
    document.getElementById('map-explorer')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleSelectSavedJob = (job: ResearchJob) => {
    pagesAbortRef.current?.abort();
    setIsSubmitting(false);
    closeStream();
    sweepTokenRef.current += 1;
    setIsMapSearching(false);
    setActiveSubQueryProgress(null);
    setSelectedLeadId(null);
    setActiveJob(job);
    setQuery(job.query);
    setActiveMapQuery(job.query);
    setDepth(job.depth);
    setBannerDismissed(false);
    setSubmitError(null);
  };

  const handleDeleteSavedJob = (jobId: string) => {
    setSavedJobs((prev) => {
      const next = prev.filter((item) => item.id !== jobId);
      saveJobsToStorage(next);
      if (activeJob?.id === jobId) {
        setActiveJob(next[0] ?? null);
      }
      return next;
    });
  };

  const handleDownloadExcel = (jobToExport: ResearchJob | null = activeJob) => {
    if (!jobToExport || jobToExport.leads.length === 0) return;
    downloadExcelWorkbook(jobToExport);
  };

  const handleDownloadCsv = () => {
    if (!activeJob || activeJob.leads.length === 0) return;
    downloadCsvFile(activeJob);
  };

  const handleCopyTable = async () => {
    if (!activeJob || activeJob.leads.length === 0) return;
    const tsv = buildTsvClipboardContent(activeJob.leads);
    await navigator.clipboard.writeText(tsv);
  };

  const isJobRunning = Boolean(
    activeJob &&
      (activeJob.status === 'planning' ||
        activeJob.status === 'discovering' ||
        activeJob.status === 'enriching' ||
        activeJob.status === 'packaging')
  );

  const notificationButtonLabel =
    notificationPermission === 'granted'
      ? 'Desktop Alerts On'
      : notificationPermission === 'denied'
        ? 'Alerts Blocked'
        : notificationPermission === 'unsupported'
          ? 'Alerts Unavailable'
          : 'Enable Desktop Notifications';

  const shortNotificationLabel =
    notificationPermission === 'granted'
      ? 'Alerts On'
      : notificationPermission === 'denied'
        ? 'Blocked'
        : notificationPermission === 'unsupported'
          ? 'N/A'
          : 'Alerts';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {mapsApiConfigured && <PlacesLibraryBridge onPlacesReady={setPlacesLib} />}

      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* 3-Zone Top Navigation Bar */}
      <header
        className={`${
          gmpQuotaExceeded ? 'relative' : 'sticky top-0'
        } z-40 h-16 bg-white/95 backdrop-blur border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-3 md:gap-8`}
      >
        <a
          href="#research"
          className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          DeepLead Collector
        </a>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
        >
          <a
            href="#research"
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Research
          </a>
          <a
            href="#map-explorer"
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Map View
          </a>
          <a
            href="#pipeline"
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Pipeline
          </a>
          <a
            href="#results"
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Directory
          </a>
          <button
            type="button"
            onClick={() => setMobileHistoryOpen(true)}
            className="lg:hidden hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Saved Runs ({savedJobs.length})
          </button>
          <a
            href="#history"
            className="hidden lg:inline hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Saved Runs
          </a>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <a href="#map-explorer" className="md:hidden rounded-lg bg-slate-100 px-2.5 py-2 text-xs font-semibold">Map</a>
          <button
            type="button"
            onClick={() => setMobileHistoryOpen(true)}
            aria-label="Open saved job history"
            className="md:hidden inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden min-[440px]:inline">History</span>
          </button>

          <button
            type="button"
            onClick={handleEnableNotifications}
            disabled={
              notificationPermission === 'granted' ||
              notificationPermission === 'unsupported'
            }
            aria-label={notificationButtonLabel}
            className={`inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              notificationPermission === 'granted'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 cursor-default'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            {notificationPermission === 'denied' ? (
              <BellOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Bell className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{notificationButtonLabel}</span>
            <span className="hidden min-[440px]:inline sm:hidden">{shortNotificationLabel}</span>
          </button>
        </div>
      </header>

      {/* Main Workspace Canvas */}
      <div className="flex-1 flex min-w-0">
        <HistorySidebar
          jobs={savedJobs}
          activeJobId={activeJob?.id ?? null}
          onSelectJob={handleSelectSavedJob}
          onDownloadJob={(job) => handleDownloadExcel(job)}
          onDeleteJob={handleDeleteSavedJob}
          isOpenMobile={mobileHistoryOpen}
          onCloseMobile={() => setMobileHistoryOpen(false)}
        />

        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 space-y-6 max-w-[1440px]">
          {submitError && (
            <div
              role="alert"
              className="bg-red-50 border border-red-200 text-red-800 rounded-xl px-4 py-3 text-xs font-medium"
            >
              {submitError}
            </div>
          )}

          <CompletionBanner
            job={activeJob}
            dismissed={bannerDismissed}
            onDismiss={() => setBannerDismissed(true)}
            onDownloadExcel={() => handleDownloadExcel(activeJob)}
            toastMessage={toastMessage}
            onDismissToast={() => setToastMessage(null)}
          />

          <ResearchComposer
            query={query}
            onQueryChange={setQuery}
            depth={depth}
            onDepthChange={setDepth}
            requiredFields={requiredFields}
            onToggleField={handleToggleField}
            soundEnabled={soundEnabled}
            onToggleSound={() => setSoundEnabled((v) => !v)}
            jobStatus={activeJob?.status ?? 'idle'}
            isSubmitting={isSubmitting}
            onStart={handleStartResearch}
            onPause={handlePause}
            onResume={handleResume}
            onStop={handleStop}
          />

          {PAGES || !mapsApiConfigured || gmpQuotaExceeded ? (
            <DirectoryMap job={activeJob} selectedId={selectedLeadId} onSelect={setSelectedLeadId} focusRequest={mapFocusRequest} />
          ) : <GoogleMapsExplorer
            mapsApiConfigured={mapsApiConfigured}
            quotaExceeded={gmpQuotaExceeded}
            job={activeJob}
            activeMapQuery={activeMapQuery}
            onActiveMapQueryChange={setActiveMapQuery}
            activeSubQueryProgress={activeSubQueryProgress}
            isMapSearching={isMapSearching}
            isPipelineRunning={isJobRunning}
            onRunSingleMapSearch={handleSingleMapSearch}
            onReEnrichRow={handleReEnrichRow}
            selectedLeadId={selectedLeadId}
            onSelectLeadId={setSelectedLeadId}
          />}

          <PipelineTracker job={activeJob} />

          <LeadsTable
            leads={activeJob?.leads ?? []}
            isRunning={isJobRunning}
            onReEnrichRow={PAGES ? undefined : handleReEnrichRow}
            onDeleteRow={handleDeleteRow}
            onFocusLeadOnMap={handleFocusLeadOnMap}
            onDownloadExcel={() => handleDownloadExcel(activeJob)}
            onDownloadCsv={handleDownloadCsv}
            onCopyTable={handleCopyTable}
          />
          {PAGES && <footer className="px-1 pb-3 text-xs text-slate-600">
            Map data © <a className="underline" href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>.
            {' '}Search by <a className="underline" href="https://photon.komoot.io/">Photon</a>.
          </footer>}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  const mapsApiConfigured = Boolean(
    !PAGES && MAPS_API_KEY && MAPS_API_KEY !== 'MY_GOOGLE_MAPS_API_KEY'
  );

  if (!mapsApiConfigured) {
    return <DeepLeadWorkspace mapsApiConfigured={false} />;
  }

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      libraries={['places', 'marker']}
      language="en"
    >
      <DeepLeadWorkspace mapsApiConfigured={true} />
    </APIProvider>
  );
}
