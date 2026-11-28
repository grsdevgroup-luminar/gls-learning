'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useRegister } from '@/lib/api/session';
import { useStore } from '@/lib/context/store';
import { ApiError } from '@/lib/api/errors';
import { Stagger, Magnetic } from '@/components/shared/motion';
import { FormField } from '@/components/shared/form-field';
import { CountryField } from '@/components/shared/country-field';
import { Button } from '@/components/ui/button';
import { CoursePreferencesModal } from '@/components/shared/course-preferences-modal';
import { Globe2, Loader2, Mail, User } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  AuthCard,
  AuthDivider,
  AuthError,
  AuthHeading,
  AuthInput,
  PasswordInput,
  authButton,
  authControl,
  type FormError,
} from '@/components/shared/auth-ui';
import { toast } from 'sonner';
import { registerSchema } from '@grslearning/shared';
import { PasswordRequirements } from '@/components/shared/password-requirements';

function SignupForm() {
  const register = useRegister();
  const { setRegionCode } = useStore();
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
  const [password, setPassword] = useState('');
  const [country, setCountry] = useState<string>('');
  const [validationError, setValidationError] = useState<FormError>(null);
  const [preferenceOpen, setPreferenceOpen] = useState(false);


  async function create() {
    const result = registerSchema.safeParse({
      name,
      email,
      password,
      country,
    });
    if (!result.success) {
      setValidationError({ message: result.error.issues[0]?.message ?? 'Enter valid account details' });
      return;
    }
    setValidationError(null);
    try {
      await register.mutateAsync(result.data);
      // Pricing regions use ISO alpha-2 codes, which are carried alongside
      // the country name in the signup selector. Persist it before redirecting
      // so cart and checkout quote the same selected billing region.
      if (country) setRegionCode(country);
      toast.success('Account created!', {
        description: 'Welcome to GRS Learning 🎉',
      });
      // Hard navigation, not router.push — see login/page.tsx for why: `next`
      // can point at a protected route (e.g. an org-invite join link) that may
      // already be sitting in the router cache as a stale pre-auth redirect.
      setPreferenceOpen(true);
    } catch (err) {
      const message =
        err instanceof ApiError ? err.displayMessage : 'Sign up failed';
      setValidationError({ title: 'Could not create account', message });
    }
  }

  return (
    <>
    <AuthCard>
      <AuthHeading title="Create your account">It&apos;s free to get started</AuthHeading>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <Stagger className="space-y-5" gap={0.06}>
          <FormField label="Full name" htmlFor="signup-name">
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
          </FormField>
          <FormField label="Password" htmlFor="signup-password">
            <PasswordInput
              id="signup-password"
              placeholder="Create a password (min 8 chars)"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setValidationError(null);
              }}
            />
          </FormField>
          {password && <PasswordRequirements value={password} />}
        </Stagger>
        <AuthError error={validationError} />
        <Magnetic strength={0.15} className="mt-7 flex w-full">
          <Button type="submit" className={authButton} disabled={register.isPending}>
            {register.isPending && <Loader2 className="animate-spin" />}
            {register.isPending ? 'Creating…' : 'Create account'}
          </Button>
        </Magnetic>
      </form>
      <p className="mt-4 text-center text-xs text-muted-foreground">
        By signing up you agree to our Terms & Privacy Policy.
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
    />
    </>
  );
}

export default function SignupPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-md px-4 py-16">Loading…</div>}>
      <SignupForm />
    </Suspense>
  );
}
