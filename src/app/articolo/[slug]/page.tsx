import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArticleAudioPlayer } from "@/components/article-audio-player";
import { ArticleBody } from "@/components/article-body";
import { BackButton } from "@/components/back-button";
import { PostCard } from "@/components/post-card";
import { SocialShare } from "@/components/social-share";
import { getArticleAudio } from "@/lib/audio";
import { formatDate, readingMinutes, socialImageUrl } from "@/lib/format";
import { getPostBySlug, getPosts } from "@/lib/wordpress";

type Props = { params: Promise<{ slug: string }> };

export const revalidate = 300;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const post = await getPostBySlug(slug);
  if (!post) return { title: "Articolo" };
  const description = post.description || post.excerpt;
  const image = socialImageUrl(post.image);
  return {
    title: post.title,
    description,
    alternates: { canonical: `/articolo/${slug}` },
    openGraph: {
      type: "article",
      url: `/articolo/${slug}`,
      title: post.title,
      description,
      siteName: "Nadia Clementi",
      locale: "it_IT",
      images: image
        ? [{ url: image, width: 1200, height: 630, alt: post.imageAlt }]
        : undefined,
    },
    twitter: {
      card: "summary_large_image",
      title: post.title,
      description,
      images: image ? [image] : undefined,
    },
  };
}

export default async function ArticlePage({ params }: Props) {
  const { slug } = await params;
  const post = await getPostBySlug(slug);
  if (!post) notFound();

  const category = post.categories[0];
  const audio = getArticleAudio(slug);
  const related = category
    ? (await getPosts({ categories: category.id, perPage: 4, exclude: post.id })).posts
        .filter((item) => item.id !== post.id)
        .slice(0, 3)
    : [];

  return (
    <article className="mx-auto max-w-3xl px-5 pb-10 pt-28 sm:pb-14 sm:pt-32">
      <BackButton href="/" label="Indietro" />
      <p className="text-xs uppercase tracking-[0.18em] text-accent">
        {category ? (
          <Link
            href={category.slug === "pensieri" ? "/diario" : `/rubrica/${category.slug}`}
            className="hover:underline"
          >
            {category.slug === "pensieri" ? "Diario" : category.name}
          </Link>
        ) : (
          "Articolo"
        )}
        <span className="text-muted">
          {" "}
          · {formatDate(post.date)} · {readingMinutes(post.content)} min
        </span>
      </p>
      <h1 className="mt-4 font-display text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">{post.title}</h1>

      {audio ? (
        <div className="mt-6">
          <ArticleAudioPlayer src={audio.file} title={post.title} peaks={audio.peaks} />
        </div>
      ) : null}

      <SocialShare title={post.title} slug={slug} variant="bar" />

      <div className="mt-8">
        <ArticleBody html={post.content} />
      </div>

      <SocialShare title={post.title} slug={slug} variant="card" />

      {post.tags.length > 0 ? (
        <ul className="mt-8 flex flex-wrap gap-2">
          {post.tags.slice(0, 8).map((tag) => (
            <li key={tag.id} className="border border-line px-2.5 py-1 text-xs text-muted">
              {tag.name}
            </li>
          ))}
        </ul>
      ) : null}

      {related.length > 0 ? (
        <section className="mt-14 border-t border-line pt-8">
          <h2 className="font-display text-2xl font-semibold tracking-tight">Nella stessa rubrica</h2>
          <div className="mt-6 grid gap-8">
            {related.map((item) => (
              <PostCard key={item.id} post={item} />
            ))}
          </div>
        </section>
      ) : null}
    </article>
  );
}
