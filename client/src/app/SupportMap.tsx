import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { SupportResource } from '@shared/planning';

/** OpenStreetMap with a pin for each service that has a location, and the student's position if shared. */
export default function SupportMap({ resources, here }: { resources: SupportResource[]; here: { lat: number; lng: number } | null }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  useEffect(() => {
    if (!box.current || map.current) return;
    map.current = L.map(box.current, { zoomControl: true, attributionControl: true, scrollWheelZoom: false }).setView([-1.286, 36.82], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap contributors' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current?.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    const m = map.current; const g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    const pts: L.LatLngExpression[] = [];
    for (const r of resources) {
      if (r.latitude === null || r.longitude === null) continue;
      pts.push([r.latitude, r.longitude]);
      L.circleMarker([r.latitude, r.longitude], { radius: 8, color: '#0F3D2E', weight: 2, fillColor: '#1F7A55', fillOpacity: 0.9 })
        .bindTooltip(r.name).addTo(g);
    }
    if (here) {
      pts.push([here.lat, here.lng]);
      L.circleMarker([here.lat, here.lng], { radius: 7, color: '#fff', weight: 3, fillColor: '#E3A82B', fillOpacity: 1 }).bindTooltip('You').addTo(g);
    }
    if (pts.length > 1) m.fitBounds(L.latLngBounds(pts), { padding: [28, 28], maxZoom: 14 });
    else if (pts.length === 1) m.setView(pts[0]!, 14);
  }, [resources, here]);
  return <div ref={box} className="h-full w-full" role="region" aria-label="Map of support services" />;
}
