import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { BlogPostDto } from "@grslearning/shared";
import { serverApiOptional } from "@/lib/api/server";
import { ArrowLeft } from "lucide-react";

type Params = { params: Promise<{ slug: string }> };

async function loadPost(slug: string) {
  return serverApiOptional<BlogPostDto>(`/blog/${encodeURIComponent(slug)}`).catch(() => null);
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const post = await loadPost((await params).slug);
  if (!post) return { title: "Post not found" };
  return { title: post.title, description: post.summary || undefined };
}

export default async function BlogPostPage({ params }: Params) {
  const post = await loadPost((await params).slug);
  if (!post) notFound();
  // Plain text: blank lines separate paragraphs, single line breaks are kept.
  const paragraphs = post.content.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

  return (
    <article className="mx-auto max-w-3xl px-4 py-12 md:py-16">
      <Link href="/blog" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> All posts
      </Link>
      <header className="mt-6">
        {post.publishedAt && (
          <time dateTime={post.publishedAt} className="text-sm text-muted-foreground">
            {new Date(post.publishedAt).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" })}
          </time>
        )}
        <h1 className="text-display mt-2 text-balance break-words text-3xl md:text-4xl">{post.title}</h1>
        {post.summary && <p className="mt-4 text-lg leading-relaxed text-muted-foreground">{post.summary}</p>}
      </header>
      {post.coverImage && (
        // eslint-disable-next-line @next/next/no-img-element -- stored as data: URL
        <img src={post.coverImage} alt="" className="mt-8 aspect-[16/9] w-full rounded-2xl border bg-muted object-contain" />
      )}
      <div className="mt-8 space-y-5 text-[17px] leading-relaxed text-foreground/90">
        {paragraphs.map((p, i) => (
          <p key={i} className="whitespace-pre-line break-words">
            {p}
          </p>
        ))}
      </div>
    </article>
  );
}
