import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TravelVoicesExplorer } from "@/components/travel-voices-explorer";
import { travelVoices } from "@/lib/travel-voices";
import { getFeaturedImageBySlug } from "@/lib/wordpress";

type Props = {
  params: Promise<{ slug: string }>;
};

export const revalidate = 300;

export const metadata: Metadata = {
  title: "Mappa dei viaggi",
  description:
    "Geografia editoriale interattiva dei reportage di viaggio di Nadia Clementi: tappa per tappa, dai luoghi italiani ai grandi viaggi nel mondo.",
};

export default async function RubricaMappaPage({ params }: Props) {
  const { slug } = await params;
  if (slug !== "viaggi") notFound();

  const images = await getFeaturedImageBySlug(travelVoices.map((voice) => voice.articleSlug));

  return (
    <>
      {/* Preconnect al provider di tile/stile: risparmia l'handshake prima che la mappa parta. */}
      <link rel="preconnect" href="https://basemaps.cartocdn.com" crossOrigin="anonymous" />
      <link rel="dns-prefetch" href="https://basemaps.cartocdn.com" />

      {/* Layout "mappa-app": la mappa occupa l'intera viewport, l'header flotta
          sopra e i pannelli di ricerca/elenco sono floating. */}
      <div className="h-dvh w-full">
        <TravelVoicesExplorer voices={travelVoices} images={images} />
      </div>
    </>
  );
}
