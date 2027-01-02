'use client';

import { useState } from 'react';
import { useAdminSettings, useUpdateSettings } from '@/lib/api/hooks';
import { getApiErrorMessage } from '@/lib/api/errors';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { CreditCard, Building2, Users2, Bell, Check, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { FormSkeleton, PageHeaderSkeleton } from '@/components/shared/loading-skeletons';
import { HomeCoursesCard } from './_components/home-courses-card';

/** Admin notification toggles. Keys are persisted in `settings.notifications`. */
const NOTIFICATION_TOGGLES: { key: string; label: string }[] = [
  { key: 'newEnrollment', label: 'New enrollment alerts' },
  { key: 'dailyRevenue', label: 'Daily revenue summary' },
  { key: 'newReview', label: 'New review notifications' },
];

export default function AdminSettings() {
  const { data: settings, isLoading } = useAdminSettings();
  const update = useUpdateSettings();

  // Local draft for the General card only — it saves on an explicit button.
  // Toggles persist immediately, so they read straight from the server value.
  const [general, setGeneral] = useState({
    platformName: '',
    supportEmail: '',
  });

  // Seed the draft from the server value whenever it (re)loads — adjusting
  // state during render instead of syncing in an effect. `prevSettings` must
  // NOT initialize from `settings` itself, or an already-warm cache at mount
  // time would make them equal on the first render and skip seeding forever.
  const [prevSettings, setPrevSettings] = useState<typeof settings>();
  if (settings && settings !== prevSettings) {
    setPrevSettings(settings);
    setGeneral({
      platformName: settings.platformName,
      supportEmail: settings.supportEmail,
    });
  }

  function save(input: Parameters<typeof update.mutate>[0], msg: string) {
    update.mutate(input, {
      onSuccess: () => toast.success(msg),
      onError: (e) => toast.error(getApiErrorMessage(e)),
    });
  }

  if (isLoading || !settings) {
    return (
      <div className="space-y-6 p-6 md:p-8">
        <PageHeaderSkeleton />
        <div className="rounded-xl border p-6"><FormSkeleton /></div>
        <div className="h-48 animate-pulse rounded-xl bg-muted" />
        <div className="h-48 animate-pulse rounded-xl bg-muted" />
      </div>
    );
  }

  const gateways = [
    {
      id: 'stripe' as const,
      name: 'Stripe',
      desc: 'Cards, Apple Pay, Google Pay',
      on: settings.stripeEnabled,
      field: 'stripeEnabled' as const,
    },
    {
      id: 'paypal' as const,
      name: 'PayPal',
      desc: 'PayPal balance & cards',
      on: settings.paypalEnabled,
      field: 'paypalEnabled' as const,
    },
    {
      id: 'sslcommerz' as const,
      name: 'SSLCommerz',
      desc: 'bKash, Nagad, cards, mobile banking',
      on: settings.sslcommerzEnabled,
      field: 'sslcommerzEnabled' as const,
    },
  ];

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-muted-foreground">
          Configure your platform, payments, and team.
        </p>
      </div>

      {/* General */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-4 w-4 text-primary" /> General
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Platform name</Label>
              <Input
                value={general.platformName}
                onChange={(e) => setGeneral({ ...general, platformName: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Support email</Label>
              <Input
                type="email"
                value={general.supportEmail}
                onChange={(e) => setGeneral({ ...general, supportEmail: e.target.value })}
              />
            </div>
          </div>
          <Button
            onClick={() => save(general, 'Settings saved')}
            disabled={update.isPending}
          >
            {update.isPending && <Loader2 className="animate-spin" />}
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        </CardContent>
      </Card>

      <HomeCoursesCard settings={settings} />

      {/* Payments */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CreditCard className="h-4 w-4 text-primary" /> Payment gateways
          </CardTitle>
          <CardDescription>
            Connect the providers your learners can pay with. Disabling one blocks
            it at checkout.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {gateways.map((g) => (
            <div key={g.id} className="flex items-center gap-3 rounded-lg border p-3">
              <div className="grid h-10 w-10 place-items-center rounded-lg bg-primary/10 text-primary">
                <CreditCard className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-2 text-sm font-medium">
                  {g.name}{' '}
                  <Badge variant="secondary" className={g.on ? 'text-success' : 'text-muted-foreground'}>
                    {g.on ? <><Check className="mr-0.5 h-3 w-3" /> Enabled</> : 'Disabled'}
                  </Badge>
                </div>
                <div className="text-xs text-muted-foreground">{g.desc}</div>
              </div>
              <Switch
                checked={g.on}
                onCheckedChange={(v) =>
                  save({ [g.field]: v }, `${g.name} ${v ? 'enabled' : 'disabled'}`)
                }
              />
            </div>
          ))}
          <div className="flex items-center gap-3 rounded-lg border p-3">
            <div className="flex-1">
              <div className="text-sm font-medium">Automatic renewal of organization plans</div>
              <div className="text-xs text-muted-foreground">
                Charges saved cards through Stripe when a plan ends. Switch off to stop every automatic payment; saved
                cards are kept, so switching it back on resumes them. Also stops while Stripe is disabled.
              </div>
            </div>
            <Switch
              aria-label="Automatic renewal of organization plans"
              checked={settings.orgAutoRenewEnabled}
              onCheckedChange={(v) =>
                save({ orgAutoRenewEnabled: v }, `Automatic renewal ${v ? 'enabled' : 'disabled'}`)
              }
            />
          </div>
        </CardContent>
      </Card>

      {/* Team / instructors */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users2 className="h-4 w-4 text-primary" /> Instructors & team
          </CardTitle>
          <CardDescription>
            People who can create and manage courses.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Manage instructors from the{' '}
            <a href="/admin/instructors" className="text-primary hover:underline">
              Instructors
            </a>{' '}
            page.
          </p>
        </CardContent>
      </Card>

      {/* Notifications */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bell className="h-4 w-4 text-primary" /> Admin notifications
          </CardTitle>
          <CardDescription>
            Emailed to every admin account (each can opt out individually in a
            future update). Enrollment and review alerts go out as they happen;
            the summaries are emailed once a day.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {NOTIFICATION_TOGGLES.map((n) => (
            <div key={n.key} className="flex items-center justify-between">
              <span className="text-sm">{n.label}</span>
              <Switch
                checked={settings.notifications[n.key] ?? false}
                onCheckedChange={(v) =>
                  save(
                    { notifications: { ...settings.notifications, [n.key]: v } },
                    `${n.label} ${v ? 'on' : 'off'}`,
                  )
                }
              />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
