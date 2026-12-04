import manifest from "@/lib/audio-manifest.json";

export type ArticleAudio = {
  file: string;
  voiceId?: string;
  modelId?: string;
  /** Numero di caratteri inviati a ElevenLabs per generare l'audio. */
  characters?: number;
  /** Durata stimata in secondi: il player legge comunque quella reale dall'audio. */
  durationSec?: number;
  /** Forma d'onda precalcolata (valori 0..1): evita di scaricare l'audio solo per disegnarla. */
  peaks?: number[];
  /** Hash del testo dell'articolo: serve a rigenerare solo se il contenuto cambia. */
  hash?: string;
  generatedAt?: string;
};

const entries = manifest as unknown as Record<string, ArticleAudio>;

/** Restituisce l'audio pre-generato di un articolo, se esiste. */
export function getArticleAudio(slug: string): ArticleAudio | null {
  return entries[slug] ?? null;
}
