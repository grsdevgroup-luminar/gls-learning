import { CERTIFICATE_IMAGE_MAX_CHARS } from "@grslearning/shared";

export type EncodeOptions = {
  /** Longest side of the stored image, in pixels. */
  maxDim?: number;
  /** Turn a white paper background transparent (signatures scanned or
   *  photographed on white), so it sits cleanly on any page colour. */
  removeWhite?: boolean;
};

/**
 * Reads a logo/signature/watermark upload, trims empty margins (so the mark
 * fills its space on the certificate), and re-encodes it as a
 * transparent-friendly WebP (PNG where WebP encoding isn't supported) data
 * URL, shrinking it until it fits the API's per-image limit. Certificates
 * print at ~300dpi, so a ~900px-wide image is already sharp at print size.
 */
export async function encodeCertificateImage(
  file: File,
  { maxDim = 900, removeWhite = false }: EncodeOptions = {},
): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(file.type)) {
    throw new Error("Upload a PNG, JPG, WebP or SVG image.");
  }
  const source = prepare(await loadImage(file), removeWhite);
  let dim = maxDim;
  for (let attempt = 0; attempt < 8; attempt++) {
    for (const quality of [0.92, 0.8, 0.65]) {
      const url = draw(source, dim, quality);
      if (url.length <= CERTIFICATE_IMAGE_MAX_CHARS) return url;
      // PNG ignores quality, so don't retry it at the same size.
      if (url.startsWith("data:image/png")) break;
    }
    dim = Math.round(dim * 0.75);
  }
  throw new Error("That image is too detailed to fit. Try a simpler or smaller image.");
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const src = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      URL.revokeObjectURL(src);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(src);
      reject(new Error("That file isn't a valid image."));
    };
    img.src = src;
  });
}

/** Working copy is capped so very large photos stay fast to scan. */
const WORK_MAX_DIM = 2000;
/** Pixels at least this light count as white paper. */
const PAPER_LIGHTNESS = 235;
/** Pixels fainter than this (alpha) count as empty. */
const EMPTY_ALPHA = 16;

function canvas2d(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Image processing isn't supported in this browser.");
  return { canvas, ctx };
}

/** Optional white removal, then a crop to the visible content plus a small
 *  margin. */
function prepare(img: HTMLImageElement, removeWhite: boolean): HTMLCanvasElement {
  const w0 = img.naturalWidth || img.width || WORK_MAX_DIM;
  const h0 = img.naturalHeight || img.height || WORK_MAX_DIM;
  const scale = Math.min(1, WORK_MAX_DIM / Math.max(w0, h0));
  const { canvas, ctx } = canvas2d(Math.round(w0 * scale), Math.round(h0 * scale));
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  if (removeWhite) {
    // Colour-to-alpha against white: ink keeps its colour, paper (and the
    // light fringe around strokes) becomes transparent in proportion.
    for (let i = 0; i < px.length; i += 4) {
      const darkest = Math.min(px[i], px[i + 1], px[i + 2]);
      const ink = darkest >= PAPER_LIGHTNESS ? 0 : (PAPER_LIGHTNESS - darkest) / PAPER_LIGHTNESS;
      if (ink <= 0) {
        px[i + 3] = 0;
        continue;
      }
      for (let c = 0; c < 3; c++) {
        px[i + c] = Math.max(0, Math.min(255, Math.round(255 - (255 - px[i + c]) / ink)));
      }
      px[i + 3] = Math.round(px[i + 3] * ink);
    }
    ctx.putImageData(data, 0, 0);
  }

  // Bounding box of visible content: not transparent and, for opaque
  // images, not plain white paper.
  let minX = canvas.width, minY = canvas.height, maxX = -1, maxY = -1;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const i = (y * canvas.width + x) * 4;
      const visible =
        px[i + 3] > EMPTY_ALPHA &&
        Math.min(px[i], px[i + 1], px[i + 2]) < PAPER_LIGHTNESS + (removeWhite ? 0 : 12);
      if (!visible) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return canvas; // nothing detected: keep the image as it is

  const pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.03);
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  const w = Math.min(canvas.width, maxX + pad + 1) - x;
  const h = Math.min(canvas.height, maxY + pad + 1) - y;
  if (w === canvas.width && h === canvas.height) return canvas;
  const cropped = canvas2d(w, h);
  cropped.ctx.drawImage(canvas, x, y, w, h, 0, 0, w, h);
  return cropped.canvas;
}

function draw(source: HTMLCanvasElement, maxDim: number, quality: number): string {
  const scale = Math.min(1, maxDim / Math.max(source.width, source.height));
  const { canvas, ctx } = canvas2d(Math.round(source.width * scale), Math.round(source.height * scale));
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  // Browsers without WebP encoding silently return PNG, which the API also accepts.
  return canvas.toDataURL("image/webp", quality);
}
