import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LeadRecord, ResearchJob } from '../types/lead';

const CHENNAI: L.LatLngTuple = [13.0827, 80.2707];
const pin = L.divIcon({
  className: 'directory-pin', iconSize: [24, 32], iconAnchor: [12, 32], popupAnchor: [0, -30],
});
type LocatedLead = LeadRecord & { lat: number; lng: number };

function hasLocation(lead: LeadRecord): lead is LocatedLead {
  return typeof lead.lat === 'number' && Math.abs(lead.lat) <= 90 &&
    typeof lead.lng === 'number' && Math.abs(lead.lng) <= 180;
}

function placePopup(lead: LeadRecord): HTMLElement {
  const content = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = lead.name;
  content.append(title);
  for (const value of [lead.address !== 'Not Found' ? lead.address : lead.area, lead.phone]) {
    if (value && value !== 'Not Found') {
      const line = document.createElement('div');
      line.textContent = value;
      content.append(line);
    }
  }
  if (/^https?:\/\//i.test(lead.sourceUrl)) {
    const link = document.createElement('a');
    link.href = lead.sourceUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'View source listing';
    content.append(link);
  }
  return content;
}

interface Props {
  job: ResearchJob | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  focusRequest: number;
}

export function DirectoryMap({ job, selectedId, onSelect, focusRequest }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  const markers = useRef(new Map<string, L.Marker>());
  const lastView = useRef('');
  const [tileError, setTileError] = useState(false);
  const located = useMemo(() => (job?.leads ?? []).filter(hasLocation), [job?.leads]);
  const lat = job?.coordinates?.latitude;
  const lng = job?.coordinates?.longitude;

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const instance = L.map(element, { scrollWheelZoom: false }).setView(CHENNAI, 12);
    const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    });
    layer.on('tileerror', () => {
      if (!element.querySelector('img.leaflet-tile-loaded')) setTileError(true);
    });
    layer.on('tileload', () => setTileError(false));
    layer.addTo(instance);
    map.current = instance;
    tiles.current = layer;
    const observer = new ResizeObserver(() => instance.invalidateSize({ pan: false }));
    observer.observe(element);
    return () => {
      observer.disconnect();
      layer.off();
      instance.remove();
      markers.current.clear();
      map.current = null;
      tiles.current = null;
      lastView.current = '';
    };
  }, []);

  const fit = useCallback(() => {
    const instance = map.current;
    if (!instance) return;
    if (located.length) {
      const bounds = L.latLngBounds(located.map(p => [p.lat, p.lng] as L.LatLngTuple));
      instance.fitBounds(bounds, { padding: [28, 38], maxZoom: 15, animate: false });
    } else if (lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng)) {
      instance.setView([lat, lng], 13, { animate: false });
    } else {
      instance.setView(CHENNAI, 12, { animate: false });
    }
  }, [located, lat, lng]);

  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    const ids = new Set(located.map(lead => lead.id));
    for (const [id, marker] of markers.current) {
      if (!ids.has(id)) {
        marker.off().remove();
        markers.current.delete(id);
      }
    }
    for (const lead of located) {
      let marker = markers.current.get(lead.id);
      if (!marker) {
        marker = L.marker([lead.lat, lead.lng], { icon: pin, title: lead.name, alt: lead.name });
        marker.bindPopup(placePopup(lead), { maxWidth: 260 });
        marker.on('click', () => onSelect(lead.id));
        marker.addTo(instance);
        markers.current.set(lead.id, marker);
      } else {
        marker.setLatLng([lead.lat, lead.lng]).setPopupContent(placePopup(lead));
      }
    }
    const view = JSON.stringify([job?.id, lat, lng, located.map(p => [p.lat, p.lng])]);
    if (view !== lastView.current) {
      lastView.current = view;
      fit();
    }
  }, [located, job?.id, lat, lng, onSelect, fit]);

  useEffect(() => {
    const instance = map.current;
    const marker = selectedId ? markers.current.get(selectedId) : null;
    if (!instance || !marker) return;
    instance.setView(marker.getLatLng(), Math.max(15, instance.getZoom()), { animate: false });
    marker.openPopup();
  }, [selectedId, focusRequest]);

  return (
    <section id="map-explorer" aria-labelledby="map-explorer-heading" className="scroll-mt-20 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 id="map-explorer-heading" className="text-base font-semibold">Map View</h2>
          <p className="mt-1 text-xs text-slate-600" aria-live="polite">
            {job ? `${located.length} mapped ${located.length === 1 ? 'listing' : 'listings'}` : 'Search for businesses to see their locations on the map.'}
          </p>
        </div>
        {located.length > 0 && <button type="button" onClick={() => {
          onSelect(null);
          map.current?.closePopup();
          fit();
        }} className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold">Fit all pins</button>}
      </div>
      <div ref={container} role="region" aria-label="Business locations map" className="directory-map relative isolate rounded-lg border border-slate-200" />
      {tileError && <div role="status" className="mt-2 text-sm">
        Map tiles could not load. <button type="button" className="underline" onClick={() => tiles.current?.redraw()}>Retry map</button>
      </div>}
    </section>
  );
}
