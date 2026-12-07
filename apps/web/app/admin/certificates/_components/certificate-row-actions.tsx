"use client";

import { MoreHorizontal, Pencil, RotateCcw, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * One Actions menu per certificate row: Verify, Edit, Remove. A removed
 * (revoked) platform certificate can't be verified, so it offers Restore
 * instead of Verify / Remove.
 */
export function CertificateRowActions({
  serial,
  removed = false,
  onEdit,
  onRemove,
  onRestore,
}: {
  serial: string;
  removed?: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onRestore?: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for certificate ${serial}`} />}
      >
        <MoreHorizontal className="h-4 w-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {!removed && (
          <DropdownMenuItem
            render={<a href={`/verify/${encodeURIComponent(serial)}`} target="_blank" rel="noopener noreferrer" />}
          >
            <ShieldCheck /> Verify
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={onEdit}>
          <Pencil /> Edit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {removed && onRestore ? (
          <DropdownMenuItem onClick={onRestore}>
            <RotateCcw /> Restore
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem variant="destructive" onClick={onRemove}>
            <Trash2 /> Remove
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
