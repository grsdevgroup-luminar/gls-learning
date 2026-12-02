"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  REMINDER_TRIGGERS,
  REMINDER_TRIGGER_COPY,
  DEFAULT_NOTIFICATION_PREFS,
  isIsoCountryCode,
  isValidPhone,
  type ReminderTrigger,
} from "@grslearning/shared";
import { api } from "@/lib/api/endpoints";
import { useSession, SESSION_QUERY_KEY } from "@/lib/api/session";
import { apiFetch, apiFetchMultipart } from "@/lib/api/client";
import { initials } from "@/lib/format";
import { ProfileCountryField } from "@/components/shared/profile-country-field";
import { PhoneInput } from "@/components/shared/phone-input";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import {
  Reveal,
  Stagger,
  StaggerItem,
  Magnetic,
} from "@/components/shared/motion";
import { FormField } from "@/components/shared/form-field";
import { ChangePasswordCard } from "@/components/shared/change-password-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { Mail, Bell, Upload, Trash2, Loader2 } from "lucide-react";
// import { MessageSquare } from "lucide-react"; // SMS reminders are paused.
import { toast } from "sonner";

// Kept in sync with AVATAR_MAX_BYTES on the API — mirrored client-side so the
// picker can reject oversize files before the network round-trip.
const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
const AVATAR_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";

export default function AccountPage() {
  const { user, isLoading } = useSession();
  const qc = useQueryClient();

  // Profile form state — initialised from session once loaded
  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [avatar, setAvatar] = useState("");
  const [phone, setPhone] = useState("");
  const [profileReady, setProfileReady] = useState(false);
  const [savedProfile, setSavedProfile] = useState({ name: "", country: "", phone: "" });

  // Initialise form values from the session exactly once
  if (!profileReady && user) {
    setSavedProfile({
      name: user.name?.trim() ?? "",
      country: user.country && isIsoCountryCode(user.country) ? user.country : "",
      phone: user.phone?.trim() ?? "",
    });
    setName(user.name ?? "");
    setCountry(
      user.country && isIsoCountryCode(user.country) ? user.country : "",
    );
    setAvatar(user.avatar ?? "");
    setPhone(user.phone ?? "");
    setProfileReady(true);
  }
  const profileChanged = profileReady && (
    name.trim() !== savedProfile.name ||
    (!user?.country && country !== savedProfile.country) ||
    phone.trim() !== savedProfile.phone
  );

  // Notification prefs — server-side; they gate real reminder delivery.
  const { data: prefs = DEFAULT_NOTIFICATION_PREFS, isLoading: prefsLoading } = useQuery({
    queryKey: ["me", "notification-preferences"],
    queryFn: api.notificationPrefs,
  });
  const prefsMutation = useMutation({
    mutationFn: api.updateNotificationPrefs,
    onSuccess: (next) => {
      qc.setQueryData(["me", "notification-preferences"], next);
    },
    onError: (err: Error) =>
      toast.error(err.message ?? "Failed to save preferences"),
  });

  function toggleEmail(trigger: ReminderTrigger) {
    prefsMutation.mutate({
      [trigger]: { email: !prefs[trigger].email },
    });
  }

  // SMS preference control is paused until SMS reminders are supported again.
  // function toggleSms(trigger: ReminderTrigger) {
  //   prefsMutation.mutate({ [trigger]: { sms: !prefs[trigger].sms } });
  // }

  function handleProfileSubmit() {
    if (!name.trim()) {
      toast.error("Name is required. Please enter your name.");
      return;
    }
    if (!phone.trim()) {
      toast.error("Please enter your phone number.");
      return;
    }
    if (!country) {
      toast.error(
        "Please select your country so we can validate your phone number.",
      );
      return;
    }
    if (!isValidPhone(phone.trim())) {
      toast.error(
        "Please enter a valid phone number for the selected country.",
      );
      return;
    }
    profileMutation.mutate();
  }

  // Profile mutation
  const profileMutation = useMutation({
    mutationFn: () =>
      apiFetch<void>("/auth/me/profile", {
        method: "PATCH",
        body: {
          name: name.trim(),
          // A set country is locked server-side; only send it when first setting it.
          ...(user?.country ? {} : { country: country || null }),
          phone: phone.trim() || null,
        },
      }),
    onSuccess: () => {
      setSavedProfile({ name: name.trim(), country, phone: phone.trim() });
      qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      qc.invalidateQueries({ queryKey: ["store", "pricing-context"] });
      toast.success("Profile saved");
    },
    onError: (err: Error) => {
      toast.error(err.message ?? "Failed to save profile");
    },
  });

  // Avatar upload / delete. Both flip the session cache so the header avatar
  // updates immediately; the API returns the fully resolved URL.
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadAvatar = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return apiFetchMultipart<{ avatar: string | null }>(
        "/auth/me/avatar",
        form,
      );
    },
    onSuccess: (next) => {
      setAvatar(next.avatar ?? "");
      qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      toast.success("Photo updated");
    },
    onError: (err: Error) => {
      toast.error(err.message ?? "Failed to upload photo");
    },
  });
  const deleteAvatar = useMutation({
    mutationFn: () =>
      apiFetch<{ avatar: string | null }>("/auth/me/avatar", {
        method: "DELETE",
      }),
    onSuccess: (next) => {
      setAvatar(next.avatar ?? "");
      qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      toast.success("Photo removed");
    },
    onError: (err: Error) => {
      toast.error(err.message ?? "Failed to remove photo");
    },
  });

  function handleFilePicked(file: File | undefined) {
    if (!file) return;
    if (file.size > AVATAR_MAX_BYTES) {
      toast.error(
        `Photo must be under ${Math.floor(AVATAR_MAX_BYTES / (1024 * 1024))} MB`,
      );
      return;
    }
    uploadAvatar.mutate(file);
  }

  if (isLoading) {
    return (
      <div className="space-y-8 p-6 md:p-8">
        <div className="space-y-2">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="space-y-8 p-6 md:p-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Account</h1>
        <p className="text-muted-foreground">
          Manage your profile and notification preferences.
        </p>
      </div>

      {/* Profile */}
      <Reveal y={20}>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Profile</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-start gap-4">
              <Avatar className="h-16 w-16 transition-transform duration-300 hover:scale-105">
                {avatar && <AvatarImage src={avatar} alt="" />}
                <AvatarFallback className="brand-gradient text-lg text-white">
                  {initials(user?.name ?? "?")}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1 space-y-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={AVATAR_ACCEPT}
                  className="hidden"
                  onChange={(e) => {
                    handleFilePicked(e.target.files?.[0]);
                    // Reset so re-picking the same file re-fires onChange.
                    e.target.value = "";
                  }}
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uploadAvatar.isPending}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploadAvatar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    {uploadAvatar.isPending
                      ? "Uploading…"
                      : avatar
                        ? "Change photo"
                        : "Upload photo"}
                  </Button>
                  {avatar && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={deleteAvatar.isPending}
                      onClick={() => deleteAvatar.mutate()}
                    >
                      {deleteAvatar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                      {deleteAvatar.isPending ? "Removing…" : "Remove"}
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  PNG, JPG, WebP, or GIF. Max 5 MB.
                </p>
              </div>
            </div>
            <Stagger className="grid gap-4 sm:grid-cols-2" gap={0.05}>
              <FormField label="Full name">
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                />
              </FormField>
              <FormField label="Email">
                <Input
                  value={user?.email ?? ""}
                  type="email"
                  readOnly
                  className="cursor-not-allowed opacity-60"
                />
              </FormField>
              <ProfileCountryField
                value={user?.country || country}
                onChange={setCountry}
                locked={Boolean(user?.country)}
              />
              {/* SMS reminder destination is paused; keep the profile phone field. */}
              <FormField label="Phone">
                <PhoneInput
                  country={country}
                  value={phone}
                  onChange={setPhone}
                />
              </FormField>
            </Stagger>
            <Magnetic strength={0.15}>
              <Button
                className="sheen"
                disabled={profileMutation.isPending || !profileChanged}
                onClick={handleProfileSubmit}
              >
                {profileMutation.isPending && <Loader2 className="animate-spin" />}
                {profileMutation.isPending ? "Saving…" : "Save changes"}
              </Button>
            </Magnetic>
          </CardContent>
        </Card>
      </Reveal>

      <ChangePasswordCard />

      {/* Notification preferences */}
      <Reveal y={20} delay={0.12}>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Bell className="h-4 w-4 text-primary" /> Notification preferences
            </CardTitle>
            <CardDescription>
              Choose which email reminders you receive from GRS Learning.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1">
            <div className="hidden grid-cols-[minmax(0,1fr)_120px] items-center gap-2 px-1 pb-2 text-xs font-medium text-muted-foreground sm:grid">
              <span />
              <span className="flex items-center justify-center gap-1">
                <Mail className="h-3.5 w-3.5" /> Email reminders
              </span>
              {/* SMS column paused:
              <span className="flex items-center justify-center gap-1">
                <MessageSquare className="h-3.5 w-3.5" /> SMS
              </span>
              */}
            </div>
            <Stagger gap={0.04}>
              {REMINDER_TRIGGERS.map((trigger, i) => (
                <StaggerItem key={trigger} y={10}>
                  {i > 0 && <Separator />}
                  <div className="grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_120px] sm:items-center sm:gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-medium">
                        {REMINDER_TRIGGER_COPY[trigger].title}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {REMINDER_TRIGGER_COPY[trigger].description}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 sm:justify-center">
                      <span className="text-xs text-muted-foreground sm:hidden">
                        Email reminders
                      </span>
                      <Switch
                        aria-label={`${REMINDER_TRIGGER_COPY[trigger].title} email reminders`}
                        checked={prefs[trigger].email}
                        disabled={prefsLoading || prefsMutation.isPending}
                        onCheckedChange={() => toggleEmail(trigger)}
                      />
                    </div>
                    {/* SMS toggle paused:
                    <div className="flex items-center gap-2 sm:justify-center">
                      <span className="text-xs text-muted-foreground sm:hidden">SMS</span>
                      <Switch
                        checked={prefs[trigger].sms}
                        disabled={prefsMutation.isPending}
                        onCheckedChange={() => toggleSms(trigger)}
                      />
                    </div>
                    */}
                  </div>
                </StaggerItem>
              ))}
            </Stagger>
            <p className="pt-3 text-xs text-muted-foreground">
              Reminders are sent to the email address on your account when you meet the reminder conditions.
            </p>
          </CardContent>
        </Card>
      </Reveal>
    </div>
  );
}
