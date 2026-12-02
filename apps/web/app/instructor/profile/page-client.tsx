"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, instructorApi } from "@/lib/api/endpoints";
import { apiFetch, apiFetchMultipart } from "@/lib/api/client";
import { getApiErrorMessage } from "@/lib/api/errors";
import { useCategories } from "@/lib/api/hooks";
import { SESSION_QUERY_KEY, useSession } from "@/lib/api/session";
import { isIsoCountryCode, isValidPhone, updateInstructorProfileSchema, type UpdateInstructorProfileInput } from "@grslearning/shared";
import { ApprovalGate } from "../_components/approval-gate";
import { Badge } from "@/components/ui/badge";
import { ShieldCheck, Clock } from "lucide-react";
import { toast } from "sonner";
import { FormSkeleton, PageHeaderSkeleton } from "@/components/shared/loading-skeletons";
import { PhotoCard } from "./_components/photo-card";
import { DetailsCard } from "./_components/details-card";
import { ContactCard } from "./_components/contact-card";
import { SocialLinksCard, type LinkField } from "./_components/social-links-card";
import { PasswordCard } from "./_components/password-card";
import { SaveBar } from "./_components/save-bar";

// Kept in sync with AVATAR_MAX_BYTES on the API.
const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

type FieldErrors = Partial<Record<LinkField | "title", string>>;

export default function InstructorProfile() {
  const qc = useQueryClient();
  const { user } = useSession();
  const { data: profile, isLoading } = useQuery({
    queryKey: ["instructor", "profile"],
    queryFn: instructorApi.profile,
    refetchOnMount: "always",
  });

  const { data: categories = [] } = useCategories();

  const [requestedName, setRequestedName] = useState("");
  const [title, setTitle] = useState("");
  const [expertise, setExpertise] = useState("");
  const [bio, setBio] = useState("");
  const [avatar, setAvatar] = useState("");
  const [sampleUrl, setSampleUrl] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [twitterUrl, setTwitterUrl] = useState("");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [facebookUrl, setFacebookUrl] = useState("");
  const [otherUrl, setOtherUrl] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [country, setCountry] = useState("");
  const [phone, setPhone] = useState("");
  const [savedContact, setSavedContact] = useState({ country: "", phone: "" });
  const [prevUser, setPrevUser] = useState<typeof user>();
  const [saving, setSaving] = useState(false);
  const [savedFields, setSavedFields] = useState<{
    title: string; bio: string; expertise: string; sampleUrl: string;
    linkedinUrl: string; twitterUrl: string; youtubeUrl: string;
    facebookUrl: string; otherUrl: string;
  } | null>(null);
  // Categories load async; fall back to the first once they arrive.
  const expertiseValue = expertise || categories[0] || "";

  if (user && user !== prevUser) {
    const userCountry = user.country && isIsoCountryCode(user.country) ? user.country : "";
    setPrevUser(user);
    setCountry(userCountry);
    setPhone(user.phone ?? "");
    setSavedContact({ country: userCountry, phone: user.phone?.trim() ?? "" });
  }

  function clearError(field: LinkField | "title") {
    setFieldErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  const linkSetters: Record<LinkField, (value: string) => void> = {
    sampleUrl: setSampleUrl,
    linkedinUrl: setLinkedinUrl,
    twitterUrl: setTwitterUrl,
    youtubeUrl: setYoutubeUrl,
    facebookUrl: setFacebookUrl,
    otherUrl: setOtherUrl,
  };
  function handleLinkChange(field: LinkField, value: string) {
    linkSetters[field](value);
    clearError(field);
  }

  // Seed the form once the profile loads — adjusting state during render
  // instead of syncing in an effect. `prevProfile` must NOT initialize from
  // `profile` itself: if the query is already warm in the cache when this
  // component mounts (e.g. client-side nav from a page that primed the same
  // query key), `profile` is non-null on the very first render, so seeding
  // from it would make `prevProfile === profile` immediately — skipping the
  // seed below forever and leaving every field stuck at its initial value.
  const [prevProfile, setPrevProfile] = useState<typeof profile>();
  if (profile && profile !== prevProfile) {
    setPrevProfile(profile);
    setSavedFields({
      title: profile.title?.trim() ?? "",
      bio: profile.bio?.trim() ?? "",
      expertise: profile.expertise ?? "",
      sampleUrl: profile.sampleUrl?.trim() ?? "",
      linkedinUrl: profile.linkedinUrl?.trim() ?? "",
      twitterUrl: profile.twitterUrl?.trim() ?? "",
      youtubeUrl: profile.youtubeUrl?.trim() ?? "",
      facebookUrl: profile.facebookUrl?.trim() ?? "",
      otherUrl: profile.otherUrl?.trim() ?? "",
    });
    setRequestedName(profile.pendingNameChange?.requestedName ?? profile.name);
    setTitle(profile.title ?? "");
    setExpertise(profile.expertise ?? "");
    setBio(profile.bio ?? "");
    setAvatar(profile.avatar ?? "");
    setSampleUrl(profile.sampleUrl ?? "");
    setLinkedinUrl(profile.linkedinUrl ?? "");
    setTwitterUrl(profile.twitterUrl ?? "");
    setYoutubeUrl(profile.youtubeUrl ?? "");
    setFacebookUrl(profile.facebookUrl ?? "");
    setOtherUrl(profile.otherUrl ?? "");
  }

  const nameChangeMutation = useMutation({
    mutationFn: () => instructorApi.requestInstructorNameChange(requestedName.trim()),
    onSuccess: () => {
      toast.success("Name-change request submitted", { description: "An admin must approve it before your profile changes." });
      void qc.invalidateQueries({ queryKey: ["instructor", "profile"] });
      void qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });
  const expertiseChangeMutation = useMutation({
    mutationFn: () => instructorApi.requestInstructorExpertiseChange(expertiseValue.trim()),
    onSuccess: () => {
      toast.success("Expertise-change request submitted", {
        description: "An admin must approve it before your profile changes.",
      });
      void qc.invalidateQueries({ queryKey: ["instructor", "profile"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });
  const saveMutation = useMutation({
    mutationFn: (input: UpdateInstructorProfileInput) => api.updateInstructorProfile(input),
    onSuccess: (_result, input) => {
      setSavedFields({
        title: input.title ?? "",
        bio: input.bio ?? "",
        expertise: input.expertise ?? "",
        sampleUrl: input.sampleUrl ?? "",
        linkedinUrl: input.linkedinUrl ?? "",
        twitterUrl: input.twitterUrl ?? "",
        youtubeUrl: input.youtubeUrl ?? "",
        facebookUrl: input.facebookUrl ?? "",
        otherUrl: input.otherUrl ?? "",
      });
      void qc.invalidateQueries({ queryKey: ["instructor", "profile"] });
    },
  });
  const contactMutation = useMutation({
    mutationFn: (input: { country: string; phone: string; countryLocked: boolean }) =>
      apiFetch<void>("/auth/me/profile", {
        method: "PATCH",
        body: {
          ...(input.countryLocked ? {} : { country: input.country || null }),
          phone: input.phone || null,
        },
      }),
    onSuccess: (_result, input) => {
      setSavedContact({ country: input.country, phone: input.phone });
      void qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      void qc.invalidateQueries({ queryKey: ["store", "pricing-context"] });
    },
  });

  const profileChanged = Boolean(savedFields) && (
    title.trim() !== savedFields!.title ||
    bio.trim() !== savedFields!.bio ||
    expertiseValue !== (savedFields!.expertise || categories[0] || "") ||
    sampleUrl.trim() !== savedFields!.sampleUrl ||
    linkedinUrl.trim() !== savedFields!.linkedinUrl ||
    twitterUrl.trim() !== savedFields!.twitterUrl ||
    youtubeUrl.trim() !== savedFields!.youtubeUrl ||
    facebookUrl.trim() !== savedFields!.facebookUrl ||
    otherUrl.trim() !== savedFields!.otherUrl
  );
  const contactChanged = Boolean(user) && (
    (!user?.country && country !== savedContact.country) ||
    phone.trim() !== savedContact.phone
  );

  async function handleSave() {
    if (saving || (!profileChanged && !contactChanged)) return;
    if (contactChanged) {
      if (!phone.trim()) {
        toast.error("Please enter your phone number.");
        return;
      }
      if (!country) {
        toast.error("Please select your country so we can validate your phone number.");
        return;
      }
      if (!isValidPhone(phone.trim())) {
        toast.error("Please enter a valid phone number for the selected country.");
        return;
      }
    }
    const payload = {
      title: title.trim(),
      bio: bio.trim(),
      expertise: expertiseValue,
      sampleUrl: sampleUrl.trim(),
      linkedinUrl: linkedinUrl.trim(),
      twitterUrl: twitterUrl.trim(),
      youtubeUrl: youtubeUrl.trim(),
      facebookUrl: facebookUrl.trim(),
      otherUrl: otherUrl.trim(),
    };
    const result = profileChanged ? updateInstructorProfileSchema.safeParse(payload) : null;
    if (result && !result.success) {
      const errors: FieldErrors = {};
      for (const issue of result.error.issues) {
        const key = issue.path[0] as LinkField | "title";
        if (key && !errors[key]) errors[key] = issue.message;
      }
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});
    setSaving(true);
    try {
      if (result?.success) await saveMutation.mutateAsync(result.data);
      if (contactChanged) {
        await contactMutation.mutateAsync({
          country,
          phone: phone.trim(),
          countryLocked: Boolean(user?.country),
        });
      }
      toast.success("Profile saved");
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadAvatar = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return apiFetchMultipart<{ avatar: string | null }>("/auth/me/avatar", form);
    },
    onSuccess: (next) => {
      setAvatar(next.avatar ?? "");
      void qc.invalidateQueries({ queryKey: ["instructor", "profile"] });
      void qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      toast.success("Photo updated");
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });
  const deleteAvatar = useMutation({
    mutationFn: () =>
      apiFetch<{ avatar: string | null }>("/auth/me/avatar", { method: "DELETE" }),
    onSuccess: (next) => {
      setAvatar(next.avatar ?? "");
      void qc.invalidateQueries({ queryKey: ["instructor", "profile"] });
      void qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      toast.success("Photo removed");
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  function handleFilePicked(file: File | undefined) {
    if (!file) return;
    if (file.size > AVATAR_MAX_BYTES) {
      toast.error(`Photo must be under ${Math.floor(AVATAR_MAX_BYTES / (1024 * 1024))} MB`);
      return;
    }
    uploadAvatar.mutate(file);
  }

  // ApprovalGate itself queries ["instructor", "profile"] (same key, shared
  // cache) and shows the not-applied/pending/rejected notice for anyone who
  // isn't APPROVED — so the skeleton and form below only ever render for an
  // approved instructor, once `profile` is guaranteed non-null.
  if (isLoading || !profile) {
    return (
      <ApprovalGate>
        <div className="space-y-6 p-6 md:p-8">
          <PageHeaderSkeleton />
          <div className="rounded-xl border p-6"><FormSkeleton /></div>
        </div>
      </ApprovalGate>
    );
  }
  const status = profile.status;

  return (
    <ApprovalGate>
      <div className="space-y-6 p-6 md:p-8">
        <header className="sticky top-14 z-30 -mx-6 flex flex-wrap items-center justify-between gap-3 border-b bg-background/95 px-6 py-3 backdrop-blur md:top-0 md:-mx-8 md:px-8">
          <div className="min-w-0">
            <h1 className="font-heading text-xl font-bold tracking-tight sm:text-2xl">Instructor profile</h1>
            <p className="hidden text-sm text-muted-foreground sm:block">How learners see you across the marketplace.</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Badge
              variant="outline"
              className={status === "APPROVED" ? "gap-1 text-success border-success/30 bg-success/10" : "gap-1 text-warning border-warning/30 bg-warning/10"}
            >
              {status === "APPROVED" ? <ShieldCheck className="size-3" /> : <Clock className="size-3" />}
              {status === "APPROVED" ? "Approved instructor" : status === "PENDING" ? "Pending approval" : "Not approved"}
            </Badge>
            <SaveBar pending={saving} changed={profileChanged || contactChanged} onSave={() => void handleSave()} />
          </div>
        </header>

        <PhotoCard
          name={profile.name}
          title={title}
          avatar={avatar}
          fileInputRef={fileInputRef}
          onFilePicked={handleFilePicked}
          onRemove={() => deleteAvatar.mutate()}
          uploading={uploadAvatar.isPending}
          removing={deleteAvatar.isPending}
        />

        <DetailsCard
          profileName={profile.name}
          profileEmail={profile.email}
          requestedName={requestedName}
          pendingNameChange={profile.pendingNameChange}
          pendingExpertiseChange={profile.pendingExpertiseChange}
          lastRejectedNameChange={profile.lastRejectedNameChange}
          onRequestedNameChange={setRequestedName}
          onRequestNameChange={() => nameChangeMutation.mutate()}
          requestingNameChange={nameChangeMutation.isPending}
          title={title}
          onTitleChange={(v) => { setTitle(v); clearError("title"); }}
          titleError={fieldErrors.title}
          profileExpertise={profile.expertise ?? ""}
          expertiseValue={expertiseValue}
          onExpertiseChange={setExpertise}
          onRequestExpertiseChange={() => expertiseChangeMutation.mutate()}
          requestingExpertiseChange={expertiseChangeMutation.isPending}
          categories={categories}
          bio={bio}
          onBioChange={setBio}
        />

        <ContactCard
          country={user?.country || country}
          phone={phone}
          locked={Boolean(user?.country)}
          onCountryChange={setCountry}
          onPhoneChange={setPhone}
        />

        <SocialLinksCard
          values={{ sampleUrl, linkedinUrl, twitterUrl, youtubeUrl, facebookUrl, otherUrl }}
          errors={fieldErrors}
          onChange={handleLinkChange}
        />

        <PasswordCard />
      </div>
    </ApprovalGate>
  );
}
