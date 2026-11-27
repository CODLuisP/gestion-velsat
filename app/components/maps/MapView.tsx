"use client";

import { ReactNode, useEffect, useRef } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";

export type VehiculoMapa = {
  id: string;
  placa: string;
  lat: number;
  lng: number;
};

type Props = {
  vehiculos: VehiculoMapa[];
  selectedId: string | null;
  // Cambia cada vez que se pide centrar el mapa (aunque sea la misma unidad)
  focusKey: number;
  onSelect: (id: string) => void;
  // Contenido superpuesto al mapa (se mantiene visible en pantalla completa)
  children?: ReactNode;
};

const ZOOM_FOCO = 16;
// Desde este zoom ya no se agrupan las unidades
const ZOOM_SIN_AGRUPAR = 16;

// Capas de Google Maps (lyrs: m = mapa, s = satélite, y = híbrido, p = relieve, r = tráfico)
const googleLayer = (L: typeof Leaflet, lyrs: string) =>
  L.tileLayer(`https://mt{s}.google.com/vt/lyrs=${lyrs}&hl=es&x={x}&y={y}&z={z}`, {
    subdomains: "0123",
    maxZoom: 21,
    maxNativeZoom: 20,
    attribution: "© Google",
  });

const CAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>`;
const EXPAND_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>`;
const SHRINK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>`;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export default function MapView({ vehiculos, selectedId, focusKey, onSelect, children }: Props) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const LRef = useRef<typeof Leaflet | null>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const clusterRef = useRef<Leaflet.MarkerClusterGroup | null>(null);
  const markersRef = useRef(new Map<string, Leaflet.Marker>());
  const iconKeysRef = useRef(new Map<string, string>());
  const encuadradoRef = useRef(false);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  const crearIcono = (L: typeof Leaflet, placa: string, activo: boolean) =>
    L.divIcon({
      className: "",
      iconSize: [28, 28],
      iconAnchor: [14, 14],
      html: `<div class="vs-marker${activo ? " vs-marker--activo" : ""}">
               <span class="vs-marker__placa">${escapeHtml(placa)}</span>
               <span class="vs-marker__icono">${CAR_SVG}</span>
             </div>`,
    });

  // Inicializar mapa una sola vez
  useEffect(() => {
    let cancelado = false;
    const markers = markersRef.current;
    const iconKeys = iconKeysRef.current;
    const wrapper = wrapperRef.current;
    let onFullscreenChange: (() => void) | null = null;

    (async () => {
      const mod = await import("leaflet");
      // El plugin de agrupación se registra sobre el objeto global L
      const L = ((mod as unknown as { default?: typeof Leaflet }).default ?? mod) as typeof Leaflet;
      (window as unknown as { L: typeof Leaflet }).L = L;
      await import("leaflet.markercluster");
      if (cancelado || !containerRef.current || mapRef.current) return;

      LRef.current = L;
      const map = L.map(containerRef.current, { zoomControl: false }).setView(
        [-9.19, -75.0152],
        6
      );

      // ----- Capas -----
      const capas: Record<string, Leaflet.TileLayer> = {
        Mapa: googleLayer(L, "m"),
        "Satélite": googleLayer(L, "s"),
        "Híbrido": googleLayer(L, "y"),
        Relieve: googleLayer(L, "p"),
        OpenStreetMap: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: "© OpenStreetMap contributors",
          maxZoom: 21,
          maxNativeZoom: 19,
        }),
      };
      capas.Mapa.addTo(map);
      L.control.layers(capas, undefined, { position: "topright", collapsed: false }).addTo(map);

      // ----- Pantalla completa -----
      const Fullscreen = L.Control.extend({
        onAdd() {
          const div = L.DomUtil.create("div", "leaflet-bar");
          const btn = L.DomUtil.create("a", "vs-fullscreen", div) as HTMLAnchorElement;
          btn.href = "#";
          btn.title = "Pantalla completa";
          btn.setAttribute("role", "button");
          btn.innerHTML = EXPAND_SVG;
          L.DomEvent.disableClickPropagation(div);
          L.DomEvent.on(btn, "click", (e) => {
            L.DomEvent.preventDefault(e);
            if (document.fullscreenElement) document.exitFullscreen();
            else wrapper?.requestFullscreen();
          });
          onFullscreenChange = () => {
            const activo = document.fullscreenElement === wrapper;
            btn.innerHTML = activo ? SHRINK_SVG : EXPAND_SVG;
            btn.title = activo ? "Salir de pantalla completa" : "Pantalla completa";
            map.invalidateSize();
          };
          document.addEventListener("fullscreenchange", onFullscreenChange);
          return div;
        },
      });
      new Fullscreen({ position: "topright" }).addTo(map);

      L.control.zoom({ position: "topright" }).addTo(map);

      // ----- Agrupación de unidades -----
      clusterRef.current = L.markerClusterGroup({
        chunkedLoading: true,
        showCoverageOnHover: false,
        spiderfyOnMaxZoom: true,
        disableClusteringAtZoom: ZOOM_SIN_AGRUPAR,
        maxClusterRadius: 60,
        iconCreateFunction: (cluster) => {
          const n = cluster.getChildCount();
          const tam = n < 10 ? 34 : n < 100 ? 40 : 48;
          return L.divIcon({
            className: "",
            iconSize: [tam, tam],
            html: `<div class="vs-cluster" style="width:${tam}px;height:${tam}px">${n}</div>`,
          });
        },
      }).addTo(map);

      mapRef.current = map;
      // Fuerza el render de markers ahora que el mapa existe
      containerRef.current.dispatchEvent(new Event("vs-map-ready"));
    })();

    return () => {
      cancelado = true;
      if (onFullscreenChange) document.removeEventListener("fullscreenchange", onFullscreenChange);
      mapRef.current?.remove();
      mapRef.current = null;
      clusterRef.current = null;
      markers.clear();
      iconKeys.clear();
      encuadradoRef.current = false;
    };
  }, []);

  // Sincronizar markers con la lista de vehículos
  useEffect(() => {
    const sync = () => {
      const L = LRef.current;
      const map = mapRef.current;
      const cluster = clusterRef.current;
      if (!L || !map || !cluster) return;

      const markers = markersRef.current;
      const iconKeys = iconKeysRef.current;
      const vigentes = new Set<string>();
      const nuevos: Leaflet.Marker[] = [];

      for (const v of vehiculos) {
        vigentes.add(v.id);
        const activo = v.id === selectedId;
        const clave = `${v.placa}|${activo}`;
        const existente = markers.get(v.id);

        if (existente) {
          const pos = existente.getLatLng();
          if (pos.lat !== v.lat || pos.lng !== v.lng) {
            // Reinsertar para que el grupo recalcule su posición
            cluster.removeLayer(existente);
            existente.setLatLng([v.lat, v.lng]);
            cluster.addLayer(existente);
          }
          // Solo se rehace el icono si cambió la placa o la selección
          if (iconKeys.get(v.id) !== clave) {
            iconKeys.set(v.id, clave);
            existente.setIcon(crearIcono(L, v.placa, activo));
            existente.setZIndexOffset(activo ? 1000 : 0);
          }
        } else {
          iconKeys.set(v.id, clave);
          const marker = L.marker([v.lat, v.lng], {
            icon: crearIcono(L, v.placa, activo),
            zIndexOffset: activo ? 1000 : 0,
          }).on("click", () => onSelectRef.current(v.id));
          markers.set(v.id, marker);
          nuevos.push(marker);
        }
      }

      if (nuevos.length) cluster.addLayers(nuevos);

      const eliminados: Leaflet.Marker[] = [];
      for (const [id, marker] of markers) {
        if (!vigentes.has(id)) {
          eliminados.push(marker);
          markers.delete(id);
          iconKeys.delete(id);
        }
      }
      if (eliminados.length) cluster.removeLayers(eliminados);

      // Encuadrar todas las unidades la primera vez que llegan
      if (!encuadradoRef.current && vehiculos.length > 0) {
        encuadradoRef.current = true;
        map.fitBounds(
          L.latLngBounds(vehiculos.map((v) => [v.lat, v.lng] as [number, number])),
          { padding: [40, 40], maxZoom: 14 }
        );
      }
    };

    sync();
    const el = containerRef.current;
    el?.addEventListener("vs-map-ready", sync);
    return () => el?.removeEventListener("vs-map-ready", sync);
  }, [vehiculos, selectedId]);

  // Centrar en la unidad seleccionada (el zoom de foco ya la saca de su grupo)
  useEffect(() => {
    if (!focusKey || !selectedId) return;
    const map = mapRef.current;
    const v = vehiculos.find((x) => x.id === selectedId);
    if (!map || !v) return;
    map.flyTo([v.lat, v.lng], Math.max(map.getZoom(), ZOOM_FOCO), { duration: 0.8 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  return (
    <div ref={wrapperRef} className="relative w-full h-full bg-[#161719]">
      <div ref={containerRef} className="w-full h-full" />
      {children}
      <style>{`
        .vs-marker {
          position: relative;
          width: 28px;
          height: 28px;
        }
        .vs-marker__icono {
          width: 28px;
          height: 28px;
          border-radius: 9999px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: #ffffff;
          color: #6B7280;
          border: 2px solid #D1D5DB;
          box-shadow: 0 1px 4px rgba(0,0,0,0.3);
          cursor: pointer;
        }
        .vs-marker--activo .vs-marker__icono {
          background: #F05A28;
          color: #ffffff;
          border-color: #ffffff;
        }
        .vs-marker__placa {
          position: absolute;
          bottom: 100%;
          left: 50%;
          transform: translateX(-50%);
          margin-bottom: 2px;
          white-space: nowrap;
          font-size: 11px;
          font-weight: 600;
          color: #1F2937;
          text-shadow: 0 0 3px #fff, 0 0 3px #fff, 0 0 3px #fff;
          pointer-events: none;
        }
        .vs-cluster {
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 9999px;
          background: rgba(240, 90, 40, 0.9);
          color: #ffffff;
          font-size: 13px;
          font-weight: 700;
          border: 3px solid rgba(255, 255, 255, 0.85);
          box-shadow: 0 0 0 5px rgba(240, 90, 40, 0.25), 0 2px 6px rgba(0,0,0,0.3);
          cursor: pointer;
        }
        .vs-fullscreen {
          display: flex !important;
          align-items: center;
          justify-content: center;
          color: #333 !important;
        }
      `}</style>
    </div>
  );
}
