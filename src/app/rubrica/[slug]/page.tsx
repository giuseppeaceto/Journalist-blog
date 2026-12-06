import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { ArrowRight, MapPinned } from "lucide-react";
import { ArticleSearch } from "@/components/article-search";
import { BackButton } from "@/components/back-button";
import { Pagination } from "@/components/pagination";
import { PostCard } from "@/components/post-card";
import { travelVoices } from "@/lib/travel-voices";
import { getPostsByCategorySlug } from "@/lib/wordpress";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string; q?: string }>;
};

export const revalidate = 300;

/** URL della rubrica preservando la ricerca attiva e impostando la pagina. */
function rubricaHref(slug: string, query: string | undefined, page: number) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/rubrica/${slug}?${search}` : `/rubrica/${slug}`;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  if (slug === "pensieri") return { title: "Diario" };
  const result = await getPostsByCategorySlug(slug, 1, 1);
  if (!result) return { title: "Rubrica" };
  return {
    title: result.category.name,
    description: result.category.description || `Articoli di ${result.category.name}`,
  };
}

export default async function RubricaPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { page: pageParam, q } = await searchParams;
  const page = Math.max(1, Number(pageParam) || 1);
  const query = q?.trim() || undefined;
  if (slug === "pensieri") {
    permanentRedirect(rubricaHref("pensieri", query, page).replace("/rubrica/pensieri", "/diario"));
  }
  const result = await getPostsByCategorySlug(slug, page, 12, query);
  if (!result) notFound();

  return (
    <div className="mx-auto max-w-6xl px-5 pb-10 pt-28 sm:pb-14 sm:pt-32">
      <BackButton href="/" label="Indietro" />
      <p className="text-xs uppercase tracking-[0.22em] text-accent">Rubrica</p>
      <h1 className="mt-3 font-display text-4xl font-semibold tracking-tight sm:text-6xl">{result.category.name}</h1>
      {result.category.description ? (
        <p className="mt-4 max-w-2xl text-lg text-muted">{result.category.description}</p>
      ) : null}

      {slug === "viaggi" ? (
        <section className="mt-10 overflow-hidden rounded-3xl border border-line/80 bg-gradient-to-br from-card via-card to-paper shadow-sm lg:grid lg:grid-cols-[1.2fr_0.8fr] lg:items-center">
          <div className="p-6 sm:p-8 lg:p-10">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-accent">
              <MapPinned className="size-3.5" aria-hidden />
              Geografia editoriale interattiva
            </span>
            <h2 className="mt-3 font-display text-2xl font-semibold tracking-tight text-ink sm:text-3xl lg:text-4xl">
              La Mappa dei viaggi
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted sm:text-base">
              {travelVoices.length} reportage geolocalizzati, dai luoghi italiani ai grandi itinerari nel
              mondo. Esplora le tappe per area geografica e apri ogni racconto direttamente dal pin.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-4">
              <Link
                href="/rubrica/viaggi/mappa"
                className="inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-accent/90"
              >
                Apri la Mappa dei viaggi
                <ArrowRight className="size-4" />
              </Link>
              <span className="text-xs font-medium text-muted">
                {travelVoices.length} tappe in giro per il mondo
              </span>
            </div>
          </div>

          <div className="relative aspect-[16/10] w-full overflow-hidden bg-line lg:aspect-auto lg:h-full lg:min-h-[290px]">
            <Image
              src="/Cover/viaggi.jpg"
              alt="Immagine di copertina della rubrica Viaggi"
              fill
              sizes="(max-width: 1024px) 100vw, 440px"
              className="object-cover transition duration-500 hover:scale-[1.03]"
            />
          </div>
        </section>
      ) : null}

      <div className="mt-6 max-w-md">
        <ArticleSearch
          query={query}
          basePath={`/rubrica/${slug}`}
          placeholder={`Cerca in ${result.category.name}…`}
        />
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted">
          {result.total} {result.total === 1 ? "articolo" : "articoli"}
        </span>
        {query ? (
          <>
            <span className="inline-flex items-center rounded-full border border-line bg-white px-3 py-1 text-xs text-ink">
              “{query}”
            </span>
            <Link href={`/rubrica/${slug}`} className="text-accent hover:underline">
              Azzera ricerca
            </Link>
          </>
        ) : null}
      </div>

      {result.posts.length > 0 ? (
        <div className="mt-8 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
          {result.posts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </div>
      ) : (
        <p className="mt-8 rounded-3xl border border-line/80 bg-card/60 p-8 text-center text-muted">
          Nessun articolo trovato in questa rubrica. Prova con un&apos;altra parola chiave.
        </p>
      )}

      <Pagination
        page={page}
        totalPages={result.totalPages}
        hrefFor={(nextPage) => rubricaHref(slug, query, nextPage)}
      />
    </div>
  );
}
