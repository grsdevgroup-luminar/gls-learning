import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Coming soon",
  robots: { index: false, follow: false },
};

export default function ComingSoon() {
  return (
    <main className="flex min-h-screen flex-1 flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-4xl font-bold">GRS Learning</h1>
      <p className="text-lg text-muted-foreground">
        We&apos;re putting the finishing touches on the site. Check back soon.
      </p>
    </main>
  );
}
