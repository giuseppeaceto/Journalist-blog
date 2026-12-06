const namedEntities: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  laquo: "«",
  raquo: "»",
  agrave: "à",
  egrave: "è",
  eacute: "é",
  igrave: "ì",
  ograve: "ò",
  ugrave: "ù",
  Agrave: "À",
  Egrave: "È",
};

export function decodeEntities(value: string) {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
      String.fromCharCode(parseInt(code, 16)),
    )
    .replace(/&([a-z]+);/gi, (match, name: string) => namedEntities[name] ?? match);
}

export function plainText(html: string) {
  return decodeEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function excerptText(html: string, max = 220) {
  const text = plainText(html).replace(/\s*\[…\]\s*$/, "").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max).replace(/\s+\S*$/, "")}…`;
}

export function formatDate(iso: string) {
  return new Intl.DateTimeFormat("it-IT", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(iso));
}

/** Esegue l'escape dei caratteri speciali HTML per le stringhe della popup della mappa. */
export function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function readingMinutes(html: string) {
  const words = plainText(html).split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

const WP_HOSTS = new Set(["www.nadiaclementi.it", "nadiaclementi.it"]);

/**
 * URL immagine leggero per le anteprime social (og:image).
 * WhatsApp scarta le immagini troppo pesanti (oltre ~300 KB), quindi i PNG
 * originali di WordPress non vanno bene: passiamo dalla CDN Jetpack (Photon),
 * che restituisce un JPEG 1200x630 di poche decine di KB.
 */
export function socialImageUrl(url: string | undefined, width = 1200, height = 630) {
  if (!url) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }

  const isPhoton = /^i[0-3]\.wp\.com$/.test(parsed.hostname);
  const isWpImage = WP_HOSTS.has(parsed.hostname) && parsed.pathname.startsWith("/wp-content/");
  if (!isPhoton && !isWpImage) return url;

  const photon = isPhoton
    ? parsed
    : new URL(`https://i0.wp.com/${parsed.host}${parsed.pathname}`);
  photon.searchParams.set("resize", `${width},${height}`);
  photon.searchParams.set("quality", "80");
  return photon.toString();
}
