import { Fragment, type CSSProperties } from "react";
import { QRCodeSVG } from "qrcode.react";
// Bundled certificate typefaces (organization style presets). Only the
// @font-face rules load here; a font file downloads only when it's used.
import "@fontsource/montserrat/400.css";
import "@fontsource/montserrat/700.css";
import "@fontsource/playfair-display/400.css";
import "@fontsource/playfair-display/700.css";
import "@fontsource/eb-garamond/400.css";
import "@fontsource/eb-garamond/700.css";
import type { CertificateIssuerDto } from "@grslearning/shared";
import {
  CERTIFICATE_CONTACT_EMAIL,
  CERTIFICATE_WEBSITE,
} from "@/lib/certificate-config";

export type CertificateTemplateData = {
  studentName: string;
  courseName: string;
  certificateNumber: string;
  uniqueId: string;
  courseNumber: string;
  courseStartDate: string;
  courseEndDate: string;
  issueDate: string;
  verificationUrl: string;
  /** "This Course is certified by {certifiedBy} for Training of {certifiedFor}."
   *  The line is left off if either is empty. */
  certifiedBy?: string;
  certifiedFor?: string;
  /** An organization's branding, for certificates of courses it owns.
   *  Null/absent prints the standard GRS Learning certificate. */
  issuer?: CertificateIssuerDto | null;
};

/** Printed on GRS certificates; the QR code still links the exact certificate. */
const VERIFY_PAGE_URL = "https://grslearning.com/verify";

/** left | center | right; anything else falls back to `fallback`. */
function position(value: string | undefined, fallback: "left" | "center" | "right") {
  return value === "left" || value === "center" || value === "right" ? value : fallback;
}

/** Organization certificates are drawn in CSS on the chosen page colour, with
 *  no GRS branding (logo, watermark, verify link or QR code): only the
 *  organization's logo and its own watermark, as transparent layers on top. */

/** One typeface per preset, used for every line on the page. `width` scales
 *  the fitting estimates relative to Times bold, so long names and titles
 *  still fit in wider faces. */
const FONT_PRESETS: Record<string, { family: string; width: number }> = {
  classic: { family: '"Times New Roman", "Liberation Serif", serif', width: 1 },
  modern: { family: '"Montserrat", Arial, sans-serif', width: 1.24 },
  elegant: { family: '"Playfair Display", Georgia, serif', width: 1.12 },
  formal: { family: '"EB Garamond", Georgia, serif', width: 0.98 },
};

const HEX = /^#[0-9a-f]{6}$/i;

/** Colours/fonts as CSS variables so the stylesheet keeps the layout. The
 *  GRS certificate sets none of them and keeps its own look. */
function styleFor(issuer: CertificateIssuerDto | null) {
  const font = FONT_PRESETS[issuer?.fontPreset ?? "classic"] ?? FONT_PRESETS.classic;
  if (!issuer) return { font, style: undefined };
  return {
    font,
    style: {
      "--cert-heading-font": font.family,
      "--cert-body-font": font.family,
      "--cert-accent": HEX.test(issuer.accentColor) ? issuer.accentColor : "#303030",
      "--cert-text": HEX.test(issuer.textColor) ? issuer.textColor : "#303030",
      "--cert-paper": HEX.test(issuer.paperColor) ? issuer.paperColor : "#e9e9e9",
    } as CSSProperties,
  };
}

function Watermark({ issuer }: { issuer: CertificateIssuerDto }) {
  switch (issuer.watermark) {
    case "logo":
      return issuer.logo
        ? <img className="certificate-template__watermark-mark certificate-template__watermark-mark--logo" src={issuer.logo} alt="" aria-hidden="true" />
        : null;
    case "custom":
      return issuer.watermarkImage
        ? <img className="certificate-template__watermark-mark" src={issuer.watermarkImage} alt="" aria-hidden="true" />
        : null;
    default:
      // "none", and the retired GRS "R" option on older branding versions.
      return null;
  }
}

type CertificateTemplateProps = {
  data: CertificateTemplateData;
  variant?: "preview" | "print" | "small";
};

/** The source certificate is a fixed A4 artwork. The client-supplied static
 * artwork is kept as a background and the variable certificate fields are
 * overlaid at the source PDF's measured coordinates. */
export function CertificateTemplate({ data, variant = "preview" }: CertificateTemplateProps) {
  const courseDates = formatCourseDates(data.courseStartDate, data.courseEndDate);
  const issuer = data.issuer ?? null;
  // The course's "Certified by" (an accrediting body, or the organization for
  // its own courses, which the course builder fills in for new org courses).
  // An org certificate falls back to the organization's name if it's empty.
  const certifiedBy = data.certifiedBy?.trim() || issuer?.name.trim();
  const certifiedFor = data.certifiedFor?.trim();
  const websiteLabel = CERTIFICATE_WEBSITE
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
  const certificationLine = certifiedBy && certifiedFor ? (
    <p className="certificate-template__certification">
      This Course is certified by <strong>{certifiedBy}</strong> for Training of {certifiedFor}.
    </p>
  ) : null;
  const { font, style } = styleFor(issuer);
  const classes = [
    "certificate-template",
    `certificate-template--${variant}`,
    issuer && "certificate-template--org",
    issuer?.alignment === "center" && "certificate-template--center",
    issuer && `certificate-template--font-${issuer.fontPreset in FONT_PRESETS ? issuer.fontPreset : "classic"}`,
  ].filter(Boolean).join(" ");

  return (
    <article className={classes} style={style} aria-label="Achievement Certificate">
      {issuer ? (
        <>
          <Watermark issuer={issuer} />
          {/* After the watermark, so the "R" never paints over the frame. */}
          {issuer.border !== "none" && (
            <div
              className={`certificate-template__frame certificate-template__frame--${issuer.border === "simple" ? "simple" : "double"}`}
              aria-hidden="true"
            />
          )}
          {/* The organization's logo only, at its own position. */}
          {issuer.logo && (
            <div className={`certificate-template__org-header certificate-template__org-header--${position(issuer.logoAlignment, "center")}`}>
              <img src={issuer.logo} alt={`${issuer.name} logo`} />
            </div>
          )}
          <div className={`certificate-template__org-signatory certificate-template__org-signatory--${position(issuer.signatureAlignment, "left")}`}>
            {issuer.signature
              ? <img src={issuer.signature} alt={`Signature of ${issuer.signatoryName}`} />
              : <div className="certificate-template__org-signature-space" aria-hidden="true" />}
            <span>{issuer.signatoryName}</span>
            <span>{issuer.signatoryTitle}</span>
          </div>
        </>
      ) : (
        <img className="certificate-template__background" src="/certificate/certificate-background-clean.png" alt="" aria-hidden="true" />
      )}
      <div
        className={`certificate-template__footer${issuer ? ` certificate-template__footer--${position(issuer.footerAlignment, "left")}` : ""}`}
        aria-label="Certificate issuer and verification details"
      >
        <span>Issued by:</span>
        {issuer ? (
          <>
            <span>{issuer.name}</span>
            {issuer.address && <span>{issuer.address}</span>}
            {orgContactParts(issuer).length > 0 && (
              <span className="certificate-template__footer-contact">
                {orgContactParts(issuer).map((part, i) => (
                  <Fragment key={part.label}>
                    {i > 0 && " | "}{part.label}: {part.strong ? <strong>{part.value}</strong> : part.value}
                  </Fragment>
                ))}
              </span>
            )}
          </>
        ) : (
          <>
            <span>GRS Learning</span>
            <span>Head Office: Suite 34, Benson House, 2 Benson Street, Toowong, QLD 4066, Australia,</span>
            <span className="certificate-template__footer-contact">
              Phone: (+61) 1300 007 477 | Email: <strong>{CERTIFICATE_CONTACT_EMAIL}</strong> | Web: <strong>{websiteLabel}</strong>
            </span>
          </>
        )}
        {/* GRS certificates only: organization certificates carry no GRS link. */}
        {!issuer && (
          <span className="certificate-template__footer-verify">
            Verify this certificate at:{" "}
            <a href={VERIFY_PAGE_URL} target="_blank" rel="noopener noreferrer">{VERIFY_PAGE_URL}</a>
          </span>
        )}
      </div>
      {/* GRS certificates only: the QR code links to the GRS verify page. */}
      {!issuer && (
        <div className="certificate-template__qr" aria-label="Scan to verify this certificate">
          <QRCodeSVG value={data.verificationUrl} size={200} includeMargin bgColor="#ffffff" fgColor="#111111" />
        </div>
      )}
      <main className="certificate-template__content">
        <h1><span>Achievement</span> <strong>Certificate</strong></h1>
        <p className="certificate-template__intro">This is to certify that:</p>
        <p className="certificate-template__student" style={{ fontSize: singleLineFontSize(data.studentName, 11, 177, font.width) }}>{data.studentName}</p>
        <p className="certificate-template__completion">has successfully completed the course assessment and examination for the:</p>
        <div className="certificate-template__course-details">
          <h2 style={{ fontSize: courseTitleFontSize(data.courseName, font.width) }}>{data.courseName}</h2>
          {/* GRS certificates keep the line under the title (above the
              validity line); organization certificates show it after the
              Issue Date, where the GRS validity line would be. */}
          {!issuer && certificationLine}
          <section className="certificate-template__metadata" aria-label="Certificate details">
            <MetadataItem label="Certificate Number" value={data.certificateNumber} />
            <MetadataItem label="Unique ID Number" value={data.uniqueId} />
            <MetadataItem label="Course Number" value={data.courseNumber} />
            <MetadataItem label="Course Dates" value={courseDates} />
            <MetadataItem label="Issue Date" value={data.issueDate} />
          </section>
          {issuer && certificationLine}
        </div>
        {/* Exemplar Global registration wording: GRS certificates only. */}
        {!issuer && (
          <p className="certificate-template__validity">This certificate is valid for five (5) years from the date of issue for registration as a Principal Auditor.</p>
        )}
      </main>
    </article>
  );
}

function MetadataItem({ label, value }: { label: string; value: string }) {
  return <p className="certificate-template__metadata-item"><span>{label}</span><strong>{value || "-"}</strong></p>;
}

/** "Phone: … | Email: … | Web: …", skipping the optional parts left blank. */
function orgContactParts(issuer: CertificateIssuerDto) {
  return [
    issuer.phone && { label: "Phone", value: issuer.phone, strong: false },
    issuer.email && { label: "Email", value: issuer.email, strong: true },
    issuer.website && {
      label: "Web",
      value: issuer.website.replace(/^https?:\/\//, "").replace(/\/$/, ""),
      strong: true,
    },
  ].filter((p): p is { label: string; value: string; strong: boolean } => Boolean(p));
}

function formatCourseDates(startDate: string, endDate: string) {
  if (startDate && endDate) return `${startDate} TO ${endDate}`;
  return startDate || endDate || "-";
}

/** The course title has a fixed box (176mm wide, up to 3 lines, 27mm tall),
 * so short titles print large and long ones shrink just enough to fit.
 * Widths are estimated from an average Times bold glyph (~0.5em). */
const TITLE_WIDTH_MM = 176;
const TITLE_MAX_HEIGHT_MM = 27;
const TITLE_MAX_LINES = 3;
const TITLE_LINE_HEIGHT = 1.1;

/** `widthFactor` scales the glyph estimate for wider/narrower font presets. */
function courseTitleFontSize(title: string, widthFactor = 1) {
  const length = Math.max(1, title.trim().length);
  for (let size = 11.3; size > 5; size -= 0.1) {
    const charsPerLine = Math.floor(TITLE_WIDTH_MM / (size * 0.5 * widthFactor));
    const lines = estimateLines(title.trim(), charsPerLine, length);
    if (lines <= TITLE_MAX_LINES && lines * size * TITLE_LINE_HEIGHT <= TITLE_MAX_HEIGHT_MM) {
      return `${size.toFixed(1)}mm`;
    }
  }
  return "5mm";
}

/** Word-wrap estimate, so a long word isn't counted as fitting mid-line. */
function estimateLines(text: string, charsPerLine: number, length: number) {
  if (length <= charsPerLine) return 1;
  let lines = 1;
  let current = 0;
  for (const word of text.split(/\s+/)) {
    if (current > 0 && current + 1 + word.length <= charsPerLine) {
      current += 1 + word.length;
    } else if (current === 0 && word.length <= charsPerLine) {
      current = word.length;
    } else {
      // New line; a word longer than a line breaks over several.
      const wordLines = Math.ceil(word.length / charsPerLine);
      lines += current === 0 ? wordLines - 1 : wordLines;
      current = word.length - (wordLines - 1) * charsPerLine;
    }
  }
  return lines;
}

/** Largest size (up to `max` mm) that keeps `value` on one line `widthMm`
 * wide, using the same ~0.52em average Times bold glyph estimate. */
function singleLineFontSize(value: string, max: number, widthMm: number, widthFactor = 1) {
  const length = Math.max(1, value.trim().length);
  const size = Math.min(max, widthMm / (length * 0.52 * widthFactor));
  return `${Math.max(5, size).toFixed(1)}mm`;
}
