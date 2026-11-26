import type { CSSProperties } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import s from "./coming-soon.module.css";

export const metadata: Metadata = {
  title: "Coming soon",
  description: "GRS Learning is almost ready. We're putting the finishing touches on something great.",
  robots: { index: false, follow: false },
};

const step = (i: number) => ({ "--i": i }) as CSSProperties;

export default function ComingSoon() {
  return (
    <main className={s.page}>
      <div className={s.aurora} aria-hidden>
        <span className={`${s.orb} ${s.orbA}`} />
        <span className={`${s.orb} ${s.orbB}`} />
        <span className={`${s.orb} ${s.orbC}`} />
      </div>
      <div className={s.grid} aria-hidden />

      <div className={s.content}>
        <div className={`${s.logoWrap} ${s.reveal}`} style={step(0)}>
          <Image src="/GRS-Learning.svg" alt="GRS Learning" width={1536} height={1024} priority className={`${s.logo} ${s.logoLight}`} />
          <Image src="/GRS-Learning-Dark.svg" alt="" width={1536} height={1024} priority className={`${s.logo} ${s.logoDark}`} />
        </div>

        <span className={`${s.pill} ${s.reveal}`} style={step(1)}>
          <span className={s.dot} aria-hidden />
          Launching soon
        </span>

        <h1 className={`${s.title} ${s.reveal}`} style={step(2)}>
          Something great is <span className={s.accent}>taking shape</span>
        </h1>

        <p className={`${s.lead} ${s.reveal}`} style={step(3)}>
          We&apos;re putting the finishing touches on a better way to learn — world-class
          courses, guided progress and certificates that count. Thanks for your patience.
        </p>

        <div className={`${s.progress} ${s.reveal}`} style={step(4)} role="progressbar" aria-label="Site under construction" />
      </div>

      <footer className={`${s.footer} ${s.reveal}`} style={step(5)}>
        © {new Date().getFullYear()} GRS Learning
      </footer>
    </main>
  );
}
