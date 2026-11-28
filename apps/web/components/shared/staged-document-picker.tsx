"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FileText, Trash2, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { authControl } from "@/components/shared/auth-ui";

export interface StagedDocument {
  id: string;
  title: string;
  file: File;
}

const ACCEPT = ".pdf,.doc,.docx,.png,.jpg,.jpeg";
const MAX_BYTES = 5 * 1024 * 1024;

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[i]}`;
}

/** Title + file rows held locally (nothing is uploaded yet) — the parent
 *  form uploads each one after the account/application it belongs to
 *  actually exists, so the whole thing submits as a single user action. */
export function StagedDocumentPicker({
  items,
  onChange,
  max = 5,
}: {
  items: StagedDocument[];
  onChange: (next: StagedDocument[]) => void;
  max?: number;
}) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function handleFilePicked(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!title.trim()) {
      setError("Give the document a title first");
      return;
    }
    if (file.size > MAX_BYTES) {
      setError(`File must be under ${Math.floor(MAX_BYTES / (1024 * 1024))} MB`);
      return;
    }
    onChange([...items, { id: crypto.randomUUID(), title: title.trim(), file }]);
    setTitle("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function remove(id: string) {
    onChange(items.filter((d) => d.id !== id));
  }

  return (
    <div className="space-y-3">
      {items.map((d) => (
        <div
          key={d.id}
          className="flex items-center gap-3 rounded-xl border border-border bg-background/60 p-3 text-sm dark:bg-input/20"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <FileText className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{d.title}</div>
            <div className="truncate text-xs text-muted-foreground">{d.file.name} · {humanSize(d.file.size)}</div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="shrink-0 text-muted-foreground hover:text-destructive"
            aria-label="Remove document"
            onClick={() => remove(d.id)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}

      {items.length < max && (
        <div className="flex gap-2">
          <Input
            value={title}
            onChange={(e) => { setTitle(e.target.value); setError(null); }}
            placeholder="Document title, e.g. Business registration"
            maxLength={80}
            aria-invalid={!!error || undefined}
            className={cn(authControl, "min-w-0 flex-1 bg-background/60 px-3.5 dark:bg-input/20")}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => handleFilePicked(e.target.files?.[0])}
          />
          <Button
            type="button"
            variant="outline"
            className="h-11 shrink-0 rounded-xl px-4"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-4 w-4" /> Add
          </Button>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
