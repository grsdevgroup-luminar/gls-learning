import type { Metadata } from "next";
import Link from "next/link";
import type { BlogPostSummaryDto, Paginated } from "@grslearning/shared";
import { serverApi } from "@/lib/api/server";
import { Section, SectionHeading } from "@/components/shared/section";
import { Button } from "@/components/ui/button";
import { Newspaper } from "lucide-react";

export const metadata: Metadata = {
  title: "Blog",
  description: "News, guides and insights from GRS Learning.",
};

const PAGE_SIZE = 12;

export default async function BlogPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const data = await serverApi<Paginated<BlogPostSummaryDto>>(`/blog?page=${page}&pageSize=${PAGE_SIZE}`).catch(
    () => ({ items: [], page, pageSize: PAGE_SIZE, total: 0, totalPages: 1 }),
  );

  return (
    <Section>
      <SectionHeading eyebrow="Blog" title="News & insights" sub="Guides, updates and ideas from the GRS Learning team." />
      {data.items.length === 0 ? (
        <div className="mt-12 flex flex-col items-center gap-2 rounded-xl border border-dashed py-16 text-center">
          <Newspaper className="size-8 text-muted-foreground" />
          <p className="font-medium">No posts yet</p>
          <p className="text-sm text-muted-foreground">Check back soon.</p>
        </div>
      ) : (
        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {data.items.map((post) => (
            <Link
              key={post.id}
              href={`/blog/${post.slug}`}
              className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-card transition-shadow hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {post.coverImage ? (
                // eslint-disable-next-line @next/next/no-img-element -- stored as data: URL
                <img src={post.coverImage} alt="" className="aspect-[16/9] w-full bg-muted object-contain" />
              ) : (
                <div aria-hidden className="brand-gradient aspect-[16/9] w-full opacity-80" />
              )}
              <div className="flex flex-1 flex-col p-5">
                {post.publishedAt && (
                  <time dateTime={post.publishedAt} className="text-xs text-muted-foreground">
                    {formatDate(post.publishedAt)}
                  </time>
                )}
                <h2 className="mt-2 font-semibold leading-snug tracking-tight group-hover:text-primary">{post.title}</h2>
                {post.summary && <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{post.summary}</p>}
              </div>
            </Link>
          ))}
        </div>
      )}
      {data.totalPages > 1 && (
        <div className="mt-10 flex items-center justify-center gap-3">
          {page > 1 && (
            <Button variant="outline" size="sm" render={<Link href={`/blog?page=${page - 1}`} />}>
              Newer posts
            </Button>
          )}
          <span className="text-sm text-muted-foreground">
            Page {page} of {data.totalPages}
          </span>
          {page < data.totalPages && (
            <Button variant="outline" size="sm" render={<Link href={`/blog?page=${page + 1}`} />}>
              Older posts
            </Button>
          )}
        </div>
      )}
    </Section>
  );
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
}
