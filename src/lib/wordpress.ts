import { cache } from "react";
import sanitizeHtml from "sanitize-html";
import { decodeEntities, excerptText, plainText } from "@/lib/format";
import type { Category, Page, Post, Term } from "@/lib/types";

const API =
  process.env.WORDPRESS_API_URL ??
  "https://www.nadiaclementi.it/wp-json/wp/v2";

type WpRendered = { rendered: string };

type WpTerm = {
  id: number;
  name: string;
  slug: string;
  taxonomy: string;
  count?: number;
  description?: string;
  parent?: number;
};

type WpPost = {
  id: number;
  slug: string;
  date: string;
  title: WpRendered;
  excerpt: WpRendered;
  content: WpRendered;
  jetpack_featured_media_url?: string;
  yoast_head_json?: { description?: string };
  _embedded?: {
    "wp:featuredmedia"?: { source_url?: string; alt_text?: string }[];
    "wp:term"?: WpTerm[][];
  };
};

type WpPage = {
  id: number;
  slug: string;
  title: WpRendered;
  content: WpRendered;
};

type WpList<T> = {
  data: T;
  total: number;
  totalPages: number;
};

async function wpFetch<T>(
  path: string,
  params: Record<string, string | number | undefined> = {},
): Promise<WpList<T>> {
  const url = new URL(`${API}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  const response = await fetch(url, { next: { revalidate: 300 } });
  if (!response.ok) {
    throw new Error(`WordPress ha risposto ${response.status}`);
  }

  return {
    data: (await response.json()) as T,
    total: Number(response.headers.get("X-WP-Total") ?? 0),
    totalPages: Number(response.headers.get("X-WP-TotalPages") ?? 1),
  };
}

function termsOf(post: WpPost, taxonomy: string): Term[] {
  const groups = post._embedded?.["wp:term"] ?? [];
  return groups
    .flat()
    .filter((term) => term.taxonomy === taxonomy)
    .map((term) => ({
      id: term.id,
      name: decodeEntities(term.name),
      slug: term.slug,
    }));
}

export function cleanContent(html: string) {
  // Rimuovi eventuali riferimenti o link locali 'file:///' ereditati da Word/WordPress
  const safeHtml = html
    .replace(/\bhref=["']file:\/\/[^"']*["']/gi, 'href="#"')
    .replace(/\bsrc=["']file:\/\/[^"']*["']/gi, 'src=""');

  return sanitizeHtml(safeHtml, {
    allowedTags: [
      "p",
      "br",
      "strong",
      "em",
      "b",
      "i",
      "a",
      "ul",
      "ol",
      "li",
      "h2",
      "h3",
      "h4",
      "blockquote",
      "img",
      "figure",
      "figcaption",
    ],
    allowedAttributes: {
      a: ["href", "target", "rel"],
      img: ["src", "alt"],
      // I contenuti incollati da Word portano l'allineamento in `style`
      // (es. `text-align: justify`): lo teniamo per non perdere la formattazione
      // originale, ma solo per le proprietà consentite qui sotto.
      p: ["style"],
      h2: ["style"],
      h3: ["style"],
      h4: ["style"],
      blockquote: ["style"],
      li: ["style"],
    },
    // Dell'attributo `style` conserviamo soltanto l'allineamento; font, colori e
    // dimensioni restano quelli del sito. Il valore inline ha priorità sul CSS.
    allowedStyles: {
      "*": {
        "text-align": [/^(left|right|center|justify|start|end)$/],
      },
    },
    // Consenti le immagini inline incollate da Word (data URI in `src`): senza
    // questo lo schema `data:` non è tra quelli ammessi e la `src` viene rimossa.
    allowedSchemesByTag: {
      img: ["http", "https", "data"],
    },
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: {
          href: attribs.href ?? "",
          rel: "noopener noreferrer",
        },
      }),
    },
  });
}

function mapPost(post: WpPost): Post {
  const media = post._embedded?.["wp:featuredmedia"]?.[0];
  const image = post.jetpack_featured_media_url || media?.source_url || undefined;
  return {
    id: post.id,
    slug: post.slug,
    date: post.date,
    title: plainText(post.title.rendered),
    excerpt: excerptText(post.excerpt.rendered),
    content: cleanContent(post.content.rendered),
    image,
    imageAlt: media?.alt_text || plainText(post.title.rendered),
    categories: termsOf(post, "category"),
    tags: termsOf(post, "post_tag"),
    description: post.yoast_head_json?.description,
  };
}

export type PostQuery = {
  page?: number;
  perPage?: number;
  categories?: number;
  categoriesExclude?: number;
  tags?: number;
  search?: string;
  exclude?: number;
};

export async function getPosts(query: PostQuery = {}) {
  const result = await wpFetch<WpPost[]>("/posts", {
    _embed: 1,
    page: query.page ?? 1,
    per_page: query.perPage ?? 10,
    categories: query.categories,
    categories_exclude: query.categoriesExclude,
    tags: query.tags,
    search: query.search,
    exclude: query.exclude,
  });

  return {
    posts: result.data.map(mapPost),
    total: result.total,
    totalPages: result.totalPages,
  };
}

export const getPostBySlug = cache(async (slug: string) => {
  const result = await wpFetch<WpPost[]>("/posts", { slug, _embed: 1 });
  const post = result.data[0];
  return post ? mapPost(post) : null;
});

export const getCategoryBySlug = cache(async (slug: string) => {
  const result = await wpFetch<WpTerm[]>("/categories", { slug });
  const category = result.data[0];
  if (!category) return null;
  return {
    id: category.id,
    name: decodeEntities(category.name),
    slug: category.slug,
    count: category.count ?? 0,
    description: plainText(category.description ?? ""),
    parent: category.parent ?? 0,
  } satisfies Category;
});

export async function getPostsByCategorySlug(
  slug: string,
  page = 1,
  perPage = 12,
  search?: string,
) {
  const category = await getCategoryBySlug(slug);
  if (!category) return null;
  const list = await getPosts({ categories: category.id, page, perPage, search });
  return { category, ...list };
}

export type TermWithCount = Term & { count: number };

/** Categorie ordinate per numero di articoli: alimentano la wordcloud. */
export const getCategories = cache(async (perPage = 24): Promise<TermWithCount[]> => {
  const result = await wpFetch<WpTerm[]>("/categories", {
    per_page: perPage,
    orderby: "count",
    order: "desc",
    _fields: "id,name,slug,count",
  });
  return result.data
    .filter((term) => (term.count ?? 0) > 0)
    .map((term) => ({
      id: term.id,
      name: decodeEntities(term.name),
      slug: term.slug,
      count: term.count ?? 0,
    }));
});

/**
 * Tag più usati. Il sito ha oltre 2700 tag, ma la maggior parte compare una volta
 * sola (e con varianti quasi duplicate): teniamo solo la testa della distribuzione.
 */
export const getTags = cache(async (perPage = 40, minCount = 4): Promise<TermWithCount[]> => {
  const result = await wpFetch<WpTerm[]>("/tags", {
    per_page: perPage,
    orderby: "count",
    order: "desc",
    _fields: "id,name,slug,count",
  });
  return result.data
    .filter((term) => (term.count ?? 0) >= minCount)
    .map((term) => ({
      id: term.id,
      name: decodeEntities(term.name),
      slug: term.slug,
      count: term.count ?? 0,
    }));
});

export const getTagBySlug = cache(async (slug: string): Promise<TermWithCount | null> => {
  const result = await wpFetch<WpTerm[]>("/tags", { slug, _fields: "id,name,slug,count" });
  const tag = result.data[0];
  if (!tag) return null;
  return {
    id: tag.id,
    name: decodeEntities(tag.name),
    slug: tag.slug,
    count: tag.count ?? 0,
  };
});

function chunk<T>(items: T[], size: number) {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    groups.push(items.slice(index, index + size));
  }
  return groups;
}

type WpPostImage = { slug: string; featured_media: number };

/**
 * Immagine di copertina di ogni articolo, indicizzata per slug.
 * Serve alle liste delle mappe (voci mediche, viaggi), che referenziano gli
 * articoli per slug. Due passaggi, a lotti per non fare una richiesta per voce:
 * slug -> id del media, poi id del media -> URL.
 */
export const getFeaturedImageBySlug = cache(
  async (slugs: string[]): Promise<Record<string, string>> => {
    const unique = Array.from(new Set(slugs.filter(Boolean)));
    const mediaToSlug = new Map<number, string>();

    for (const batch of chunk(unique, 30)) {
      const result = await wpFetch<WpPostImage[]>("/posts", {
        slug: batch.join(","),
        per_page: 100,
        _fields: "slug,featured_media",
      });
      for (const post of result.data) {
        if (post.featured_media) mediaToSlug.set(post.featured_media, post.slug);
      }
    }

    const images: Record<string, string> = {};
    for (const batch of chunk(Array.from(mediaToSlug.keys()), 50)) {
      const result = await wpFetch<{ id: number; source_url: string }[]>("/media", {
        include: batch.join(","),
        per_page: 100,
        _fields: "id,source_url",
      });
      for (const item of result.data) {
        const slug = mediaToSlug.get(item.id);
        if (slug && item.source_url) images[slug] = item.source_url;
      }
    }

    return images;
  },
);

export const getPageBySlug = cache(async (slug: string) => {
  const result = await wpFetch<WpPage[]>("/pages", { slug });
  const page = result.data[0];
  if (!page) return null;
  return {
    id: page.id,
    slug: page.slug,
    title: plainText(page.title.rendered),
    content: cleanContent(page.content.rendered),
  } satisfies Page;
});
