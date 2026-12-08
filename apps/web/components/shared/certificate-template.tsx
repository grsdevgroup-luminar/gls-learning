import { QRCodeSVG } from "qrcode.react";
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
};

/** Printed on every certificate; the QR code still links the exact certificate. */
const VERIFY_PAGE_URL = "https://grslearning.com/verify";

type CertificateTemplateProps = {
  data: CertificateTemplateData;
  variant?: "preview" | "print" | "small";
};

/** The source certificate is a fixed A4 artwork. The client-supplied static
 * artwork is kept as a background and the variable certificate fields are
 * overlaid at the source PDF's measured coordinates. */
export function CertificateTemplate({ data, variant = "preview" }: CertificateTemplateProps) {
  const courseDates = formatCourseDates(data.courseStartDate, data.courseEndDate);
  const certifiedBy = data.certifiedBy?.trim();
  const certifiedFor = data.certifiedFor?.trim();
  const websiteLabel = CERTIFICATE_WEBSITE
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");

  return (
    <article
      className={`certificate-template certificate-template--${variant}`}
      aria-label="Achievement Certificate"
    >
      <img className="certificate-template__background" src="/certificate/certificate-background-clean.png" alt="" aria-hidden="true" />
      <div className="certificate-template__footer" aria-label="Certificate issuer and verification details">
        <span>Issued by:</span>
        <span>GRS Learning</span>
        <span>Head Office: Suite 34, Benson House, 2 Benson Street, Toowong, QLD 4066, Australia,</span>
        <span className="certificate-template__footer-contact">
          Phone: (+61) 1300 007 477 | Email: <strong>{CERTIFICATE_CONTACT_EMAIL}</strong> | Web: <strong>{websiteLabel}</strong>
        </span>
        <span className="certificate-template__footer-verify">
          Verify this certificate at:{" "}
          <a href={VERIFY_PAGE_URL} target="_blank" rel="noopener noreferrer">{VERIFY_PAGE_URL}</a>
        </span>
      </div>
      <div className="certificate-template__qr" aria-label="Scan to verify this certificate">
        <QRCodeSVG value={data.verificationUrl} size={200} includeMargin bgColor="#ffffff" fgColor="#111111" />
      </div>
      <main className="certificate-template__content">
        <h1><span>Achievement</span> <strong>Certificate</strong></h1>
        <p className="certificate-template__intro">This is to certify that:</p>
        <p className="certificate-template__student" style={{ fontSize: singleLineFontSize(data.studentName, 11, 177) }}>{data.studentName}</p>
        <p className="certificate-template__completion">has successfully completed the course assessment and examination for the:</p>
        <div className="certificate-template__course-details">
          <h2 style={{ fontSize: courseTitleFontSize(data.courseName) }}>{data.courseName}</h2>
          {certifiedBy && certifiedFor ? (
            <p className="certificate-template__certification">
              This Course is certified by <strong>{certifiedBy}</strong> for Training of {certifiedFor}.
            </p>
          ) : null}
          <section className="certificate-template__metadata" aria-label="Certificate details">
            <MetadataItem label="Certificate Number" value={data.certificateNumber} />
            <MetadataItem label="Unique ID Number" value={data.uniqueId} />
            <MetadataItem label="Course Number" value={data.courseNumber} />
            <MetadataItem label="Course Dates" value={courseDates} />
            <MetadataItem label="Issue Date" value={data.issueDate} />
          </section>
        </div>
        <p className="certificate-template__validity">This certificate is valid for five (5) years from the date of issue for registration as a Principal Auditor.</p>
      </main>
    </article>
  );
}

function MetadataItem({ label, value }: { label: string; value: string }) {
  return <p className="certificate-template__metadata-item"><span>{label}</span><strong>{value || "-"}</strong></p>;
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

function courseTitleFontSize(title: string) {
  const length = Math.max(1, title.trim().length);
  for (let size = 11.3; size > 5; size -= 0.1) {
    const charsPerLine = Math.floor(TITLE_WIDTH_MM / (size * 0.5));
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
function singleLineFontSize(value: string, max: number, widthMm: number) {
  const length = Math.max(1, value.trim().length);
  const size = Math.min(max, widthMm / (length * 0.52));
  return `${Math.max(5, size).toFixed(1)}mm`;
}
