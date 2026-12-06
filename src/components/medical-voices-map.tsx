"use client";

import { useMemo } from "react";
import { Sparkles } from "lucide-react";
import { escapeHtml } from "@/lib/format";
import { specialtyIcons } from "@/lib/site-content";
import { VoicesMap, type VoicesMapPoint } from "@/components/voices-map";
import type { MedicalVoice } from "@/lib/medical-voices";

type MedicalVoicesMapProps = {
  voices: MedicalVoice[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  resetViewTrigger?: number;
};

/**
 * Adatta le voci mediche al motore mappa generico: qui restano solo le
 * specificità editoriali (popup con struttura/città, icona della specialità).
 */
export function MedicalVoicesMap({
  voices,
  selectedId,
  onSelect,
  resetViewTrigger,
}: MedicalVoicesMapProps) {
  const points = useMemo<VoicesMapPoint[]>(
    () =>
      voices.map((voice) => ({
        id: voice.id,
        lng: voice.lng,
        lat: voice.lat,
        popupHtml: `<strong>${escapeHtml(voice.name)}</strong><br/><span>${escapeHtml(
          voice.institution,
        )} · ${escapeHtml(voice.city)}</span>`,
      })),
    [voices],
  );

  return (
    <VoicesMap
      points={points}
      selectedId={selectedId}
      onSelect={onSelect}
      resetViewTrigger={resetViewTrigger}
      // Italia: niente copie del mondo e inquadratura iniziale sullo stivale.
      initialView={{ center: [11.5, 43.8], zoom: 5.2 }}
      renderWorldCopies={false}
      renderActivePin={(id) => {
        const voice = voices.find((item) => item.id === id);
        const Icon = (voice && specialtyIcons[voice.specialtySlugs[0]]) || Sparkles;
        return <Icon className="size-6" aria-hidden />;
      }}
    />
  );
}
