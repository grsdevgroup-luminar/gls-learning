'use client';

import Link from 'next/link';
import { LegalLinks } from '@/components/shared/legal-links';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useRegister } from '@/lib/api/session';
import { ApiError } from '@/lib/api/errors';
import { Stagger, Magnetic } from '@/components/shared/motion';
import { FormField } from '@/components/shared/form-field';
import { CountryField } from '@/components/shared/country-field';
import { Button } from '@/components/ui/button';
import { CoursePreferencesModal } from '@/components/shared/course-preferences-modal';
import { Building2, FileBadge, Globe2, Loader2, Mail, User, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  AuthCard,
  AuthDivider,
  AuthError,
  AuthHeading,
  AuthInput,
  OtpField,
  authButton,
  authControl,
  type FormError,
} from '@/components/shared/auth-ui';
import { toast } from 'sonner';
import { OrganizationSignupSchema, businessNumberLabel, registerSchema, type PartnerCustomField } from '@grslearning/shared';
import { CustomFieldsEditor } from '@/components/shared/custom-fields-editor';
import { authApi } from '@/lib/api/auth';

function SignupForm() {
  const register = useRegister();
  const params = useSearchParams();
  // Carried from an org-invite link: prefill the invited email and return to
  // the join page (which auto-claims) after the account is created.
  const next = params.get('next');
  // Locked so someone can't dodge the invite's email-match check (see
  // OrganizationsService.claimInvitation) by signing up under a different
  // address after following the invite link.
  const emailLocked = !!params.get('email') && !!next?.startsWith('/join/');
  const [name, setName] = useState('');
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [code, setCode] = useState('');
  const [country, setCountry] = useState<string>('');
  const [validationError, setValidationError] = useState<FormError>(null);
  const [preferenceOpen, setPreferenceOpen] = useState(false);
  // Org signups apply for review; the org admin account is created on approval.
  const [isOrg, setIsOrg] = useState(params.get('type') === 'organization');
  const [orgName, setOrgName] = useState('');
  const [seats, setSeats] = useState('');
  const [businessNumber, setBusinessNumber] = useState('');
  const [customFields, setCustomFields] = useState<PartnerCustomField[]>([]);
  const [orgPending, setOrgPending] = useState(false);
  const [orgSubmitted, setOrgSubmitted] = useState(false);

  async function applyOrg() {
    const result = OrganizationSignupSchema.safeParse({
      orgName, name, email, code, country, seatCount: seats ? Number(seats) : undefined, businessNumber,
      // Half-filled rows are dropped rather than blocking the form.
      customFields: customFields.filter((f) => f.label.trim() && f.value.trim()),
    });
    if (!result.success) {
      setValidationError({ message: result.error.issues[0]?.message ?? 'Enter valid details' });
      return;
    }
    setValidationError(null);
    setOrgPending(true);
    try {
      await authApi.registerOrganization(result.data);
      setOrgSubmitted(true);
    } catch (err) {
      const message = err instanceof ApiError ? err.displayMessage : 'Could not submit application';
      setValidationError({ title: 'Could not submit application', message });
    } finally {
      setOrgPending(false);
    }
  }


  async function create() {
    const result = registerSchema.safeParse({
      name,
      email,
      code,
      country,
    });
    if (!result.success) {
      setValidationError({ message: result.error.issues[0]?.message ?? 'Enter valid account details' });
      return;
    }
    setValidationError(null);
    try {
      await register.mutateAsync(result.data);
      toast.success('Account created!', {
        description: 'Welcome to GRS Learning 🎉',
      });
      // Hard navigation, not router.push — see login/page.tsx for why: `next`
      // can point at a protected route (e.g. an org-invite join link) that may
      // already be sitting in the router cache as a stale pre-auth redirect.
      // Invited organization team users skip the course interests step;
      // invited learners get it (`interests=1`).
      if (emailLocked && next && params.get('interests') !== '1') {
        window.location.href = next;
        return;
      }
      setPreferenceOpen(true);
    } catch (err) {
      const message =
        err instanceof ApiError ? err.displayMessage : 'Sign up failed';
      setValidationError({ title: 'Could not create account', message });
    }
  }

  if (orgSubmitted) {
    return (
      <AuthCard>
        <AuthHeading icon={Building2} title="Application submitted">
          We&apos;ll review {orgName.trim()} and email {email} once it&apos;s approved. You&apos;ll then sign in
          with that email using a one-time code.
        </AuthHeading>
        <Button className={authButton} render={<Link href="/" />}>Back to home</Button>
      </AuthCard>
    );
  }

  return (
    <>
    <AuthCard>
      <AuthHeading title={isOrg ? 'Register your organization' : 'Create your account'}>
        {isOrg ? 'Train your team on GRS Learning. We review every organization before it goes live.' : <>It&apos;s free to get started</>}
      </AuthHeading>
      {!emailLocked && (
        <div className="mb-6 grid grid-cols-2 gap-1 rounded-lg border p-1" role="radiogroup" aria-label="Account type">
          {[{ org: false, label: 'Learner', Icon: User }, { org: true, label: 'Organization', Icon: Building2 }].map(({ org, label, Icon }) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={isOrg === org}
              onClick={() => { setIsOrg(org); setValidationError(null); }}
              className={cn('flex items-center justify-center gap-2 rounded-md py-2 text-sm font-medium transition-colors', isOrg === org ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
            >
              <Icon className="size-4" /> {label}
            </button>
          ))}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void (isOrg ? applyOrg() : create());
        }}
      >
        <Stagger key={isOrg ? 'org' : 'learner'} className="space-y-5" gap={0.06}>
          {isOrg && (
            <FormField label="Organization name" htmlFor="signup-org">
              <AuthInput
                icon={Building2}
                id="signup-org"
                placeholder="Acme Corp"
                autoComplete="organization"
                required
                value={orgName}
                onChange={(e) => { setOrgName(e.target.value); setValidationError(null); }}
              />
            </FormField>
          )}
          <FormField label={isOrg ? 'Your full name' : 'Full name'} htmlFor="signup-name">
            <AuthInput
              icon={User}
              id="signup-name"
              placeholder="Alex Morgan"
              autoComplete="name"
              required
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setValidationError(null);
              }}
            />
          </FormField>
          <FormField label="Email" htmlFor="signup-email">
            <AuthInput
              icon={Mail}
              id="signup-email"
              type="email"
              placeholder="you@example.com"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              disabled={emailLocked}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value.toLowerCase());
                setValidationError(null);
              }}
            />
            {emailLocked && (
              <p className="text-xs text-muted-foreground">
                This account will be created for the email your invitation was sent to.
              </p>
            )}
          </FormField>
          <FormField label="Country">
            <div className="relative">
              <Globe2 className="pointer-events-none absolute left-3.5 top-1/2 z-10 size-4.5 -translate-y-1/2 text-muted-foreground" />
              <CountryField
                className={cn(authControl, "bg-background/60 pl-11 pr-3.5 dark:bg-input/20")}
                value={country}
                onChange={(code) => {
                  setCountry(code);
                  setValidationError(null);
                }}
              />
            </div>
            {!isOrg && (
              <p className="text-xs text-muted-foreground">
                Used for regional pricing. You can&apos;t change it later.
              </p>
            )}
          </FormField>
          {isOrg && country && (
            // Own Stagger: fields mounted after the form's entrance would stay hidden.
            <Stagger className="space-y-5" gap={0.06}>
            <FormField label="How many learners?" htmlFor="signup-seats">
              <AuthInput
                icon={Users}
                id="signup-seats"
                type="number"
                inputMode="numeric"
                min={1}
                max={10000}
                placeholder="25"
                required
                value={seats}
                onChange={(e) => { setSeats(e.target.value); setValidationError(null); }}
              />
            </FormField>
            <FormField label={businessNumberLabel(country)} htmlFor="signup-business-number">
              <AuthInput
                icon={FileBadge}
                id="signup-business-number"
                placeholder={country === 'AU' ? '51 824 753 556' : undefined}
                required
                value={businessNumber}
                onChange={(e) => { setBusinessNumber(e.target.value); setValidationError(null); }}
              />
            </FormField>
            <FormField label="Additional information" hint={<span className="whitespace-nowrap">optional · {customFields.length}/10</span>}>
              <CustomFieldsEditor value={customFields} onChange={setCustomFields} />
            </FormField>
            </Stagger>
          )}
          <FormField label="Verify your email" htmlFor="signup-code">
            <OtpField
              id="signup-code"
              intent={isOrg ? "organization" : "signup"}
              email={email}
              value={code}
              onChange={(v) => {
                setCode(v);
                setValidationError(null);
              }}
              onError={(message) => setValidationError({ title: 'Could not send code', message })}
            />
          </FormField>
        </Stagger>
        <AuthError error={validationError} />
        <Magnetic strength={0.15} className="mt-7 flex w-full">
          <Button type="submit" className={authButton} disabled={register.isPending || orgPending}>
            {(register.isPending || orgPending) && <Loader2 className="animate-spin" />}
            {isOrg
              ? (orgPending ? 'Submitting…' : 'Submit application')
              : (register.isPending ? 'Creating…' : 'Create account')}
          </Button>
        </Magnetic>
      </form>
      <p className="mt-4 text-center text-xs text-muted-foreground">
        By signing up you agree to our <LegalLinks />.
      </p>
      <AuthDivider />
      <div className="space-y-2 text-center text-sm text-muted-foreground">
        <p>
          Already have an account?{' '}
          <Link href="/login" className="font-semibold text-primary hover:underline">
            Log in
          </Link>
        </p>
        <p>
          Want to teach?{' '}
          <Link href="/teach" className="font-semibold text-primary hover:underline">
            Become an instructor
          </Link>
        </p>
      </div>
    </AuthCard>
    <CoursePreferencesModal
      open={preferenceOpen}
      onSaved={() => { window.location.href = next || "/dashboard"; }}
      onSkip={() => { window.location.href = next || "/dashboard"; }}
    />
    </>
  );
}

/** Remounts when the account type in the link changes, so the footer's
 *  organization link also works while already on this page. */
function SignupFormByType() {
  return <SignupForm key={useSearchParams().get('type') ?? 'learner'} />;
}

export default function SignupPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-md px-4 py-16">Loading…</div>}>
      <SignupFormByType />
    </Suspense>
  );
}
