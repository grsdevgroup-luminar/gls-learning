"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BlogPostInput, BlogPostSummaryDto } from "@grslearning/shared";
import { api } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { readImageFile } from "@/components/shared/course-builder/course-builder.utils";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ExternalLink, ImagePlus, Loader2, Newspaper, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

const KEY = ["admin", "blog"] as const;
// Match blogPostInputSchema in @grslearning/shared.
const LIMITS = { title: 160, summary: 400, content: 60000 } as const;
const EMPTY: BlogPostInput = { title: "", summary: "", content: "", coverImage: null, published: false };

export default function BlogAdminClient() {
  const qc = useQueryClient();
  const { data: posts = [], isLoading } = useQuery({ queryKey: KEY, queryFn: api.adminBlogPosts });
  const [editing, setEditing] = useState<{ id: string | null; form: BlogPostInput } | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: KEY });
  };

  const save = useMutation({
    mutationFn: ({ id, form }: { id: string | null; form: BlogPostInput }) =>
      id ? api.adminUpdateBlogPost(id, form) : api.adminCreateBlogPost(form),
    onSuccess: (post) => {
      refresh();
      setEditing(null);
      toast.success(post.publishedAt ? "Post saved and published" : "Draft saved");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  const togglePublish = useMutation({
    mutationFn: (post: BlogPostSummaryDto) => api.adminUpdateBlogPost(post.id, { published: !post.publishedAt }),
    onSuccess: (post) => {
      refresh();
      toast.success(post.publishedAt ? "Post published" : "Post moved to drafts");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.adminDeleteBlogPost(id),
    onSuccess: () => {
      refresh();
      toast.success("Post deleted");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  async function openEdit(post: BlogPostSummaryDto) {
    setLoadingId(post.id);
    try {
      const full = await api.adminBlogPost(post.id);
      setEditing({
        id: full.id,
        form: {
          title: full.title,
          summary: full.summary,
          content: full.content,
          coverImage: full.coverImage,
          published: !!full.publishedAt,
        },
      });
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setLoadingId(null);
    }
  }

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Blog</h1>
          <p className="text-muted-foreground">
            Write posts for the public blog, linked from the site footer.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" render={<Link href="/blog" target="_blank" />}>
            <ExternalLink /> View blog
          </Button>
          <Button onClick={() => setEditing({ id: null, form: EMPTY })}>
            <Plus /> New post
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted" />
      ) : posts.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <Newspaper className="size-8 text-muted-foreground" />
            <p className="font-medium">No posts yet</p>
            <p className="text-sm text-muted-foreground">Write your first post. It stays a draft until you publish it.</p>
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden py-0">
          <ul className="divide-y">
            {posts.map((post) => (
              <li key={post.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="break-words font-medium">{post.title}</p>
                    {post.publishedAt ? (
                      <Badge variant="secondary" className="text-success">Published</Badge>
                    ) : (
                      <Badge variant="outline">Draft</Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {post.publishedAt
                      ? `Published ${new Date(post.publishedAt).toLocaleDateString()}`
                      : `Last edited ${new Date(post.updatedAt).toLocaleDateString()}`}
                    {post.publishedAt && (
                      <>
                        {" · "}
                        <Link href={`/blog/${post.slug}`} target="_blank" className="text-primary hover:underline">
                          /blog/{post.slug}
                        </Link>
                      </>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2 text-sm">
                    <Switch
                      checked={!!post.publishedAt}
                      disabled={togglePublish.isPending}
                      onCheckedChange={() => togglePublish.mutate(post)}
                    />
                    Published
                  </label>
                  <Button variant="outline" size="sm" disabled={loadingId === post.id} onClick={() => openEdit(post)}>
                    {loadingId === post.id ? <Loader2 className="animate-spin" /> : <Pencil />} Edit
                  </Button>
                  <ConfirmDialog
                    trigger={
                      <Button variant="ghost" size="sm" aria-label={`Delete ${post.title}`}>
                        <Trash2 />
                      </Button>
                    }
                    title="Delete this post?"
                    description={`"${post.title}" will be removed from the blog. This can't be undone.`}
                    pending={remove.isPending}
                    onConfirm={async () => {
                      await remove.mutateAsync(post.id);
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {editing && (
        <PostEditor
          key={editing.id ?? "new"}
          isNew={!editing.id}
          initial={editing.form}
          saving={save.isPending}
          onCancel={() => setEditing(null)}
          onSave={(form) => save.mutate({ id: editing.id, form })}
        />
      )}
    </div>
  );
}

function PostEditor({
  isNew,
  initial,
  saving,
  onCancel,
  onSave,
}: {
  isNew: boolean;
  initial: BlogPostInput;
  saving: boolean;
  onCancel: () => void;
  onSave: (form: BlogPostInput) => void;
}) {
  const [form, setForm] = useState(initial);
  const [imageError, setImageError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<BlogPostInput>) => setForm((f) => ({ ...f, ...patch }));

  async function pickImage(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setImageError("Please upload a PNG or JPG image.");
      return;
    }
    try {
      setImageError("");
      set({ coverImage: await readImageFile(file, 1200) });
    } catch (e) {
      setImageError(e instanceof Error ? e.message : "Couldn't process that image");
    }
  }

  const canSave =
    form.title.trim().length >= 3 &&
    form.title.length <= LIMITS.title &&
    form.summary.length <= LIMITS.summary &&
    form.content.trim().length > 0 &&
    form.content.length <= LIMITS.content;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{isNew ? "New post" : "Edit post"}</DialogTitle>
          <DialogDescription>Plain text. Leave a blank line between paragraphs.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="blog-title">Title</Label>
            <Input id="blog-title" value={form.title} maxLength={LIMITS.title} onChange={(e) => set({ title: e.target.value })} />
            <CharCount value={form.title} max={LIMITS.title} min={3} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="blog-summary">Summary (optional)</Label>
            <Textarea
              id="blog-summary"
              rows={2}
              maxLength={LIMITS.summary}
              value={form.summary}
              placeholder="One or two sentences shown on the blog list."
              onChange={(e) => set({ summary: e.target.value })}
            />
            <CharCount value={form.summary} max={LIMITS.summary} />
          </div>

          <div className="space-y-1.5">
            <Label>Cover image (optional)</Label>
            {form.coverImage ? (
              <div className="relative overflow-hidden rounded-lg border bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element -- data: URL preview */}
                <img src={form.coverImage} alt="" className="aspect-[16/9] max-h-56 w-full object-contain" />
                <div className="absolute right-2 bottom-2 flex gap-2">
                  <Button variant="secondary" size="sm" className="shadow-sm" onClick={() => fileRef.current?.click()}>
                    Replace
                  </Button>
                  <Button variant="secondary" size="sm" className="shadow-sm" onClick={() => set({ coverImage: null })}>
                    Remove
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-6 text-center text-xs hover:border-primary/50 hover:bg-muted/40"
              >
                <ImagePlus className="size-4 text-muted-foreground" />
                <span className="font-medium">Click to upload an image</span>
                <span className="text-muted-foreground">PNG or JPG · recommended 1200×675</span>
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                void pickImage(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {imageError && <p className="text-xs text-destructive">{imageError}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="blog-content">Post text</Label>
            <Textarea
              id="blog-content"
              rows={14}
              maxLength={LIMITS.content}
              value={form.content}
              onChange={(e) => set({ content: e.target.value })}
              className="max-h-[50dvh]"
            />
            <CharCount value={form.content} max={LIMITS.content} />
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Switch checked={form.published} onCheckedChange={(v) => set({ published: v })} />
            Published (visible on the blog)
          </label>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={!canSave || saving} onClick={() => onSave(form)}>
            {saving && <Loader2 className="animate-spin" />} {form.published ? "Save and publish" : "Save draft"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "12 / 160 characters", turning amber near the limit. */
function CharCount({ value, max, min }: { value: string; max: number; min?: number }) {
  const n = value.length;
  const near = n >= max * 0.9;
  const tooShort = min !== undefined && n > 0 && value.trim().length < min;
  return (
    <p className={`flex justify-between gap-2 text-xs ${near ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>
      <span>{tooShort ? `At least ${min} characters` : ""}</span>
      <span className="tabular-nums">
        {n.toLocaleString()} / {max.toLocaleString()} characters
      </span>
    </p>
  );
}
