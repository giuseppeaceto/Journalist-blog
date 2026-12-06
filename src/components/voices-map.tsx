"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Map as MapLibreMap,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type GeoJSONSource,
  type Map as MapLibreMapType,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { FeatureCollection, Point } from "geojson";

// Basemap CARTO Positron: stile vettoriale leggero (55 layer, senza 3D né rilievo
// raster). Resta MapLibre: cambia solo la sorgente dello stile.
const STYLE_URL = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

const SOURCE_ID = "voices";
const CIRCLE_LAYER_ID = "voices-circles";
const HALO_LAYER_ID = "voices-halo";

/** Un pin della mappa: identifica la voce, la sua posizione e la popup al click. */
export type VoicesMapPoint = {
  id: string;
  lng: number;
  lat: number;
  /** HTML della popup mostrata al click sul pin (già sanificato a monte). */
  popupHtml: string;
};

type VoicesMapProps = {
  points: VoicesMapPoint[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Vista iniziale della mappa: centro [lng, lat] e zoom. */
  initialView: { center: [number, number]; zoom: number };
  /** Copie del mondo: false per mappe locali (es. solo Italia). */
  renderWorldCopies?: boolean;
  resetViewTrigger?: number;
  /** Badge del pin attivo, proiettato come elemento DOM sopra il layer GPU. */
  renderActivePin?: (id: string) => ReactNode;
  className?: string;
};

/**
 * I pin sono disegnati come un unico layer vettoriale su GPU invece che come
 * altrettanti elementi DOM: MapLibre riscriveva il transform di ogni marker a ogni
 * frame di pan/zoom, causando gli scatti su mobile.
 */
function toFeatureCollection(points: VoicesMapPoint[]): FeatureCollection<Point, { id: string }> {
  return {
    type: "FeatureCollection",
    features: points.map((point) => ({
      type: "Feature",
      id: point.id,
      properties: { id: point.id },
      geometry: { type: "Point", coordinates: [point.lng, point.lat] },
    })),
  };
}

/** Vista che inquadra un insieme di punti: zoom su uno solo, fitBounds su più d'uno. */
function framePoints(map: MapLibreMapType, points: VoicesMapPoint[], padding: number) {
  if (points.length === 0) return;

  if (points.length === 1) {
    map.easeTo({ center: [points[0].lng, points[0].lat], zoom: 10, duration: 500 });
    return;
  }

  const lngs = points.map((point) => point.lng);
  const lats = points.map((point) => point.lat);
  map.fitBounds(
    [
      [Math.min(...lngs), Math.min(...lats)],
      [Math.max(...lngs), Math.max(...lats)],
    ],
    { padding, maxZoom: 11, duration: 600 },
  );
}

export function VoicesMap({
  points,
  selectedId,
  onSelect,
  initialView,
  renderWorldCopies = true,
  resetViewTrigger,
  renderActivePin,
  className = "",
}: VoicesMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMapType | null>(null);
  const readyRef = useRef(false);
  const popupRef = useRef<Popup | null>(null);
  const openPopupIdRef = useRef<string | null>(null);
  const hoveredIdRef = useRef<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const onSelectRef = useRef(onSelect);
  const pointsRef = useRef(points);
  const selectedIdRef = useRef(selectedId);
  // Letti solo alla creazione della mappa: bastano i valori iniziali.
  const initialViewRef = useRef(initialView);
  const worldCopiesRef = useRef(renderWorldCopies);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    pointsRef.current = points;
  }, [points]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  // Badge del pin attivo: un unico elemento DOM proiettato sulla mappa, quindi
  // nessun impatto sulle performance dei pin GPU.
  const selectedPoint = points.find((point) => point.id === selectedId) ?? null;
  const activePinRef = useRef<HTMLDivElement>(null);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    const map = mapRef.current;
    const element = activePinRef.current;
    if (!map || !element || !selectedPoint) return;

    const place = () => {
      const projected = map.project([selectedPoint.lng, selectedPoint.lat]);
      element.style.transform = `translate3d(${projected.x}px, ${projected.y}px, 0)`;
    };

    place();
    map.on("move", place);
    return () => {
      map.off("move", place);
    };
  }, [selectedPoint, mapReady]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

    const map = new MapLibreMap({
      container: containerRef.current,
      style: STYLE_URL,
      center: initialViewRef.current.center,
      zoom: initialViewRef.current.zoom,
      renderWorldCopies: worldCopiesRef.current,
      // Niente crossfade dei tile: meno lavoro per frame.
      fadeDuration: 0,
      attributionControl: { compact: true },
    });

    // In basso a destra: in alto finirebbero sotto l'header fisso del sito durante lo scroll.
    map.addControl(new NavigationControl({ showCompass: false }), "bottom-right");
    mapRef.current = map;
    setMapReady(true);

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(containerRef.current);

    // Popup condivisa e creata solo al primo click: evita di costruire 100+ nodi
    // che spesso non vengono mai aperti.
    const openPopup = (point: VoicesMapPoint) => {
      if (!popupRef.current) {
        popupRef.current = new Popup({
          offset: 30,
          closeButton: false,
          maxWidth: "240px",
          className: "voices-map-popup",
        });
      }

      // Click sullo stesso pin = chiude (come il comportamento nativo di MapLibre).
      if (openPopupIdRef.current === point.id) {
        popupRef.current.remove();
        openPopupIdRef.current = null;
        return;
      }

      popupRef.current
        .setLngLat([point.lng, point.lat])
        .setHTML(point.popupHtml)
        .addTo(map);
      openPopupIdRef.current = point.id;
    };

    const clearHover = () => {
      const id = hoveredIdRef.current;
      if (id !== null) {
        map.setFeatureState({ source: SOURCE_ID, id }, { hover: false });
        hoveredIdRef.current = null;
      }
    };

    const handleLoad = () => {
      map.addSource(SOURCE_ID, {
        type: "geojson",
        data: toFeatureCollection(pointsRef.current),
        // Rende `feature.id` uguale a `properties.id`, requisito per il feature-state.
        promoteId: "id",
      });

      // Alone del pin attivo: raggio 0 quando nessun pin è selezionato.
      map.addLayer({
        id: HALO_LAYER_ID,
        type: "circle",
        source: SOURCE_ID,
        paint: {
          "circle-radius": ["case", ["boolean", ["feature-state", "active"], false], 34, 0],
          "circle-color": "rgba(148, 31, 90, 0.22)",
          "circle-blur": 0.5,
        },
      });

      // Pin base (non selezionati): il pin attivo è disegnato come badge DOM sopra
      // la mappa, così non viene mai coperto dagli altri pin.
      map.addLayer({
        id: CIRCLE_LAYER_ID,
        type: "circle",
        source: SOURCE_ID,
        paint: {
          "circle-radius": ["case", ["boolean", ["feature-state", "hover"], false], 8, 6],
          "circle-color": "#941f5a",
          "circle-stroke-width": ["case", ["boolean", ["feature-state", "hover"], false], 3, 2.4],
          "circle-stroke-color": "#fffcf8",
        },
      });

      readyRef.current = true;

      // Un unico handler: se il click cade su un pin lo gestiamo qui, altrimenti
      // chiudiamo la popup. Così non serve coordinare due listener concorrenti.
      map.on("click", (event) => {
        const hit = map.queryRenderedFeatures(event.point, { layers: [CIRCLE_LAYER_ID] })[0];
        if (hit) {
          const id = hit.properties?.id as string | undefined;
          const point = id ? pointsRef.current.find((item) => item.id === id) : undefined;
          if (point) {
            onSelectRef.current(point.id);
            openPopup(point);
          }
          return;
        }

        popupRef.current?.remove();
        openPopupIdRef.current = null;
      });

      map.on("mousemove", CIRCLE_LAYER_ID, (event) => {
        if (!event.features?.length) return;
        map.getCanvas().style.cursor = "pointer";

        const id = event.features[0].properties?.id as string | undefined;
        if (!id || hoveredIdRef.current === id) return;

        clearHover();
        hoveredIdRef.current = id;
        map.setFeatureState({ source: SOURCE_ID, id }, { hover: true });
      });

      map.on("mouseleave", CIRCLE_LAYER_ID, () => {
        map.getCanvas().style.cursor = "";
        clearHover();
      });

      if (selectedIdRef.current) {
        activeIdRef.current = selectedIdRef.current;
        map.setFeatureState({ source: SOURCE_ID, id: selectedIdRef.current }, { active: true });
      }
    };

    if (map.isStyleLoaded()) {
      handleLoad();
    } else {
      map.once("load", handleLoad);
    }

    return () => {
      resizeObserver.disconnect();
      popupRef.current?.remove();
      popupRef.current = null;
      readyRef.current = false;
      hoveredIdRef.current = null;
      activeIdRef.current = null;
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const apply = () => {
      const source = map.getSource(SOURCE_ID) as GeoJSONSource | undefined;
      // setData conserva il feature-state delle feature con lo stesso id: spegniamo
      // l'hover prima di sostituire i dati per non lasciare pin "accesi" a vuoto.
      if (hoveredIdRef.current !== null) {
        map.setFeatureState({ source: SOURCE_ID, id: hoveredIdRef.current }, { hover: false });
        hoveredIdRef.current = null;
      }
      map.getCanvas().style.cursor = "";
      source?.setData(toFeatureCollection(points));
      framePoints(map, points, 56);
    };

    if (readyRef.current) {
      apply();
    } else {
      map.once("load", apply);
    }
  }, [points]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applyActive = () => {
      const previous = activeIdRef.current;
      if (previous && previous !== selectedId) {
        map.setFeatureState({ source: SOURCE_ID, id: previous }, { active: false });
      }
      activeIdRef.current = selectedId;
      if (selectedId) {
        map.setFeatureState({ source: SOURCE_ID, id: selectedId }, { active: true });
      }
    };

    if (readyRef.current) {
      applyActive();
    } else {
      map.once("load", applyActive);
    }

    if (!selectedId) return;
    const point = points.find((item) => item.id === selectedId);
    if (!point) return;
    map.easeTo({
      center: [point.lng, point.lat],
      zoom: Math.max(map.getZoom(), 8.5),
      duration: 500,
    });
  }, [selectedId, points]);

  useEffect(() => {
    if (!resetViewTrigger) return;
    const map = mapRef.current;
    if (!map) return;
    framePoints(map, points, 70);
  }, [resetViewTrigger, points]);

  return (
    <div className={`voices-map relative h-full w-full ${className}`}>
      <div ref={containerRef} className="h-full w-full" />

      {/* Pin attivo: badge sopra la mappa, sempre in primo piano */}
      {selectedPoint && renderActivePin && (
        <div
          ref={activePinRef}
          style={{ transform: "translate3d(-9999px, -9999px, 0)" }}
          className="pointer-events-none absolute left-0 top-0 z-10"
        >
          <span className="flex size-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-accent text-white ring-4 ring-white shadow-lg">
            {renderActivePin(selectedPoint.id)}
          </span>
        </div>
      )}
    </div>
  );
}
