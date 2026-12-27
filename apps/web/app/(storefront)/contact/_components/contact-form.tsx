"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Mail, Phone, Send, User } from "lucide-react";
import {
  CONTACT_TOPICS,
  contactMessageSchema,
  MAX_CONTACT_MESSAGE_LENGTH,
  type ContactMessageInput,
  type ContactTopic,
} from "@grslearning/shared";
import {
  AuthError, AuthInput, authButton, authSelect, authTextarea, fieldErrorSummary, revealFirstError, type FormError,
} from "@/components/shared/auth-ui";
import { FormField } from "@/components/shared/form-field";
import { Stagger } from "@/components/shared/motion";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { useSession } from "@/lib/api/session";
import { cn } from "@/lib/utils";

type FieldErrors = Partial<Record<keyof ContactMessageInput, string>>;

export function ContactForm({
  initialTopic = CONTACT_TOPICS[0],
  initialMessage = "",
}: {
  initialTopic?: ContactTopic;
  initialMessage?: string;
}) {
  const { user } = useSession();
  // null = untouched, so a signed-in visitor's details fill in once loaded.
  const [nameInput, setName] = useState<string | null>(null);
  const [emailInput, setEmail] = useState<string | null>(null);
  const name = nameInput ?? user?.name ?? "";
  const email = emailInput ?? user?.email ?? "";
  const [phone, setPhone] = useState("");
  const [topic, setTopic] = useState<string>(initialTopic);
  const [message, setMessage] = useState(initialMessage);
  const [trap, setTrap] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<FormError>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const sentRef = useRef<HTMLHeadingElement>(null);

  // The form is replaced by the confirmation, so move focus (and screen readers) to it.
  useEffect(() => {
    if (sentTo) sentRef.current?.focus();
  }, [sentTo]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setFormError(null);
    const parsed = contactMessageSchema.safeParse({ name, email, phone: phone.trim() || undefined, topic, message, trap: trap || undefined });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        next[issue.path[0] as keyof ContactMessageInput] ??= issue.message;
      }
      setErrors(next);
      setFormError(fieldErrorSummary(next));
      revealFirstError(form);
      return;
    }
    setErrors({});
    setSending(true);
    try {
      await api.sendContactMessage(parsed.data);
      setSentTo(parsed.data.email);
      setMessage("");
    } catch (error) {
      setFormError({ title: "Your message wasn't sent", message: getApiErrorMessage(error) });
    } finally {
      setSending(false);
    }
  }

  const card = "gap-0 rounded-2xl border-border/70 p-6 shadow-xl shadow-primary/5 sm:p-9 dark:shadow-black/30";

  if (sentTo) {
    return (
      <Card className={cn(card, "items-center justify-center py-16 text-center sm:py-20")}>
        <CheckCircle2 aria-hidden className="size-12 text-success animate-in zoom-in-50 fade-in-0 duration-500" />
        <h2 ref={sentRef} tabIndex={-1} className="mt-5 text-2xl font-bold tracking-tight outline-none">
          Message sent
        </h2>
        <p className="mt-2 max-w-sm text-[15px] text-muted-foreground">
          Thanks for getting in touch. We&apos;ll reply to <span className="inline-block max-w-full wrap-anywhere font-medium text-foreground">{sentTo}</span>.
        </p>
        <Button variant="outline" className="mt-7" onClick={() => setSentTo(null)}>
          Send another message
        </Button>
      </Card>
    );
  }

  return (
    <Card className={card}>
      <h2 className="text-2xl font-bold tracking-tight">Send us a message</h2>
      <form onSubmit={submit} noValidate className="mt-6">
        <Stagger className="grid gap-5 sm:grid-cols-2" gap={0.05} amount={0.05}>
          <FormField label="Name" htmlFor="contact-name" error={errors.name}>
            <AuthInput icon={User} id="contact-name" autoComplete="name" maxLength={100} value={name} aria-invalid={!!errors.name} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <FormField label="Email" htmlFor="contact-email" error={errors.email}>
            <AuthInput icon={Mail} id="contact-email" type="email" autoComplete="email" maxLength={254} value={email} aria-invalid={!!errors.email} onChange={(e) => setEmail(e.target.value)} />
          </FormField>
          <FormField label="Phone" htmlFor="contact-phone" hint="Optional" error={errors.phone}>
            <AuthInput icon={Phone} id="contact-phone" type="tel" autoComplete="tel" maxLength={30} value={phone} aria-invalid={!!errors.phone} onChange={(e) => setPhone(e.target.value)} />
          </FormField>
          <FormField label="Topic" htmlFor="contact-topic" error={errors.topic}>
            <Select value={topic} onValueChange={(v) => v && setTopic(v)}>
              <SelectTrigger id="contact-topic" className={authSelect}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CONTACT_TOPICS.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField
            className="sm:col-span-2"
            label="Message"
            htmlFor="contact-message"
            hint={`${message.length}/${MAX_CONTACT_MESSAGE_LENGTH}`}
            error={errors.message}
          >
            <Textarea id="contact-message" rows={6} maxLength={MAX_CONTACT_MESSAGE_LENGTH} className={cn(authTextarea, "min-h-40")} value={message} aria-invalid={!!errors.message} onChange={(e) => setMessage(e.target.value)} />
          </FormField>
        </Stagger>
        {/* Spam trap: out of sight, tab order and the accessibility tree. */}
        <div aria-hidden className="absolute -left-[9999px] size-px overflow-hidden">
          <input type="text" name="contact-trap" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
        </div>
        <AuthError error={formError} />
        <Button type="submit" disabled={sending} className={cn(authButton, "mt-6")}>
          {sending ? <><Loader2 className="animate-spin" /> Sending…</> : <><Send /> Send message</>}
        </Button>
      </form>
    </Card>
  );
}
