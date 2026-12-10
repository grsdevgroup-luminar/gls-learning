import { readFileSync } from "node:fs";
import { join } from "node:path";
import PDFDocument from "pdfkit";
import { COMPANY } from "./company";

/**
 * Minimal single-page PDF writer — enough for certificates and receipts, which
 * are a handful of text lines and a border. Writing the ~70 lines of PDF
 * syntax here avoids pulling in a PDF toolkit (pdfkit/puppeteer) that would
 * dwarf the feature it serves.
 *
 * Only the base-14 fonts (Helvetica / Helvetica-Bold) are used, so no font
 * embedding is needed and the output is deterministic.
 */

export type PdfAlign = "left" | "center" | "right";

export interface PdfLine {
  text: string;
  /** Distance from the *bottom* of the page, in points (PDF origin). */
  y: number;
  /** Left edge (or anchor for centered/right text). Defaults to page centre. */
  x?: number;
  size?: number;
  bold?: boolean;
  align?: PdfAlign;
  /** 0 = black, 1 = white. */
  gray?: number;
}

export interface PdfRect {
  x: number;
  y: number;
  w: number;
  h: number;
  gray?: number;
  fillGray?: number;
  lineWidth?: number;
}

export interface PdfCircle {
  x: number;
  y: number;
  r: number;
  gray?: number;
  fillGray?: number;
  lineWidth?: number;
}

export interface PdfPage {
  width: number;
  height: number;
  lines: PdfLine[];
  rects?: PdfRect[];
  circles?: PdfCircle[];
}

/**
 * Approximate Helvetica advance width. The real answer needs per-glyph AFM
 * metrics; for centring a title this is within a couple of points.
 * ponytail: naive metric — swap in AFM widths if text ever needs to align to a
 * column or wrap.
 */
function textWidth(text: string, size: number, bold: boolean): number {
  return text.length * size * (bold ? 0.55 : 0.5);
}

/** PDF strings are latin-1 byte strings; `(`, `)` and `\` must be escaped. */
function escapeText(text: string): string {
  return [...text]
    .map((ch) => (ch.charCodeAt(0) > 255 ? "?" : ch))
    .join("")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function contentStream(page: PdfPage): string {
  const ops: string[] = [];

  for (const r of page.rects ?? []) {
    const g = r.gray ?? 0;
    if (r.fillGray !== undefined)
      ops.push(`${r.fillGray} g ${r.x} ${r.y} ${r.w} ${r.h} re f`);
    ops.push(`${g} G ${r.lineWidth ?? 1} w ${r.x} ${r.y} ${r.w} ${r.h} re S`);
  }

  for (const c of page.circles ?? []) {
    const k = 0.5522847498;
    const cp = c.r * k;
    const path = [
      `${(c.x + c.r).toFixed(2)} ${c.y.toFixed(2)} m`,
      `${(c.x + c.r).toFixed(2)} ${(c.y + cp).toFixed(2)} ${(c.x + cp).toFixed(2)} ${(c.y + c.r).toFixed(2)} ${c.x.toFixed(2)} ${(c.y + c.r).toFixed(2)} c`,
      `${(c.x - cp).toFixed(2)} ${(c.y + c.r).toFixed(2)} ${(c.x - c.r).toFixed(2)} ${(c.y + cp).toFixed(2)} ${(c.x - c.r).toFixed(2)} ${c.y.toFixed(2)} c`,
      `${(c.x - c.r).toFixed(2)} ${(c.y - cp).toFixed(2)} ${(c.x - cp).toFixed(2)} ${(c.y - c.r).toFixed(2)} ${c.x.toFixed(2)} ${(c.y - c.r).toFixed(2)} c`,
      `${(c.x + cp).toFixed(2)} ${(c.y - c.r).toFixed(2)} ${(c.x + c.r).toFixed(2)} ${(c.y - cp).toFixed(2)} ${(c.x + c.r).toFixed(2)} ${c.y.toFixed(2)} c`,
    ].join(" ");
    if (c.fillGray !== undefined) ops.push(`${c.fillGray} g ${path} f`);
    ops.push(`${c.gray ?? 0} G ${c.lineWidth ?? 1} w ${path} S`);
  }

  for (const line of page.lines) {
    const size = line.size ?? 12;
    const font = line.bold ? "/F2" : "/F1";
    const width = textWidth(line.text, size, !!line.bold);
    const anchor = line.x ?? page.width / 2;
    const align = line.align ?? (line.x === undefined ? "center" : "left");
    const x =
      align === "center"
        ? anchor - width / 2
        : align === "right"
          ? anchor - width
          : anchor;
    ops.push(
      `BT ${line.gray ?? 0} g ${font} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${line.y} Tm (${escapeText(line.text)}) Tj ET`,
    );
  }

  return ops.join("\n");
}

export function buildPdf(page: PdfPage): Buffer {
  const stream = contentStream(page);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, "latin1");
}

const LONG_DATE: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
};

/** Landscape A4 certificate of completion. */
export function certificatePdf(input: {
  learnerName: string;
  courseTitle: string;
  issuedAt: Date;
  serial: string;
  verifyUrl: string;
}): Buffer {
  const width = 842;
  const height = 595;
  const issuedDate = input.issuedAt.toLocaleDateString("en-US", LONG_DATE);
  const texture: PdfCircle[] = [];
  for (let x = 62; x <= width - 62; x += 28) {
    for (let y = 62; y <= height - 62; y += 28) {
      texture.push({ x, y, r: 0.65, fillGray: 0.88, gray: 0.88, lineWidth: 0.1 });
    }
  }
  return buildPdf({
    width,
    height,
    rects: [
      { x: 0, y: 0, w: width, h: height, fillGray: 0.985, gray: 0.985, lineWidth: 0.1 },
      { x: 24, y: 24, w: width - 48, h: height - 48, gray: 0.55, lineWidth: 1.4 },
      { x: 38, y: 38, w: width - 76, h: height - 76, gray: 0.78, lineWidth: 0.6 },
      { x: 58, y: 58, w: width - 116, h: height - 116, gray: 0.9, lineWidth: 0.45 },
      { x: 196, y: 170, w: 450, h: 0.1, gray: 0.64, lineWidth: 0.8 },
      { x: 331, y: 96, w: 180, h: 0.1, gray: 0.64, lineWidth: 0.8 },
      { x: 130, y: 96, w: 175, h: 0.1, gray: 0.72, lineWidth: 0.7 },
      { x: 537, y: 96, w: 175, h: 0.1, gray: 0.72, lineWidth: 0.7 },
    ],
    circles: [
      ...texture,
      { x: width / 2, y: 190, r: 37, fillGray: 0.94, gray: 0.62, lineWidth: 1.6 },
      { x: width / 2, y: 190, r: 43, gray: 0.75, lineWidth: 0.8 },
      { x: width / 2, y: 190, r: 28, gray: 0.78, lineWidth: 0.6 },
    ],
    lines: [
      { text: "GRS LEARNING ACADEMY", y: 505, size: 14, bold: true, gray: 0.28 },
      { text: "Certificate of Completion", y: 455, size: 34, bold: true },
      { text: "This certifies that", y: 400, size: 13, gray: 0.42 },
      { text: input.learnerName, y: 350, size: 30, bold: true },
      { text: "has successfully completed the course", y: 302, size: 13, gray: 0.42 },
      { text: input.courseTitle, y: 262, size: 20, bold: true, gray: 0.18 },
      { text: "VERIFIED", y: 184, size: 10, bold: true, gray: 0.35 },
      { text: "GRS Learning", x: 217, y: 112, size: 13, bold: true, align: "center" },
      { text: "Issuing Platform", x: 217, y: 76, size: 9, gray: 0.45, align: "center" },
      { text: `Issued ${issuedDate}`, x: 624, y: 112, size: 12, bold: true, align: "center" },
      { text: "Date Issued", x: 624, y: 76, size: 9, gray: 0.45, align: "center" },
      { text: `Serial ${input.serial}`, y: 130, size: 10, gray: 0.45 },
      { text: `Verify at ${input.verifyUrl}`, y: 52, size: 8, gray: 0.45 },
    ],
  });
}

const money = (cents: number, currency: string) =>
  `${currency} ${(cents / 100).toFixed(2)}`;

/** Receipt input: exactly what OrdersService already passes (no payment logic here). */
export interface ReceiptInput {
  orderId: string;
  buyerName: string;
  buyerEmail: string;
  createdAt: Date;
  paidAt: Date | null;
  status: string;
  gateway: string;
  currency: string;
  couponCode: string | null;
  subtotalCents: number;
  discountCents: number;
  creditAppliedCents?: number;
  totalCents: number;
  refundedCents?: number;
  items: { title: string; priceCents: number; refundedCents?: number }[];
}

const RECEIPT = {
  ink: "#100f17",
  body: "#3d3b4a",
  muted: "#6b6878",
  rule: "#ecebf1",
  indigo: "#4f46e5",
  aurora: ["#38bdf8", "#6d6bff", "#c026d3"],
  green: "#16a34a",
  red: "#dc2626",
} as const;

/** Status badge colours: text, fill, border. */
const STATUS_BADGE: Record<string, { label: string; text: string; fill: string; border: string }> = {
  PAID: { label: "PAID", text: "#15803d", fill: "#e8f6ee", border: "#bfe5cc" },
  PARTIALLY_REFUNDED: { label: "PARTIALLY REFUNDED", text: "#b45309", fill: "#fdf3e2", border: "#f3d8a8" },
  REFUNDED: { label: "REFUNDED", text: "#b91c1c", fill: "#fdecec", border: "#f5c2c2" },
};

/** How the order was paid, in plain words. Never any card or account detail. */
function paymentMethodLabel(input: ReceiptInput): string {
  if (input.totalCents === 0) {
    return (input.creditAppliedCents ?? 0) > 0 ? "Paid with store credit" : "No payment required";
  }
  switch (input.gateway) {
    case "STRIPE": return "Card payment via Stripe";
    case "PAYPAL": return "Paid with PayPal";
    case "SSLCOMMERZ": return "Paid via SSLCommerz";
    default: return input.gateway.replace(/_/g, " ");
  }
}

/** The GRS Learning logo PNG embedded in the web app's SVG, if the asset is deployed. */
function receiptLogo(): Buffer | null {
  const logoPaths = [
    join(process.cwd(), "../web/public/GRS-Learning.svg"),
    join(process.cwd(), "apps/web/public/GRS-Learning.svg"),
  ];
  for (const logoPath of logoPaths) {
    try {
      const svg = readFileSync(logoPath, "utf8");
      const encoded = /data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(svg);
      if (encoded) return Buffer.from(encoded[1], "base64");
    } catch {
      // Deployments may not include the web public asset.
    }
  }
  return null;
}

/** Portrait A4 payment receipt for a paid (or refunded) order, in the platform's colours. */
export async function receiptPdf(input: ReceiptInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 0, compress: false, bufferPages: true });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const C = RECEIPT;
  const W = doc.page.width;
  const H = doc.page.height;
  const left = 40;
  const right = W - 40;
  const footerTop = H - 92;
  const money = (cents: number) => `${input.currency} ${(cents / 100).toFixed(2)}`;
  const longDate = (date: Date) => date.toLocaleDateString("en-US", LONG_DATE);
  const refunded = input.refundedCents ?? 0;
  const credit = input.creditAppliedCents ?? 0;

  const auroraBand = (y: number, height: number) => {
    const gradient = doc.linearGradient(0, 0, W, 0);
    gradient.stop(0, C.aurora[0]).stop(0.46, C.aurora[1]).stop(1, C.aurora[2]);
    doc.rect(0, y, W, height).fill(gradient);
  };
  const label = (text: string, x: number, y: number, options: PDFKit.Mixins.TextOptions = {}) =>
    doc.fillColor(C.muted).font("Helvetica-Bold").fontSize(7.2).text(text.toUpperCase(), x, y, { characterSpacing: 0.8, lineBreak: false, ...options });
  const hRule = (y: number, color: string = C.rule, width = 0.7) =>
    doc.strokeColor(color).lineWidth(width).moveTo(left, y).lineTo(right, y).stroke();
  const badge = (text: string, x: number, y: number, colours: { text: string; fill: string; border: string }, alignRight = false) => {
    doc.font("Helvetica-Bold").fontSize(7);
    const width = doc.widthOfString(text, { characterSpacing: 0.6 }) + 14;
    const bx = alignRight ? x - width : x;
    doc.roundedRect(bx, y, width, 14, 7).fillAndStroke(colours.fill, colours.border);
    doc.fillColor(colours.text).text(text, bx + 7, y + 4, { characterSpacing: 0.6, lineBreak: false });
    return width;
  };

  let y = 0;
  /** Start a new page when `space` more points would run into the footer. */
  const ensure = (space: number) => {
    if (y + space <= footerTop - 12) return;
    doc.addPage({ size: "A4", margin: 0 });
    auroraBand(0, 4.5);
    y = 40;
  };

  // ── Header ────────────────────────────────────────────────────────────
  auroraBand(0, 4.5);
  const logo = receiptLogo();
  if (logo) doc.image(logo, left, 30, { width: 88 });
  else {
    doc.fillColor(C.indigo).font("Helvetica-Bold").fontSize(26).text("GRS", left, 34, { lineBreak: false });
    doc.fillColor(C.ink).fontSize(11).text("LEARNING", left, 62, { lineBreak: false });
  }
  doc.fillColor(C.ink).font("Helvetica-Bold").fontSize(22).text("RECEIPT", right - 200, 34, { width: 200, align: "right", characterSpacing: 1.5 });
  doc.font("Courier").fontSize(8.2);
  const idWidth = doc.widthOfString(input.orderId);
  doc.fillColor(C.ink).text(input.orderId, right - idWidth, 66, { lineBreak: false });
  doc.fillColor(C.muted).font("Helvetica").fontSize(8.2).text("Order ID", right - idWidth - 46, 66, { width: 40, align: "right", lineBreak: false });
  const status = STATUS_BADGE[input.status] ?? { label: input.status.replace(/_/g, " "), text: C.body, fill: "#f4f3f7", border: C.rule };
  badge(status.label, right, 82, status, true);

  // ── Amount paid ───────────────────────────────────────────────────────
  y = 114;
  doc.roundedRect(left, y, right - left, 62, 9).fillAndStroke("#f4f3fb", "#e4e2f3");
  label("Amount paid", left + 17, y + 15);
  doc.fillColor(C.indigo).font("Helvetica-Bold").fontSize(21).text(money(input.totalCents), left + 17, y + 27, { lineBreak: false });
  const paidOn = longDate(input.paidAt ?? input.createdAt);
  doc.font("Helvetica-Bold").fontSize(9);
  const dateWidth = doc.widthOfString(paidOn);
  doc.fillColor(C.ink).text(paidOn, right - 17 - dateWidth, y + 20, { lineBreak: false });
  doc.font("Helvetica").fontSize(9);
  const paidOnWidth = doc.widthOfString("Paid on");
  doc.fillColor(C.body).text("Paid on", right - 17 - dateWidth - 4 - paidOnWidth, y + 20, { lineBreak: false });
  doc.text(paymentMethodLabel(input), right - 217, y + 35, { width: 200, align: "right", lineBreak: false });

  // ── Billed to · details · issued by ───────────────────────────────────
  y = 194;
  const columns = [left, left + 190, left + 352];
  const columnWidths = [178, 150, right - columns[2]];
  const gridHeight = 94;
  hRule(y);
  doc.strokeColor(C.rule).lineWidth(0.7)
    .moveTo(columns[1] - 12, y).lineTo(columns[1] - 12, y + gridHeight).stroke()
    .moveTo(columns[2] - 12, y).lineTo(columns[2] - 12, y + gridHeight).stroke();
  hRule(y + gridHeight);
  label("Billed to", columns[0], y + 12);
  label("Receipt details", columns[1], y + 12);
  label("Issued by", columns[2], y + 12);
  const line = (text: string, x: number, ly: number, width: number, bold = false, color: string = C.ink) =>
    doc.fillColor(color).font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8.6).text(text, x, ly, { width, lineBreak: false, ellipsis: true });
  line(input.buyerName, columns[0], y + 27, columnWidths[0], true);
  line(input.buyerEmail, columns[0], y + 40, columnWidths[0], false, C.muted);
  line(`Order date  ${longDate(input.createdAt)}`, columns[1], y + 27, columnWidths[1]);
  line(`Payment date  ${input.paidAt ? longDate(input.paidAt) : "-"}`, columns[1], y + 40, columnWidths[1]);
  line(`Currency  ${input.currency}`, columns[1], y + 53, columnWidths[1], false, C.muted);
  line(COMPANY.name, columns[2], y + 27, columnWidths[2], true);
  COMPANY.addressLines.forEach((address, i) => line(address, columns[2], y + 40 + i * 12, columnWidths[2], false, C.muted));
  [COMPANY.website, COMPANY.supportEmail].forEach((text, i) =>
    line(text, columns[2], y + 40 + (COMPANY.addressLines.length + i) * 12, columnWidths[2], false, C.muted));

  // ── Courses ───────────────────────────────────────────────────────────
  y = 194 + gridHeight + 18;
  const tableHeader = () => {
    doc.rect(left, y, right - left, 22).fill("#f7f6fa");
    hRule(y);
    hRule(y + 22);
    label("#", left + 9, y + 8);
    label("Course", left + 32, y + 8);
    label("Amount", right - 109, y + 8, { width: 100, align: "right" });
    y += 22;
  };
  tableHeader();
  const titleWidth = right - left - 32 - 115;
  input.items.forEach((item, index) => {
    doc.font("Helvetica-Bold").fontSize(8.8);
    const titleHeight = doc.heightOfString(item.title, { width: titleWidth });
    const itemRefund = item.refundedCents ?? 0;
    ensure(titleHeight + 34 + (itemRefund > 0 ? 20 : 0));
    if (y === 40) tableHeader();
    const rowTop = y + 10;
    doc.fillColor(C.muted).font("Helvetica").fontSize(8.8).text(String(index + 1), left + 9, rowTop, { lineBreak: false });
    doc.fillColor(C.ink).font("Helvetica-Bold").fontSize(8.8).text(item.title, left + 32, rowTop, { width: titleWidth });
    doc.fillColor(C.muted).font("Helvetica").fontSize(7.6).text("Online course", left + 32, rowTop + titleHeight + 2, { lineBreak: false });
    doc.fillColor(C.ink).font("Helvetica").fontSize(8.8).text(money(item.priceCents), right - 109, rowTop, { width: 100, align: "right", lineBreak: false });
    y = rowTop + titleHeight + 16;
    if (itemRefund > 0) {
      const fully = itemRefund >= item.priceCents;
      const badgeWidth = badge(fully ? "REFUNDED" : "PARTIALLY REFUNDED", left + 32, y, { text: "#b91c1c", fill: "#fdecec", border: "#f5c2c2" });
      doc.fillColor(C.red).font("Helvetica").fontSize(8)
        .text(fully ? "Refunded to store credit · course access removed" : "Partially refunded to store credit", left + 32 + badgeWidth + 6, y + 3.5, { lineBreak: false })
        .text("-" + money(itemRefund), right - 109, y + 3.5, { width: 100, align: "right", lineBreak: false });
      y += 20;
    }
    hRule(y + 2, "#f0eff4", 0.6);
    y += 4;
  });

  // ── Totals ────────────────────────────────────────────────────────────
  const rows = 3 + (input.discountCents > 0 ? 1 : 0) + (credit > 0 ? 1 : 0) + (refunded > 0 ? 2 : 0);
  ensure(rows * 19 + 30);
  y += 12;
  const sumLeft = right - 226;
  const sumRow = (text: string, value: string, valueColor: string = C.body) => {
    doc.fillColor(C.body).font("Helvetica").fontSize(8.8).text(text, sumLeft + 9, y, { lineBreak: false });
    doc.fillColor(valueColor).text(value, right - 139, y, { width: 130, align: "right", lineBreak: false });
    y += 18;
  };
  sumRow("Subtotal", money(input.subtotalCents));
  if (input.discountCents > 0) {
    sumRow(input.couponCode ? `Discount (${input.couponCode})` : "Discount", "-" + money(input.discountCents), C.green);
  }
  if (credit > 0) sumRow("Store credit applied", "-" + money(credit), C.green);
  y += 2;
  doc.roundedRect(sumLeft, y, right - sumLeft, 25, 6).fill(C.indigo);
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(10)
    .text("Total paid", sumLeft + 9, y + 8, { lineBreak: false })
    .text(money(input.totalCents), right - 139, y + 8, { width: 130, align: "right", lineBreak: false });
  y += 33;
  if (refunded > 0) {
    sumRow("Refunded to store credit", "-" + money(refunded), C.red);
    doc.strokeColor("#d9d7e3").lineWidth(0.7).moveTo(sumLeft, y - 4).lineTo(right, y - 4).stroke();
    y += 3;
    doc.fillColor(C.ink).font("Helvetica-Bold").fontSize(9.6)
      .text("Net paid", sumLeft + 9, y, { lineBreak: false })
      .text(money(Math.max(0, input.totalCents - refunded)), right - 139, y, { width: 130, align: "right", lineBreak: false });
    y += 20;
  }

  // ── Refund policy (describes how refunds already work) ────────────────
  const policy = [
    "Refund requests are reviewed by our team. Contact support with your Order ID.",
    "Approved refunds are returned as GRS Learning store credit, usable on any course.",
    "When a course is fully refunded, access to it is removed from your account.",
  ];
  ensure(80);
  y += 14;
  const boxTop = y;
  const boxHeight = 22 + policy.length * 13 + 8;
  doc.roundedRect(left, boxTop, right - left, boxHeight, 7).fillAndStroke("#fbfbfe", "#e4e2f3");
  doc.rect(left, boxTop + 4, 3, boxHeight - 8).fill(C.aurora[1]);
  doc.fillColor(C.indigo).font("Helvetica-Bold").fontSize(7.8).text("REFUND POLICY", left + 16, boxTop + 11, { characterSpacing: 0.8, lineBreak: false });
  policy.forEach((text, i) => {
    const ly = boxTop + 27 + i * 13;
    doc.circle(left + 19, ly + 3, 1.2).fill(C.body);
    doc.fillColor(C.body).font("Helvetica").fontSize(7.9).text(text, left + 27, ly, { lineBreak: false });
  });

  // ── Footer on every page ──────────────────────────────────────────────
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const fy = footerTop + 18;
    hRule(footerTop);
    doc.fillColor(C.ink).font("Helvetica-Bold").fontSize(8.4).text(`Thank you for learning with ${COMPANY.name}.`, left, fy + 8, { lineBreak: false });
    doc.fillColor(C.muted).font("Helvetica").fontSize(7.6)
      .text(`Questions about this receipt? Email ${COMPANY.supportEmail} and quote your Order ID.`, left, fy + 21, { lineBreak: false });
    doc.text("This receipt was issued electronically", right - 200, fy, { width: 200, align: "right", lineBreak: false })
      .text("and is valid without a signature.", right - 200, fy + 11, { width: 200, align: "right", lineBreak: false })
      .text(`Page ${i - range.start + 1} of ${range.count}`, right - 200, fy + 22, { width: 200, align: "right", lineBreak: false });
    auroraBand(H - 3.5, 3.5);
  }
  doc.end();
  return result;
}
