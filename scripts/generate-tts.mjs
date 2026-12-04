import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

loadEnvLocal();

const API_BASE =
  process.env.WORDPRESS_API_URL ?? "https://www.nadiaclementi.it/wp-json/wp/v2";
const API_KEY = process.env.ELEVENLABS_API_KEY;
const VOICE_ID = process.env.ELEVENLABS_VOICE_ID;
const MODEL_ID = process.env.ELEVENLABS_MODEL_ID ?? "eleven_multilingual_v2";
const COUNT = Number(process.env.TTS_COUNT ?? 3);
/** Se impostato, genera solo l'articolo con questo slug (ignora TTS_COUNT). */
const SLUG = process.env.TTS_SLUG?.trim() || null;
const OUTPUT_FORMAT = process.env.ELEVENLABS_OUTPUT_FORMAT ?? "mp3_44100_64";
const MAX_CHARS_PER_REQUEST = Number(process.env.TTS_MAX_CHARS ?? 2400);
/** Numero di barre della waveform precalcolate e salvate nel manifest. */
const PEAK_COUNT = 100;
/** Articoli richiesti per pagina quando si scorre l'archivio a ritroso. */
const LIST_PER_PAGE = 10;

const OUT_DIR = join(root, "public/audio");
const MANIFEST_PATH = join(root, "src/lib/audio-manifest.json");

if ((COUNT > 0 || SLUG) && (!API_KEY || !VOICE_ID)) {
  console.error(
    "Mancano ELEVENLABS_API_KEY e/o ELEVENLABS_VOICE_ID.\n" +
      "Aggiungili in .env.local (vedi .env.example) prima di lanciare `npm run tts`.",
  );
  process.exit(1);
}

function loadEnvLocal() {
  const path = join(root, ".env.local");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Bitrate in kbps dedotto dal nome del formato (es. mp3_44100_64 -> 64). */
function bitrateKbps(format) {
  const match = format.match(/_(\d+)$/);
  return match ? Number(match[1]) : 128;
}

/**
 * Calcola i "peaks" della forma d'onda decodificando l'MP3 con ffmpeg.
 * Restituisce un array di `count` valori normalizzati 0..1, salvato nel manifest
 * così il browser disegna la waveform senza scaricare l'audio.
 */
function computePeaks(filePath, count) {
  const result = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-i", filePath, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.error) throw new Error(`ffmpeg non eseguibile: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = (result.stderr || Buffer.from("")).toString().trim();
    throw new Error(detail || "ffmpeg ha fallito");
  }

  const buffer = result.stdout;
  const totalSamples = Math.floor(buffer.length / 2);
  const block = Math.max(1, Math.floor(totalSamples / count));
  const peaks = [];
  for (let i = 0; i < count; i += 1) {
    let peak = 0;
    const start = i * block * 2;
    const end = Math.min(buffer.length, start + block * 2);
    for (let offset = start; offset + 1 < end; offset += 2) {
      const value = Math.abs(buffer.readInt16LE(offset));
      if (value > peak) peak = value;
    }
    peaks.push(peak);
  }
  const max = Math.max(...peaks, 1);
  return peaks.map((value) => Math.round((value / max) * 1000) / 1000);
}

/** Aggiunge i peaks agli audio già presenti nel manifest ma privi del campo (nessuna chiamata API). */
function backfillPeaks(manifest) {
  let updated = 0;
  for (const [slug, entry] of Object.entries(manifest)) {
    if (Array.isArray(entry.peaks) && entry.peaks.length) continue;
    const filePath = join(OUT_DIR, `${slug}.mp3`);
    if (!existsSync(filePath)) continue;
    try {
      entry.peaks = computePeaks(filePath, PEAK_COUNT);
      updated += 1;
      console.log(`~ ${slug} · peaks calcolati (${PEAK_COUNT} barre)`);
    } catch (error) {
      console.warn(`! ${slug} · peaks non calcolati: ${error.message}`);
    }
  }
  if (updated) console.log(`Peaks aggiunti a ${updated} audio esistenti.`);
}

function decodeEntities(value) {
  const named = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", laquo: "«", raquo: "»" };
  return value
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => named[name] ?? match);
}

function plainText(html) {
  return decodeEntities(String(html).replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function chunkText(text, max) {
  const sentences = text.split(/(?<=[.!?…])\s+/);
  const chunks = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && `${current} ${sentence}`.length > max) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current = `${current} ${sentence}`.trim();
    }
    while (current.length > max) {
      chunks.push(current.slice(0, max).trim());
      current = current.slice(max);
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

async function synthesize(text) {
  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}?output_format=${OUTPUT_FORMAT}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": API_KEY,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: MODEL_ID,
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
          style: 0,
          use_speaker_boost: true,
        },
      }),
    },
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const error = new Error(`ElevenLabs ${response.status}: ${detail.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }

  return Buffer.from(await response.arrayBuffer());
}

async function synthesizeWithRetry(text, attempts = 3) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await synthesize(text);
    } catch (error) {
      const retryable =
        attempt < attempts - 1 && (error.status === 429 || !error.status || error.status >= 500);
      if (!retryable) throw error;
      const wait = 2000 * (attempt + 1);
      console.warn(`   ↻ ritento tra ${wait}ms (${error.message})`);
      await sleep(wait);
    }
  }
}

function readManifest() {
  if (!existsSync(MANIFEST_PATH)) return {};
  try {
    return JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
  } catch {
    return {};
  }
}

/** Elenco articoli di una pagina (dal più recente), con il contenuto incluso. */
async function fetchPostsPage(page, perPage) {
  const url = new URL(`${API_BASE}/posts`);
  url.searchParams.set("page", String(page));
  url.searchParams.set("per_page", String(perPage));
  url.searchParams.set("_fields", "id,slug,title,content,link,date");
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`WordPress ha risposto ${response.status}`);
  }
  return {
    posts: await response.json(),
    totalPages: Number(response.headers.get("x-wp-totalpages") ?? "1"),
  };
}

/** Scarica un singolo articolo dallo slug (con contenuto completo). */
async function fetchPostBySlug(slug) {
  const url = new URL(`${API_BASE}/posts`);
  url.searchParams.set("slug", slug);
  url.searchParams.set("_fields", "id,slug,title,content,link,date");
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`WordPress ha risposto ${response.status}`);
  }
  const posts = await response.json();
  return Array.isArray(posts) ? posts[0] ?? null : null;
}

/**
 * Genera l'audio di un singolo articolo e aggiorna il manifest.
 * Ritorna quanti audio sono stati creati (0 se saltato) e i caratteri consumati.
 */
async function generatePost(post, manifest) {
  const title = plainText(post.title?.rendered ?? post.title ?? "");
  const text = plainText(post.content?.rendered ?? post.content ?? "");
  const hash = createHash("sha1").update(text).digest("hex");
  const file = `/audio/${encodeURIComponent(post.slug)}.mp3`;
  const filePath = join(OUT_DIR, `${post.slug}.mp3`);

  if (manifest[post.slug]?.hash === hash && existsSync(filePath)) {
    console.log(`= ${post.slug} · già presente, passo oltre`);
    return { generated: 0, spentChars: 0 };
  }

  if (!text) {
    console.warn(`! ${post.slug} · contenuto vuoto, salto`);
    return { generated: 0, spentChars: 0 };
  }

  const chunks = chunkText(text, MAX_CHARS_PER_REQUEST);
  console.log(`↓ ${post.slug} · ${title}`);
  console.log(`   ${text.length} caratteri in ${chunks.length} richieste`);

  const buffers = [];
  let spentChars = 0;
  try {
    for (let i = 0; i < chunks.length; i += 1) {
      const buffer = await synthesizeWithRetry(chunks[i]);
      buffers.push(buffer);
      spentChars += chunks[i].length;
      if (i < chunks.length - 1) await sleep(400);
    }
  } catch (error) {
    console.error(`✗ ${post.slug} · generazione fallita: ${error.message}`);
    return { generated: 0, spentChars };
  }

  const audio = Buffer.concat(buffers);
  writeFileSync(filePath, audio);

  // Stima della durata dall'MP3, usata solo come fallback in UI.
  const durationSec = Math.round((audio.length * 8) / (bitrateKbps(OUTPUT_FORMAT) * 1000));

  let peaks;
  try {
    peaks = computePeaks(filePath, PEAK_COUNT);
  } catch (error) {
    console.warn(`! ${post.slug} · peaks non calcolati: ${error.message}`);
  }

  manifest[post.slug] = {
    file,
    voiceId: VOICE_ID,
    modelId: MODEL_ID,
    characters: text.length,
    durationSec,
    hash,
    peaks,
    generatedAt: new Date().toISOString(),
  };
  console.log(`✓ ${post.slug} · ${(audio.length / 1024 / 1024).toFixed(2)} MB salvati`);
  return { generated: 1, spentChars };
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const manifest = readManifest();

  // 1. Backfill dei peaks mancanti sui file già esistenti (solo ffmpeg, nessuna API).
  backfillPeaks(manifest);

  // 2. Modalità mirata: genera solo l'articolo indicato in TTS_SLUG.
  if (SLUG) {
    console.log(`Genero solo l'articolo: ${SLUG}`);
    const post = await fetchPostBySlug(SLUG);
    if (!post) {
      console.error(`Articolo "${SLUG}" non trovato.`);
      process.exit(1);
    }
    const result = await generatePost(post, manifest);
    writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
    if (result.generated === 0) {
      console.log("\nNessun nuovo audio creato per questo articolo.");
      return;
    }
    console.log(`\nFatto: 1 nuovo audio, ${result.spentChars} caratteri consumati.`);
    console.log(
      "Nota: con il piano gratuito ElevenLabs l'attribuzione è obbligatoria (già mostrata nel player).",
    );
    return;
  }

  // 3. Con TTS_COUNT=0 ci si ferma qui: serve solo a rigenerare i peaks.
  if (COUNT <= 0) {
    writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log("TTS_COUNT=0: nessuna generazione richiesta, manifest aggiornato.");
    return;
  }

  console.log(
    `Cerco ${COUNT} articoli senza audio scorrendo l'archivio dal più recente al più vecchio…`,
  );

  let spentChars = 0;
  let generated = 0;
  let page = 1;
  let totalPages = 1;

  // Scorre l'archivio a ritroso finché non ha generato COUNT nuovi audio,
  // saltando quelli già presenti nel manifest.
  while (generated < COUNT && page <= totalPages) {
    const { posts, totalPages: pages } = await fetchPostsPage(page, LIST_PER_PAGE);
    totalPages = pages;
    if (!Array.isArray(posts) || posts.length === 0) break;

    for (const post of posts) {
      if (generated >= COUNT) break;
      const result = await generatePost(post, manifest);
      generated += result.generated;
      spentChars += result.spentChars;
    }

    page += 1;
  }

  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);

  if (generated === 0) {
    console.log(
      "\nNessun nuovo articolo da sintetizzare: tutti quelli trovati hanno già l'audio.",
    );
    return;
  }

  console.log(`\nFatto: ${generated} nuovi audio, ${spentChars} caratteri consumati questo giro.`);
  console.log(
    "Nota: con il piano gratuito ElevenLabs l'attribuzione è obbligatoria (già mostrata nel player).",
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
