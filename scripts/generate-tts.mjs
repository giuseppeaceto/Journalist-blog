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
const OUTPUT_FORMAT = process.env.ELEVENLABS_OUTPUT_FORMAT ?? "mp3_44100_64";
const MAX_CHARS_PER_REQUEST = Number(process.env.TTS_MAX_CHARS ?? 2400);

const OUT_DIR = join(root, "public/audio");
const MANIFEST_PATH = join(root, "src/lib/audio-manifest.json");

if (!API_KEY || !VOICE_ID) {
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

async function fetchLatestPosts(count) {
  const url = new URL(`${API_BASE}/posts`);
  url.searchParams.set("per_page", String(count));
  url.searchParams.set("_fields", "id,slug,title,content,link,date");
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`WordPress ha risposto ${response.status}`);
  }
  return response.json();
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const manifest = readManifest();

  console.log(`Recupero gli ultimi ${COUNT} articoli da WordPress…`);
  const posts = await fetchLatestPosts(COUNT);
  if (!Array.isArray(posts) || posts.length === 0) {
    console.log("Nessun articolo trovato.");
    return;
  }

  let spentChars = 0;
  let generated = 0;

  for (const post of posts) {
    const title = plainText(post.title?.rendered ?? post.title ?? "");
    const text = plainText(post.content?.rendered ?? post.content ?? "");
    const hash = createHash("sha1").update(text).digest("hex");
    const file = `/audio/${encodeURIComponent(post.slug)}.mp3`;
    const filePath = join(OUT_DIR, `${post.slug}.mp3`);

    if (manifest[post.slug]?.hash === hash && existsSync(filePath)) {
      console.log(`= ${post.slug} · già aggiornato, salto`);
      continue;
    }

    if (!text) {
      console.warn(`! ${post.slug} · contenuto vuoto, salto`);
      continue;
    }

    const chunks = chunkText(text, MAX_CHARS_PER_REQUEST);
    console.log(`↓ ${post.slug} · ${title}`);
    console.log(`   ${text.length} caratteri in ${chunks.length} richieste`);

    const buffers = [];
    try {
      for (let i = 0; i < chunks.length; i += 1) {
        const buffer = await synthesizeWithRetry(chunks[i]);
        buffers.push(buffer);
        spentChars += chunks[i].length;
        if (i < chunks.length - 1) await sleep(400);
      }
    } catch (error) {
      console.error(`✗ ${post.slug} · generazione fallita: ${error.message}`);
      continue;
    }

    const audio = Buffer.concat(buffers);
    writeFileSync(filePath, audio);

    // Stima della durata dall'MP3, usata solo come fallback in UI.
    const durationSec = Math.round((audio.length * 8) / (bitrateKbps(OUTPUT_FORMAT) * 1000));

    manifest[post.slug] = {
      file,
      voiceId: VOICE_ID,
      modelId: MODEL_ID,
      characters: text.length,
      durationSec,
      hash,
      generatedAt: new Date().toISOString(),
    };
    generated += 1;
    console.log(`✓ ${post.slug} · ${(audio.length / 1024 / 1024).toFixed(2)} MB salvati`);
  }

  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(
    `\nFatto: ${generated} nuovi audio, ${spentChars} caratteri consumati questo giro.`,
  );
  console.log(
    "Nota: con il piano gratuito ElevenLabs l'attribuzione è obbligatoria (già mostrata nel player).",
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
