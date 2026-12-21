/// <reference types="google.maps" />
import {
  APILoadingStatus,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  Compass,
  ExternalLink,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LeadRecord, ResearchJob } from '../types/lead';

interface GoogleMapsExplorerProps {
  mapsApiConfigured: boolean;
  quotaExceeded: boolean;
  job: ResearchJob | null;
  activeMapQuery: string;
  onActiveMapQueryChange: (val: string) => void;
  activeSubQueryProgress: string | null;
  isMapSearching: boolean;
  isPipelineRunning: boolean;
  onRunSingleMapSearch: (queryText: string) => Promise<void>;
  onReEnrichRow: (lead: LeadRecord) => Promise<void>;
  selectedLeadId: string | null;
  onSelectLeadId: (leadId: string | null) => void;
}

const DEFAULT_CENTER = { lat: 13.0827, lng: 80.2707 }; // Chennai default

interface LeadMarkerItemProps {
  lead: LeadRecord & { lat: number; lng: number };
  isSelected: boolean;
  zIndex: number;
  onMarkerMount: (
    leadId: string,
    marker: google.maps.marker.AdvancedMarkerElement | null
  ) => void;
  onMarkerClick: (
    lead: LeadRecord,
    marker: google.maps.marker.AdvancedMarkerElement
  ) => void;
}

function LeadMarkerItem({
  lead,
  isSelected,
  zIndex,
  onMarkerMount,
  onMarkerClick,
}: LeadMarkerItemProps) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  useEffect(() => {
    onMarkerMount(lead.id, marker);
    return () => {
      onMarkerMount(lead.id, null);
    };
  }, [lead.id, marker, onMarkerMount]);

  const colors =
    lead.verificationStatus === 'Verified'
      ? { background: '#059669', borderColor: '#047857', glyphColor: '#ffffff' }
      : lead.verificationStatus === 'Partial'
        ? { background: '#d97706', borderColor: '#b45309', glyphColor: '#ffffff' }
        : { background: '#475569', borderColor: '#334155', glyphColor: '#ffffff' };

  return (
    <AdvancedMarker
      ref={markerRef}
      position={{ lat: lead.lat, lng: lead.lng }}
      title={lead.name}
      zIndex={isSelected ? 1000 : zIndex}
      onClick={() => {
        if (marker) {
          onMarkerClick(lead, marker);
        }
      }}
    >
      <Pin
        background={isSelected ? '#0f172a' : colors.background}
        borderColor={isSelected ? '#0f172a' : colors.borderColor}
        glyphColor={colors.glyphColor}
        scale={isSelected ? 1.2 : 0.95}
      />
    </AdvancedMarker>
  );
}

interface MapViewportControllerProps {
  leadsWithCoords: Array<LeadRecord & { lat: number; lng: number }>;
  jobCoordinates?: { latitude: number; longitude: number };
  selectedLead: (LeadRecord & { lat: number; lng: number }) | null;
  recenterSignal: number;
}

function MapViewportController({
  leadsWithCoords,
  jobCoordinates,
  selectedLead,
  recenterSignal,
}: MapViewportControllerProps) {
  const map = useMap();
  const lastFitKeyRef = useRef('');

  useEffect(() => {
    if (!map) return;
    if (selectedLead) {
      map.panTo({ lat: selectedLead.lat, lng: selectedLead.lng });
      const currentZoom = map.getZoom() ?? 12;
      if (currentZoom < 14) {
        map.setZoom(14);
      }
      return;
    }

    const fitKey = `${recenterSignal}:${leadsWithCoords.length}:${
      jobCoordinates ? `${jobCoordinates.latitude.toFixed(3)},${jobCoordinates.longitude.toFixed(3)}` : 'none'
    }`;
    if (fitKey === lastFitKeyRef.current) return;
    lastFitKeyRef.current = fitKey;

    if (leadsWithCoords.length === 1) {
      map.panTo({ lat: leadsWithCoords[0].lat, lng: leadsWithCoords[0].lng });
      map.setZoom(15);
      return;
    }

    if (leadsWithCoords.length > 1 && globalThis.google?.maps?.LatLngBounds) {
      const bounds = new globalThis.google.maps.LatLngBounds();
      for (const lead of leadsWithCoords) {
        bounds.extend({ lat: lead.lat, lng: lead.lng });
      }
      map.fitBounds(bounds, 48);
      return;
    }

    if (jobCoordinates) {
      map.panTo({ lat: jobCoordinates.latitude, lng: jobCoordinates.longitude });
      map.setZoom(12);
    }
  }, [map, leadsWithCoords, jobCoordinates, selectedLead, recenterSignal]);

  return null;
}

interface LiveGoogleMapCanvasProps {
  initialCenter: { lat: number; lng: number };
  sortedMarkers: Array<LeadRecord & { lat: number; lng: number }>;
  leadsWithCoords: Array<LeadRecord & { lat: number; lng: number }>;
  jobCoordinates?: { latitude: number; longitude: number };
  selectedLead: (LeadRecord & { lat: number; lng: number }) | null;
  selectedLeadId: string | null;
  selectedMarker: google.maps.marker.AdvancedMarkerElement | null;
  recenterSignal: number;
  onMarkerMount: (
    leadId: string,
    marker: google.maps.marker.AdvancedMarkerElement | null
  ) => void;
  onMarkerClick: (
    lead: LeadRecord,
    marker: google.maps.marker.AdvancedMarkerElement
  ) => void;
  onInfoClose: () => void;
  onReEnrichRow: (lead: LeadRecord) => Promise<void>;
}

function LiveGoogleMapCanvas({
  initialCenter,
  sortedMarkers,
  leadsWithCoords,
  jobCoordinates,
  selectedLead,
  selectedLeadId,
  selectedMarker,
  recenterSignal,
  onMarkerMount,
  onMarkerClick,
  onInfoClose,
  onReEnrichRow,
}: LiveGoogleMapCanvasProps) {
  const loadingStatus = useApiLoadingStatus();

  if (
    loadingStatus === APILoadingStatus.AUTH_FAILURE ||
    loadingStatus === APILoadingStatus.FAILED
  ) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center text-center px-6 py-8 space-y-2 bg-slate-50">
        <MapPin className="w-7 h-7 text-slate-400" aria-hidden="true" />
        <p className="text-sm font-semibold text-slate-800">
          Visual Google Map Temporarily Unavailable
        </p>
        <p className="text-xs text-slate-500 max-w-md leading-relaxed">
          Unable to initialize interactive Google Maps tiles in this browser session. Server-side discovery and Excel export continue to work automatically.
        </p>
      </div>
    );
  }

  return (
    <GoogleMap
      className="w-full h-full"
      defaultCenter={initialCenter}
      defaultZoom={12}
      mapId="DEMO_MAP_ID"
      gestureHandling="greedy"
      internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
    >
      <MapViewportController
        leadsWithCoords={leadsWithCoords}
        jobCoordinates={jobCoordinates}
        selectedLead={selectedLead}
        recenterSignal={recenterSignal}
      />

      {sortedMarkers.map((lead, idx) => (
        <LeadMarkerItem
          key={lead.id}
          lead={lead}
          isSelected={selectedLeadId === lead.id}
          zIndex={idx}
          onMarkerMount={onMarkerMount}
          onMarkerClick={onMarkerClick}
        />
      ))}

      {selectedLead && selectedMarker && (
        <InfoWindow
          anchor={selectedMarker}
          pixelOffset={[0, -4]}
          onCloseClick={onInfoClose}
        >
          <div className="max-w-[260px] p-1 text-xs text-slate-800 space-y-1.5">
            <div className="font-semibold text-slate-900 text-sm leading-snug">
              {selectedLead.name}
            </div>
            <div className="text-[11px] text-slate-500">
              {selectedLead.category} · {selectedLead.area}
            </div>
            {selectedLead.address !== 'Not Found' && (
              <p className="text-[11px] text-slate-600 leading-relaxed">
                {selectedLead.address}
              </p>
            )}
            <div className="pt-1 border-t border-slate-100 space-y-0.5 text-[11px]">
              <div>
                <span className="font-medium text-slate-500">Phone: </span>
                <span className="font-mono text-slate-800">{selectedLead.phone}</span>
              </div>
              <div className="break-all">
                <span className="font-medium text-slate-500">Email: </span>
                <span className="text-slate-800">{selectedLead.email}</span>
              </div>
              {selectedLead.website !== 'Not Found' && (
                <div className="truncate">
                  <span className="font-medium text-slate-500">Web: </span>
                  <a
                    href={selectedLead.website}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-slate-900 underline"
                  >
                    {selectedLead.website.replace(/^https?:\/\/(www\.)?/, '')}
                  </a>
                </div>
              )}
            </div>
            <div className="pt-1.5 flex items-center justify-between gap-2">
              {selectedLead.sourceUrl !== 'Not Found' ? (
                <a
                  href={selectedLead.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 hover:text-slate-950 underline"
                >
                  <span>Google Maps</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              ) : (
                <span />
              )}

              <button
                type="button"
                onClick={() => onReEnrichRow(selectedLead)}
                disabled={Boolean(selectedLead.isReEnriching)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-800 bg-slate-100 rounded hover:bg-slate-200 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3 h-3 ${selectedLead.isReEnriching ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Re-Search</span>
              </button>
            </div>
          </div>
        </InfoWindow>
      )}
    </GoogleMap>
  );
}

export function GoogleMapsExplorer({
  mapsApiConfigured,
  quotaExceeded,
  job,
  activeMapQuery,
  onActiveMapQueryChange,
  activeSubQueryProgress,
  isMapSearching,
  isPipelineRunning,
  onRunSingleMapSearch,
  onReEnrichRow,
  selectedLeadId,
  onSelectLeadId,
}: GoogleMapsExplorerProps) {
  const [selectedMarker, setSelectedMarker] =
    useState<google.maps.marker.AdvancedMarkerElement | null>(null);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const markerInstancesRef = useRef<
    Record<string, google.maps.marker.AdvancedMarkerElement | null>
  >({});

  const leadsWithCoords = useMemo(
    () =>
      (job?.leads ?? []).filter(
        (lead): lead is LeadRecord & { lat: number; lng: number } =>
          typeof lead.lat === 'number' &&
          typeof lead.lng === 'number' &&
          Number.isFinite(lead.lat) &&
          Number.isFinite(lead.lng)
      ),
    [job?.leads]
  );

  const sortedMarkers = useMemo(
    () => [...leadsWithCoords].sort((a, b) => b.lat - a.lat),
    [leadsWithCoords]
  );

  const selectedLead = useMemo(
    () => leadsWithCoords.find((l) => l.id === selectedLeadId) ?? null,
    [leadsWithCoords, selectedLeadId]
  );

  const handleMarkerMount = useCallback(
    (leadId: string, marker: google.maps.marker.AdvancedMarkerElement | null) => {
      if (marker) {
        markerInstancesRef.current[leadId] = marker;
        if (selectedLeadId === leadId) {
          setSelectedMarker(marker);
        }
      } else {
        delete markerInstancesRef.current[leadId];
      }
    },
    [selectedLeadId]
  );

  useEffect(() => {
    if (!selectedLead) {
      setSelectedMarker(null);
      return;
    }
    const mountedMarker = markerInstancesRef.current[selectedLead.id] ?? null;
    if (mountedMarker) {
      setSelectedMarker(mountedMarker);
    }
  }, [selectedLead]);

  const handleMarkerClick = useCallback(
    (lead: LeadRecord, marker: google.maps.marker.AdvancedMarkerElement) => {
      onSelectLeadId(lead.id);
      setSelectedMarker(marker);
    },
    [onSelectLeadId]
  );

  const handleInfoClose = useCallback(() => {
    onSelectLeadId(null);
    setSelectedMarker(null);
  }, [onSelectLeadId]);

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = activeMapQuery.trim();
    if (!trimmed || isMapSearching || isPipelineRunning) return;
    await onRunSingleMapSearch(trimmed);
  };

  const initialCenter = job?.coordinates
    ? { lat: job.coordinates.latitude, lng: job.coordinates.longitude }
    : leadsWithCoords[0]
      ? { lat: leadsWithCoords[0].lat, lng: leadsWithCoords[0].lng }
      : DEFAULT_CENTER;

  const isMapBlocked = !mapsApiConfigured || quotaExceeded;

  return (
    <section
      id="map-explorer"
      aria-labelledby="map-explorer-heading"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h2 id="map-explorer-heading" className="text-base font-semibold text-slate-900">
              Visual Google Maps Search &amp; Pin Collector
            </h2>
            {isMapSearching && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Searching Map</span>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Applies each planned query onto the live map search bar, drops verified pins, extracts phones &amp; websites, and queues Excel export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-slate-600 tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
            <span>{leadsWithCoords.length} plotted pins</span>
          </span>

          {leadsWithCoords.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onSelectLeadId(null);
                setRecenterSignal((c) => c + 1);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 transition-colors cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Fit All Pins</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Map Search Bar */}
      <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            id="map-search-input"
            type="text"
            aria-label="Google Maps search bar"
            value={activeMapQuery}
            onChange={(e) => onActiveMapQueryChange(e.target.value)}
            disabled={isPipelineRunning || isMapSearching}
            placeholder='Apply a single query on Google Maps (e.g., "dentists in Tondiarpet Chennai")'
            className="w-full h-10 pl-9 pr-3 text-xs sm:text-sm text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900 disabled:text-slate-600"
          />
        </div>

        <button
          type="submit"
          disabled={
            activeMapQuery.trim().length < 3 ||
            isPipelineRunning ||
            isMapSearching ||
            isMapBlocked
          }
          className="h-10 px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isMapSearching ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{isMapSearching ? 'Collecting Places...' : 'Search on Map & Collect'}</span>
        </button>
      </form>

      {activeSubQueryProgress && (
        <div className="px-3.5 py-2 rounded-lg bg-slate-900 text-slate-100 text-xs flex items-center justify-between gap-3">
          <span className="truncate font-medium">{activeSubQueryProgress}</span>
          <span className="font-mono tabular-nums text-emerald-400 whitespace-nowrap shrink-0">
            {leadsWithCoords.length} pins
          </span>
        </div>
      )}

      {/* Map Viewport (CF2 explicit CSS height + CF9 mapId + attribution override) */}
      <div
        data-testid="google-map-container"
        className="relative w-full h-[380px] lg:h-[430px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100"
      >
        {isMapBlocked ? (
          <div className="w-full h-full flex flex-col items-center justify-center text-center px-6 py-8 space-y-2 bg-slate-50">
            <MapPin className="w-7 h-7 text-slate-400" aria-hidden="true" />
            <p className="text-sm font-semibold text-slate-800">
              {!mapsApiConfigured
                ? 'Google Maps API Key Not Configured'
                : 'Visual Google Map Temporarily Unavailable'}
            </p>
            <p className="text-xs text-slate-500 max-w-md leading-relaxed">
              {quotaExceeded
                ? 'Google Maps Platform reached its quota limit. DeepLead Collector automatically switches to server-side public map and website contact discovery so your Excel workbook still completes cleanly.'
                : 'Unable to initialize interactive Google Maps tiles in this browser session. You can continue running full research sweeps above and exporting to Excel.'}
            </p>
          </div>
        ) : (
          <LiveGoogleMapCanvas
            initialCenter={initialCenter}
            sortedMarkers={sortedMarkers}
            leadsWithCoords={leadsWithCoords}
            jobCoordinates={job?.coordinates}
            selectedLead={selectedLead}
            selectedLeadId={selectedLeadId}
            selectedMarker={selectedMarker}
            recenterSignal={recenterSignal}
            onMarkerMount={handleMarkerMount}
            onMarkerClick={handleMarkerClick}
            onInfoClose={handleInfoClose}
            onReEnrichRow={onReEnrichRow}
          />
        )}
      </div>

      {/* Compact Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
            <span>Verified (Phone + Email)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-600" />
            <span>Partial (Phone or Email)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-600" />
            <span>Needs Review</span>
          </span>
        </div>
        <span>Click any pin on the map to inspect verified details</span>
      </div>
    </section>
  );
}
