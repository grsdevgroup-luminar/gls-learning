"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { orgApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import type { OrganizationDto } from "@grslearning/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Loader2, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";

/** Platform-admin only (the API refuses these fields from an org admin): lets
 *  an org author its own courses, capped by course count and total minutes. */
export function CourseUploadDialog({ org }: { org: OrganizationDto }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(org.courseUploadEnabled);
  const [courseLimit, setCourseLimit] = useState(String(org.courseLimit));
  const [minutesLimit, setMinutesLimit] = useState(String(org.courseMinutesLimit));
  const [customCertificates, setCustomCertificates] = useState(org.customCertificatesEnabled);
  const usage = org.courseUsage ?? { courses: 0, publishedCourses: 0, minutes: 0 };

  const save = useMutation({
    mutationFn: () =>
      orgApi.update(org.id, {
        courseUploadEnabled: enabled,
        courseLimit: Math.max(0, parseInt(courseLimit) || 0),
        courseMinutesLimit: Math.max(0, parseInt(minutesLimit) || 0),
        customCertificatesEnabled: customCertificates,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-organizations"] });
      toast.success(`${org.name} settings updated`);
      setOpen(false);
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" />}>
        <SlidersHorizontal className="h-3 w-3" /> Customize
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Customize {org.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div>
              <Label className="text-sm">Allow course uploads</Label>
              <p className="text-xs text-muted-foreground">
                The org admin builds courses and submits them for review, like an instructor.
              </p>
            </div>
            <Switch aria-label="Allow course uploads" checked={enabled} onCheckedChange={setEnabled} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Course limit</Label>
              <Input type="number" min={0} value={courseLimit} onChange={(e) => setCourseLimit(e.target.value)} />
              <p className="text-xs text-muted-foreground">{usage.courses} used · {usage.publishedCourses} published</p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Course minutes limit</Label>
              <Input type="number" min={0} value={minutesLimit} onChange={(e) => setMinutesLimit(e.target.value)} />
              <p className="text-xs text-muted-foreground">{usage.minutes} minutes used</p>
            </div>
          </div>
          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div>
              <Label className="text-sm">Custom certificates</Label>
              <p className="text-xs text-muted-foreground">
                Certificates for this organization&apos;s own courses use its logo, signatory and
                contact details. They stay verifiable on GRS Learning.
              </p>
            </div>
            <Switch aria-label="Custom certificates" checked={customCertificates} onCheckedChange={setCustomCertificates} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" />}
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
