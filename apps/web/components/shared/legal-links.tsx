import Link from "next/link";

/** "Terms & Privacy Policy" in the sign-up forms' consent line. Opens in a new
 *  tab so a half-filled form isn't lost. */
export function LegalLinks() {
  const link = "font-medium text-foreground underline underline-offset-2 hover:text-primary";
  return (
    <>
      <Link href="/terms" target="_blank" className={link}>Terms</Link> &amp;{" "}
      <Link href="/terms#privacy" target="_blank" className={link}>Privacy Policy</Link>
    </>
  );
}
