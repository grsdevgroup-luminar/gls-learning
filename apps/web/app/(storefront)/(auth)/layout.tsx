import { Globe2, GraduationCap, Award } from "lucide-react";
import { Reveal, Stagger, StaggerItem } from "@/components/shared/motion";

const perks = [
  { icon: GraduationCap, title: "500,000+ learners", body: "Join a global community growing their skills." },
  { icon: Globe2, title: "Region-fair pricing", body: "Prices adjusted to where you live." },
  { icon: Award, title: "Certificates of completion", body: "Verifiable proof of what you've learned." },
];

/** Split-screen shell shared by every auth page: brand panel left, form right. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto grid min-h-[calc(100vh-4rem)] overflow-x-clip w-full max-w-6xl items-stretch gap-8 px-4 py-8 sm:py-12 lg:grid-cols-[1fr_1.05fr] lg:gap-14">
      {/* Brand panel — desktop only. Editorial, unboxed: sits on the page canvas
          and is separated from the form by a soft gradient hairline. */}
      <Reveal y={20} className="relative isolate hidden lg:flex lg:flex-col lg:justify-center lg:py-6 lg:pr-6">
        <SilkWaves />
        <div
          aria-hidden
          className="absolute -right-7 top-1/2 h-3/4 w-px -translate-y-1/2 bg-linear-to-b from-transparent via-border to-transparent"
        />

        <p className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.22em] text-muted-foreground">
          <span className="h-px w-8 bg-linear-to-r from-(--aurora-1) to-(--aurora-3)" />
          GRS Learning
        </p>
        <h2 className="text-display mt-5 text-4xl xl:text-[3.25rem] xl:leading-[1.05]">
          Learn anything,
          <br />
          <span className="text-brand-gradient auth-shimmer">anywhere.</span>
        </h2>
        <p className="mt-5 max-w-sm text-base leading-relaxed text-muted-foreground">
          Courses from expert instructors, priced fairly for your region.
        </p>

        <Stagger className="mt-12 max-w-md divide-y divide-border/60 border-y border-border/60" gap={0.1}>
          {perks.map(({ icon: Icon, title, body }) => (
            <StaggerItem key={title} y={10} className="group flex items-center gap-4 py-4">
              <span className="relative grid size-10 shrink-0 place-items-center rounded-full bg-background text-primary shadow-sm ring-1 ring-border transition-[box-shadow,transform] duration-300 group-hover:-translate-y-0.5 group-hover:shadow-md group-hover:ring-primary/30">
                <Icon className="size-4.5" strokeWidth={1.75} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold tracking-tight">{title}</span>
                <span className="mt-0.5 block text-sm text-muted-foreground">{body}</span>
              </span>
            </StaggerItem>
          ))}
        </Stagger>
      </Reveal>

      {/* Form column */}
      <div className="flex items-center justify-center">
        <div className="w-full max-w-[440px]">{children}</div>
      </div>
    </div>
  );
}

/** A single fine "silk ribbon" — a tight bundle of hairlines drifting slowly
 *  along the bottom of the panel, clear of the copy. */
function SilkWaves() {
  const lines = Array.from({ length: 8 }, (_, i) => {
    const y = 80 + (i - 3.5) * 4;
    const a = 30 + i * 3;
    const x0 = -600 - i * 14;
    let d = `M ${x0} ${y} Q ${x0 + 150} ${y - a} ${x0 + 300} ${y}`;
    for (let x = x0 + 600; x <= 2400; x += 300) d += ` T ${x} ${y}`;
    return { d, opacity: 0.25 + 0.35 * Math.sin((i / 7) * Math.PI) };
  });
  return (
    <svg
      aria-hidden
      viewBox="0 0 1200 160"
      preserveAspectRatio="none"
      className="auth-waves pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-28 w-full"
    >
      <defs>
        <linearGradient id="auth-silk" x1="0" x2="1">
          <stop offset="0%" style={{ stopColor: "var(--aurora-1)" }} />
          <stop offset="50%" style={{ stopColor: "var(--aurora-2)" }} />
          <stop offset="100%" style={{ stopColor: "var(--aurora-3)" }} />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#auth-silk)" strokeWidth="1" vectorEffect="non-scaling-stroke">
        {lines.map((l, i) => (
          <path key={i} d={l.d} opacity={l.opacity} vectorEffect="non-scaling-stroke" className="auth-wave" />
        ))}
      </g>
    </svg>
  );
}
