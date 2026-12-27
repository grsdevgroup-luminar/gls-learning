import type { ReactNode } from "react";
import Link from "next/link";
import { CERTIFICATE_CONTACT_EMAIL } from "@/lib/certificate-config";
import { COMPANY_ADDRESS } from "@/lib/company";

/** Change this whenever the wording below changes. */
export const LAST_UPDATED = "27 December 2026";

export type LegalSection = { id: string; title: string; body: ReactNode };

const contact = <Link href="/contact">Contact page</Link>;
const email = <a href={`mailto:${CERTIFICATE_CONTACT_EMAIL}`}>{CERTIFICATE_CONTACT_EMAIL}</a>;

// These describe how the platform works today. If refunds, course access,
// certificates, payouts, cookies or service providers change, update them too.
// The refund wording must agree with the policy printed on receipts
// (apps/api/src/common/utils/pdf.ts).

export const TERMS: LegalSection[] = [
  {
    id: "agreement",
    title: "About these terms",
    body: (
      <>
        <p>
          These terms apply when you use the GRS Learning website, create an account or take a course.
          &ldquo;GRS Learning&rdquo;, &ldquo;we&rdquo; and &ldquo;us&rdquo; mean GRS Learning, {COMPANY_ADDRESS}.
        </p>
        <p>By creating an account or buying a course, you agree to them. If you don&apos;t agree, please don&apos;t use the service.</p>
      </>
    ),
  },
  {
    id: "account",
    title: "Your account",
    body: (
      <ul>
        <li>Give accurate details and keep them up to date. Your name is printed on your certificates.</li>
        <li>You log in with a one-time code sent to your email, so keep your email account secure and never share a code. Your account is for you alone and can&apos;t be shared.</li>
        <li>If you are under 18, you need a parent or guardian&apos;s permission to use the service.</li>
        <li>Tell us straight away if you think someone else has used your account.</li>
      </ul>
    ),
  },
  {
    id: "payments",
    title: "Prices and payment",
    body: (
      <ul>
        <li>You are charged in Australian dollars (AUD). Prices shown in another currency are estimates, and your bank may use a different rate or add fees.</li>
        <li>Prices can differ between countries. We may check that your location matches the country on your account when you pay.</li>
        <li>Payments are handled by the payment provider you choose at checkout. We don&apos;t receive or store your full card number.</li>
        <li>Discount codes can&apos;t be exchanged for cash and may have an end date or other limits.</li>
      </ul>
    ),
  },
  {
    id: "refunds",
    title: "Refunds",
    body: (
      <>
        <ul>
          <li>To ask for a refund, use our {contact} and include your Order ID. We review each request.</li>
          <li>Approved refunds are normally returned as GRS Learning store credit, which you can use on any course.</li>
          <li>When a course is fully refunded, you lose access to it.</li>
        </ul>
        <p>
          <strong>Your rights under Australian Consumer Law are not affected.</strong>{" "}
          Our services come with
          guarantees that can&apos;t be excluded. If there is a major problem with a course, you may be entitled to
          cancel and get your money back rather than store credit.
        </p>
      </>
    ),
  },
  {
    id: "courses",
    title: "Using courses",
    body: (
      <>
        <p>
          Buying a course gives you a personal, non-transferable right to use it for your own learning. Access
          has no set end date, and continues for as long as we offer the course and your account is in good standing.
        </p>
        <p>If an organisation gave you access, it may end when you leave that organisation or its arrangement with us ends.</p>
        <p>You must not:</p>
        <ul>
          <li>record, download, copy, share or resell course videos or materials, unless we provide them for download;</li>
          <li>remove or get around watermarks or other protection;</li>
          <li>share quiz or assessment answers, or have someone else complete them for you;</li>
          <li>disrupt the service, or try to access accounts or data that aren&apos;t yours.</li>
        </ul>
        <p>We may update courses, for example when a standard is revised.</p>
      </>
    ),
  },
  {
    id: "certificates",
    title: "Certificates",
    body: (
      <ul>
        <li>You receive a certificate when you meet a course&apos;s completion requirements.</li>
        <li>Anyone with a certificate&apos;s number or QR code can check it on our <Link href="/verify">verification page</Link>.</li>
        <li>We may correct a certificate, or revoke it if it was issued by mistake or gained dishonestly. A revoked certificate no longer passes verification.</li>
        <li>A certificate shows that you completed a course. It doesn&apos;t guarantee a job, a licence or registration with another body, which may have its own requirements.</li>
        <li>Organisations can issue certificates for their own courses. Those organisations are responsible for them.</li>
      </ul>
    ),
  },
  {
    id: "content",
    title: "Reviews, comments and uploads",
    body: (
      <>
        <p>
          You keep ownership of what you post. You allow us to host and display it as part of the service. Don&apos;t post
          anything unlawful, abusive, misleading or that belongs to someone else. We may hide or remove content that
          breaks these rules.
        </p>
        <p>The website, courses and branding belong to GRS Learning, our instructors or other licensors.</p>
      </>
    ),
  },
  {
    id: "partners",
    title: "Instructors, partners and organisations",
    body: (
      <ul>
        <li>Instructors and delivery partners must apply, and we may accept or decline an application.</li>
        <li>Instructors must own, or have permission to use, everything in their courses.</li>
        <li>Partners must promote us honestly and must not send spam or make claims we haven&apos;t approved.</li>
        <li>Earnings can be reduced when an order is refunded. Payouts may have a minimum amount and fees, which are shown before you request one.</li>
        <li>Organisations must have the right to add the people they invite, and are responsible for how their administrators use the service.</li>
        <li>If you have a separate written agreement with us, it applies wherever it differs from these terms.</li>
      </ul>
    ),
  },
  {
    id: "ending",
    title: "Suspending or closing accounts",
    body: (
      <p>
        You can stop using the service at any time and ask us to close your account. We may suspend or close an
        account that seriously or repeatedly breaks these terms, or where the law requires it. Where it&apos;s
        reasonable, we&apos;ll tell you why and give you a chance to respond.
      </p>
    ),
  },
  {
    id: "liability",
    title: "Our responsibility to you",
    body: (
      <>
        <p>
          We provide training, not legal, safety or certification advice for your particular situation. We work to keep
          the service available and accurate, but can&apos;t promise it will never be interrupted or contain a mistake.
        </p>
        <p>
          As far as the law allows, we aren&apos;t liable for indirect loss, or for loss you could reasonably have avoided.
          Nothing in these terms limits rights or guarantees that can&apos;t legally be limited, including those under
          Australian Consumer Law.
        </p>
      </>
    ),
  },
  {
    id: "law",
    title: "Changes and governing law",
    body: (
      <>
        <p>
          We may update these terms and will change the date at the top when we do. If a change significantly affects
          you, we&apos;ll take reasonable steps to tell you first. Changes don&apos;t reduce your rights for purchases you&apos;ve already made.
        </p>
        <p>
          The laws of Queensland, Australia apply. If you live elsewhere, you also keep any consumer protection your local law gives you.
        </p>
      </>
    ),
  },
];

export const PRIVACY: LegalSection[] = [
  {
    id: "information",
    title: "Information we collect",
    body: (
      <>
        <p>This policy explains how GRS Learning handles your personal information. We collect:</p>
        <ul>
          <li><strong>Account details:</strong> your name and email, and your country, phone number and photo if you add them.</li>
          <li><strong>Learning records:</strong> your courses, progress, watch time, quiz answers and results, notes, reviews, comments and certificates.</li>
          <li><strong>Purchases:</strong> what you bought, amounts, country, discount codes, store credit and the payment provider&apos;s reference. Not your full card number.</li>
          <li><strong>Applications:</strong> what instructors and delivery partners send us, such as experience, links, a CV or supporting documents, and details needed for payouts.</li>
          <li><strong>Messages:</strong> what you send through our contact form or by email, including job enquiries.</li>
          <li><strong>Technical details:</strong> your IP address, browser type and sign-in times, and records of errors and important account actions.</li>
        </ul>
        <p>
          Most of this comes from you. Some may come from an organisation or partner that invites you, or from a payment
          provider. We also hold records of certificates issued through our previous website.
        </p>
      </>
    ),
  },
  {
    id: "use",
    title: "How we use it",
    body: (
      <ul>
        <li>To run your account, deliver courses, mark assessments and issue certificates.</li>
        <li>To take payments, handle refunds and pay instructors and partners.</li>
        <li>To answer your questions and send service messages, such as receipts and login codes.</li>
        <li>To suggest courses and send learning reminders.</li>
        <li>To prevent fraud, protect course content and keep the service secure. For example, your email address appears as a watermark on course videos while you watch.</li>
        <li>To fix problems, improve the service and meet our legal obligations.</li>
      </ul>
    ),
  },
  {
    id: "sharing",
    title: "Who can see it",
    body: (
      <>
        <p>We don&apos;t sell your personal information. We share it only as needed with:</p>
        <ul>
          <li><strong>Payment providers:</strong> Stripe, PayPal or SSLCommerz, depending on what you choose.</li>
          <li><strong>Service providers</strong> that host our website, stream video, store files, deliver email and monitor errors.</li>
          {/* Matches AdminService.studentProfile, which org admins can open for their members. */}
          <li><strong>Your organisation,</strong> if you join one: its administrators can see your profile, including your contact details, interests, total spending, and all your courses, progress and certificates, not only the ones it gave you.</li>
          <li><strong>Delivery partners:</strong> a partner that gives you access to a course can see your name and email. If you buy through a partner&apos;s link or code, they can see your name, what you bought and the amount.</li>
          <li><strong>Instructors,</strong> for running their courses, such as answering questions and marking written answers.</li>
          <li><strong>Authorities or advisers,</strong> where the law requires or allows it.</li>
        </ul>
        <p>
          <strong>Some information is public.</strong>{" "}
          Your name appears with reviews and comments you post. Anyone with your
          certificate&apos;s number, unique ID or QR code can see your name, the course, its dates and the certificate&apos;s details.
        </p>
      </>
    ),
  },
  {
    id: "overseas",
    title: "Where it is kept",
    body: (
      <p>
        Some of our providers, instructors and partners are outside Australia, so your information may be stored or seen in
        other countries. We take reasonable steps to make sure it is handled in line with Australian privacy law.
      </p>
    ),
  },
  {
    id: "cookies",
    title: "Cookies and browser storage",
    body: (
      <>
        <p>We use only what the service needs to work:</p>
        <ul>
          <li><strong>Cookies</strong> that keep you signed in securely.</li>
          <li><strong>Browser storage</strong> that remembers your cart, discount code, light or dark theme and where you stopped in a video.</li>
        </ul>
        <p>
          We don&apos;t use advertising or analytics cookies. Payment and video providers may set their own when you use their
          services. If you block our cookies, you won&apos;t be able to sign in.
        </p>
      </>
    ),
  },
  {
    id: "retention",
    title: "Security and how long we keep it",
    body: (
      <>
        <p>
          We protect your information with measures such as encrypted connections, one-time login codes and limits on who can
          access it. No system is completely secure. If a data breach is likely to cause you serious harm, we&apos;ll notify you as the law requires.
        </p>
        <p>
          We keep information while you have an account and for as long as we need it afterwards. We keep order records to meet
          tax and accounting rules, and certificate records so certificates can still be verified.
        </p>
      </>
    ),
  },
  {
    id: "choices",
    title: "Your choices and rights",
    body: (
      <>
        <ul>
          <li>Update your details, or turn off learning reminders, in your <Link href="/account">account settings</Link>.</li>
          <li>Ask us for a copy of your information, or to correct or delete it. We may need to confirm who you are, and we&apos;ll explain if we have to keep something.</li>
          <li>You may have other rights where you live, and we&apos;ll respect those that apply.</li>
        </ul>
        <p>
          For privacy questions or complaints, use our {contact} or email {email}. If you aren&apos;t happy with our answer, you
          can contact the <a href="https://www.oaic.gov.au" target="_blank" rel="noopener noreferrer">Office of the Australian Information Commissioner</a>.
        </p>
      </>
    ),
  },
  {
    id: "privacy-changes",
    title: "Changes to this policy",
    body: <p>We&apos;ll update this page and its date when our practices change, and take reasonable steps to tell you about significant changes.</p>,
  },
];
