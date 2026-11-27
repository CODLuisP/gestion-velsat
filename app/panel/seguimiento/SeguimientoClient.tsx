"use client";

import useSWR from "swr";
import { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import dynamic from "next/dynamic";
import { Car, Search, X } from "lucide-react";
import { VehiculoConDescon } from "@/app/interfaces/vehiculo.interface";
import { Role } from "@/app/constants/roles";
import { getUnidadesConexApi } from "@/app/services/unidadesConexApi";
import { getTiempoDesconexion } from "@/app/components/fecha/UnixNormal";
import PanelHeader from "@/app/components/nav/PanelHeader";
import type { VehiculoMapa } from "@/app/components/maps/MapView";

const MapView = dynamic(() => import("@/app/components/maps/MapView"), { ssr: false });

type Props = {
  role: Role;
};

type Unidad = VehiculoConDescon & { id: string; lat: number; lng: number };

const REFRESCO_MS = 60 * 1000;

const idUnidad = (u: VehiculoConDescon) => `${u.accountID}|${u.deviceID}`;

const formatearFecha = (unix: number) => {
  const d = new Date(Number(unix) * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}, ${p(d.getHours())}:${p(
    d.getMinutes()
  )}:${p(d.getSeconds())}`;
};

// Dirección a partir de coordenadas (OpenStreetMap / Nominatim), con caché en memoria
const cacheDirecciones = new Map<string, string>();

async function obtenerDireccion(lat: number, lng: number, signal: AbortSignal) {
  const clave = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  const cacheada = cacheDirecciones.get(clave);
  if (cacheada) return cacheada;

  const res = await fetch(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=es&lat=${lat}&lon=${lng}`,
    { signal }
  );
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const data = await res.json();

  const a = data.address ?? {};
  const partes = [
    a.road ?? a.pedestrian ?? a.neighbourhood,
    a.city ?? a.town ?? a.village ?? a.suburb ?? a.county,
    a.state ?? a.region,
    a.country_code?.toUpperCase(),
  ].filter(Boolean);

  const direccion = partes.length > 1 ? partes.join(", ") : data.display_name ?? "Sin dirección";
  cacheDirecciones.set(clave, direccion);
  return direccion;
}

export default function SeguimientoClient({ role }: Props) {
  const [busqueda, setBusqueda] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [direccion, setDireccion] = useState<{ clave: string; texto: string } | null>(null);
  const [, setTick] = useState(0);

  const api = getUnidadesConexApi(role);
  const fetchUnidades = async () => {
    const res = await axios.get<VehiculoConDescon[]>(api.listUnidadesConex);
    return res.data;
  };

  const { data: vehiculosConex = [], isLoading } = useSWR(
    role ? ["unidadesConex", role] : null,
    fetchUnidades,
    { revalidateOnFocus: false, keepPreviousData: true, refreshInterval: REFRESCO_MS }
  );

  // Recalcula "En línea / hace X" cada 30 s aunque no lleguen datos nuevos
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30 * 1000);
    return () => clearInterval(t);
  }, []);

  // Solo unidades con coordenadas válidas
  const unidades = useMemo<Unidad[]>(
    () =>
      vehiculosConex
        .map((u) => ({
          ...u,
          id: idUnidad(u),
          lat: Number(u.lastValidLatitude),
          lng: Number(u.lastValidLongitude),
        }))
        .filter(
          (u) =>
            Number.isFinite(u.lat) &&
            Number.isFinite(u.lng) &&
            !(u.lat === 0 && u.lng === 0) &&
            Math.abs(u.lat) <= 90 &&
            Math.abs(u.lng) <= 180
        )
        .sort((a, b) => a.deviceID.localeCompare(b.deviceID)),
    [vehiculosConex]
  );

  const unidadesFiltradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return unidades;
    return unidades.filter((u) =>
      [u.deviceID, u.accountID, u.imeiNumber].join(" ").toLowerCase().includes(q)
    );
  }, [busqueda, unidades]);

  const vehiculosMapa = useMemo<VehiculoMapa[]>(
    () => unidades.map((u) => ({ id: u.id, placa: u.deviceID, lat: u.lat, lng: u.lng })),
    [unidades]
  );

  const seleccionada = unidades.find((u) => u.id === selectedId) ?? null;

  // Buscar la dirección de la unidad seleccionada
  const latSel = seleccionada?.lat;
  const lngSel = seleccionada?.lng;
  useEffect(() => {
    if (latSel === undefined || lngSel === undefined) return;
    const ctrl = new AbortController();
    const clave = `${latSel},${lngSel}`;
    obtenerDireccion(latSel, lngSel, ctrl.signal)
      .then((texto) => setDireccion({ clave, texto }))
      .catch((e) => {
        if (e.name !== "AbortError") setDireccion({ clave, texto: "No disponible" });
      });
    return () => ctrl.abort();
  }, [latSel, lngSel]);

  const seleccionar = (id: string) => {
    setSelectedId(id);
    setFocusKey((n) => n + 1);
  };

  const listaRef = useRef<HTMLDivElement | null>(null);

  // Al hacer clic en un marcador, llevar la unidad a la vista en la lista
  useEffect(() => {
    if (!selectedId) return;
    listaRef.current
      ?.querySelector(`[data-id="${CSS.escape(selectedId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#121214]">
      {/* ---------- HEADER (68px) ---------- */}
      <PanelHeader
        title={
          <span>
            Seguimiento de <span className="text-[#F05A28]">Unidades</span>
          </span>
        }
        subtitle={`${unidades.length} unidades en el mapa`}
        role={role}
      />

      {/* ---------- CONTENIDO ---------- */}
      <div className="flex-1 min-h-0 p-6 overflow-hidden">
        <div className="h-full flex rounded-[12px] overflow-hidden border border-[#26272B] bg-[#161719]">
          {/* ---------- LISTA ---------- */}
          <aside className="w-[320px] shrink-0 flex flex-col min-h-0 bg-[#1C1C1E] border-r border-[#26272B]">
            <div className="p-3 border-b border-[#26272B]">
              <div className="relative">
                <Search
                  size={15}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-[#76777C] pointer-events-none"
                />
                <input
                  type="search"
                  placeholder="Buscar dispositivos"
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  className="w-full h-[38px] pl-9 pr-3.5 bg-[#121214] border border-[#2D2E32] rounded-[8px] text-[13px] text-[#ECECEE] placeholder-[#76777C] outline-none transition-colors focus:border-[#F05A28]"
                />
              </div>
            </div>

            <div ref={listaRef} className="flex-1 min-h-0 overflow-y-auto">
              {isLoading && unidades.length === 0 ? (
                <p className="p-4 text-[13px] text-[#76777C]">Cargando unidades...</p>
              ) : unidadesFiltradas.length === 0 ? (
                <p className="p-4 text-[13px] text-[#76777C]">No se encontraron unidades.</p>
              ) : (
                unidadesFiltradas.map((u) => (
                  <ItemUnidad
                    key={u.id}
                    unidad={u}
                    activa={u.id === selectedId}
                    onClick={() => seleccionar(u.id)}
                  />
                ))
              )}
            </div>
          </aside>

          {/* ---------- MAPA ---------- */}
          <div className="relative flex-1 min-w-0">
            <MapView
              vehiculos={vehiculosMapa}
              selectedId={selectedId}
              focusKey={focusKey}
              onSelect={seleccionar}
            >
            {seleccionada && (
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-[1000] w-[300px] max-w-[calc(100%-32px)] rounded-[6px] bg-[#1C1C1E] border border-[#2D2E32] shadow-xl text-[13px]">
                <div className="flex items-center justify-between px-4 py-3 border-b border-[#2D2E32]">
                  <span className="font-semibold text-[#ECECEE]">{seleccionada.deviceID}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    aria-label="Cerrar"
                    className="text-[#9B9CA1] hover:text-[#ECECEE] cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>
                <dl className="grid grid-cols-[80px_1fr] gap-x-3 gap-y-2.5 px-4 py-3">
                  <dt className="text-[#9B9CA1]">Hora</dt>
                  <dd className="text-[#ECECEE]">{formatearFecha(seleccionada.lastGPSTimestamp)}</dd>
                  <dt className="text-[#9B9CA1]">Dirección</dt>
                  <dd className="text-[#ECECEE]">{direccion?.clave === `${seleccionada.lat},${seleccionada.lng}`
                      ? direccion.texto
                      : "Buscando dirección..."}</dd>
                  <dt className="text-[#9B9CA1]">Velocidad</dt>
                  <dd className="text-[#ECECEE]">
                    {Number(seleccionada.lastValidSpeed || 0).toFixed(2)} km/h
                  </dd>
                </dl>
              </div>
            )}
            </MapView>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- ITEM DE LA LISTA ---------- */
function ItemUnidad({
  unidad,
  activa,
  onClick,
}: {
  unidad: Unidad;
  activa: boolean;
  onClick: () => void;
}) {
  const t = getTiempoDesconexion(unidad.lastGPSTimestamp);

  return (
    <button
      type="button"
      data-id={unidad.id}
      onClick={onClick}
      className={`w-full flex items-center gap-3.5 px-4 py-3 text-left transition-colors cursor-pointer border-l-2 ${
        activa
          ? "bg-[#26272B] border-[#F05A28]"
          : "border-transparent hover:bg-[#212226]"
      }`}
    >
      <span
        className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center ${
          activa ? "bg-[#F05A28] text-white" : "bg-[#3A3B40] text-[#CFCFD3]"
        }`}
      >
        <Car size={18} />
      </span>
      <span className="min-w-0">
        <span className="block text-[14px] text-[#ECECEE] truncate">{unidad.deviceID}</span>
        <span className="block text-[12px] text-[#9B9CA1] truncate">
          {unidad.accountID} •{" "}
          {t.isConnected ? (
            <span className="text-[#4ADE80]">En línea</span>
          ) : (
            <span className={t.days >= 1 ? "text-[#F87171]" : "text-[#9B9CA1]"}>
              hace {t.days}D {t.hours}H {t.minutes}M
            </span>
          )}
        </span>
      </span>
    </button>
  );
}
