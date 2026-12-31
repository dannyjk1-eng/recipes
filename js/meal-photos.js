// v42: meal photos on recipes. Compression helpers and storage-free logic.
// Photos are stored as Blobs in their own IndexedDB store (see storage.js).

export const MAX_SIDE = 1280;
export const THUMB_SIDE = 240;
export const MAX_BYTES = 300 * 1024;
export const QUALITY_STEPS = [0.82, 0.74, 0.66, 0.58, 0.5];
export const THUMB_QUALITY = 0.72;

/** Size that fits inside maxSide on the longest side, never upscaled. */
export function fitWithin(width, height, maxSide = MAX_SIDE) {
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const longest = Math.max(w, h);
  if (longest <= maxSide) return { width: w, height: h, scale: 1 };
  const scale = maxSide / longest;
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale };
}

/** Next lower JPEG quality to try, or null when the lowest step has been tried. */
export function nextQuality(current) {
  const i = QUALITY_STEPS.findIndex((q) => Math.abs(q - current) < 1e-6);
  if (i === -1) {
    const lower = QUALITY_STEPS.find((q) => q < current);
    return lower ?? null;
  }
  return i + 1 < QUALITY_STEPS.length ? QUALITY_STEPS[i + 1] : null;
}

/** Whether another compression pass is needed. */
export function shouldRetry(bytes, quality, maxBytes = MAX_BYTES) {
  return bytes > maxBytes && nextQuality(quality) != null;
}

/** UK date like "31 Dec 2026". */
export function ukPhotoDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

/** Newest first. */
export function sortPhotosNewestFirst(list) {
  return [...(list || [])].sort((a, b) => String(b.taken_at || "").localeCompare(String(a.taken_at || "")));
}

export function isQuotaError(err) {
  if (!err) return false;
  const name = err.name || "";
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" || /quota/i.test(String(err.message || ""));
}

export const QUOTA_MESSAGE = "There isn't enough storage space on this phone to save the photo. Delete some older meal photos or free up space, then try again.";

async function decodeImage(file) {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close && bmp.close() };
    } catch {
      try {
        const bmp = await createImageBitmap(file);
        return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close && bmp.close() };
      } catch { /* fall through to <img> */ }
    }
  }
  // Fallback: browsers apply EXIF orientation to <img> by default (image-orientation: from-image).
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error("This file could not be read as a photo."));
      img.src = url;
    });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function drawTo(source, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

function canvasBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The photo could not be compressed."))), "image/jpeg", quality);
  });
}

/**
 * Compress a photo file on the phone.
 * Returns { blob, thumb, width, height, thumbWidth, thumbHeight, quality }.
 */
export async function compressMealPhoto(file) {
  const img = await decodeImage(file);
  try {
    const size = fitWithin(img.width, img.height, MAX_SIDE);
    const canvas = drawTo(img.source, size.width, size.height);
    let quality = QUALITY_STEPS[0];
    let blob = await canvasBlob(canvas, quality);
    while (shouldRetry(blob.size, quality)) {
      quality = nextQuality(quality);
      blob = await canvasBlob(canvas, quality);
    }
    const t = fitWithin(img.width, img.height, THUMB_SIDE);
    const thumbCanvas = drawTo(img.source, t.width, t.height);
    const thumb = await canvasBlob(thumbCanvas, THUMB_QUALITY);
    return { blob, thumb, width: size.width, height: size.height, thumbWidth: t.width, thumbHeight: t.height, quality };
  } finally {
    img.close();
  }
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(dataUrl || ""));
  if (!m) return null;
  const type = m[1] || "image/jpeg";
  try {
    if (m[2]) {
      const bin = atob(m[3]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type });
    }
    return new Blob([decodeURIComponent(m[3])], { type });
  } catch {
    return null;
  }
}
