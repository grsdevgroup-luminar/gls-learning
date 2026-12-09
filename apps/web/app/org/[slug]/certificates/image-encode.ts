import { CERTIFICATE_IMAGE_MAX_CHARS } from "@grslearning/shared";

/**
 * Reads a logo/signature upload and re-encodes it as a transparent-friendly
 * WebP (PNG where WebP encoding isn't supported) data URL, shrinking it until
 * it fits the API's per-image limit. Certificates print at ~300dpi, so a
 * ~900px-wide logo is already sharp at its 80mm print width.
 */
export async function encodeCertificateImage(file: File, maxDim = 900): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(file.type)) {
    throw new Error("Upload a PNG, JPG, WebP or SVG image.");
  }
  const img = await loadImage(file);
  let dim = maxDim;
  for (let attempt = 0; attempt < 8; attempt++) {
    for (const quality of [0.92, 0.8, 0.65]) {
      const url = draw(img, dim, quality);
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

function draw(img: HTMLImageElement, maxDim: number, quality: number): string {
  const w = img.naturalWidth || img.width || maxDim;
  const h = img.naturalHeight || img.height || maxDim;
  const scale = Math.min(1, maxDim / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image processing isn't supported in this browser.");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  // Browsers without WebP encoding silently return PNG, which the API also accepts.
  return canvas.toDataURL("image/webp", quality);
}
