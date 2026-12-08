/**
 * Photo preparation for on-device OCR, and the small thumbnail kept with the recipe.
 * The pixel maths is pure so it can be tested in Node; the canvas parts need a browser.
 */

export const OCR_MAX_EDGE = 3000;
export const THUMB_WIDTH = 600;
export const THUMB_MAX_BYTES = 80 * 1024;

/**
 * Greyscale from RGBA pixels. "luma" is Rec. 601. "ink" blends in the darkest colour channel,
 * so pale green or orange headings on white come out dark instead of washing out to light grey.
 */
export function toGreyscale(rgba, mode = "luma") {
  const n = rgba.length / 4;
  const grey = new Uint8ClampedArray(n);
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    const luma = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000;
    if (mode === "ink") {
      const dark = Math.min(rgba[p], rgba[p + 1], rgba[p + 2]);
      grey[i] = 0.4 * luma + 0.6 * dark;
    } else {
      grey[i] = luma;
    }
  }
  return grey;
}

/** Percentile range of a greyscale image, ignoring the extreme tails. */
export function percentileRange(grey, lowPct = 0.01, highPct = 0.99) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < grey.length; i += 1) hist[grey[i]] += 1;
  const total = grey.length;
  let acc = 0;
  let low = 0;
  let high = 255;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= total * lowPct) { low = v; break; }
  }
  acc = 0;
  for (let v = 255; v >= 0; v -= 1) {
    acc += hist[v];
    if (acc >= total * (1 - highPct)) { high = v; break; }
  }
  if (high - low < 24) { low = Math.max(0, low - 12); high = Math.min(255, high + 12); }
  return { low, high };
}

/**
 * Even out shadows and uneven light (divide by a blurred copy of the page),
 * then stretch the contrast so text is dark and the page is white.
 * `background` is a blurred greyscale copy of the same size, or null to skip flattening.
 */
export function flattenAndStretch(grey, background, gamma = 1) {
  const out = new Uint8ClampedArray(grey.length);
  if (background && background.length === grey.length) {
    for (let i = 0; i < grey.length; i += 1) {
      const bg = Math.max(background[i], 40);
      out[i] = Math.min(255, (grey[i] / bg) * 235);
    }
  } else {
    out.set(grey);
  }
  const { low, high } = percentileRange(out);
  const span = Math.max(1, high - low);
  for (let i = 0; i < out.length; i += 1) {
    let v = (out[i] - low) * 255 / span;
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    // A gamma above 1 pulls mid-greys (coloured print) towards black; white stays white.
    out[i] = gamma === 1 ? v : 255 * Math.pow(v / 255, gamma);
  }
  return out;
}

export function scaledSize(width, height, maxEdge = OCR_MAX_EDGE) {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height, scale: 1 };
  const scale = maxEdge / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale), scale };
}

export function thumbSize(width, height, targetWidth = THUMB_WIDTH) {
  if (width <= targetWidth) return { width, height };
  return { width: targetWidth, height: Math.round(height * targetWidth / width) };
}

async function loadBitmap(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch { /* fall back below */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/** Downscale, greyscale and contrast-stretch a photo. Returns a canvas ready for OCR. */
export async function preprocessForOcr(file, { maxEdge = OCR_MAX_EDGE, grey: greyMode = "luma", gamma = 1 } = {}) {
  const bmp = await loadBitmap(file);
  const srcW = bmp.width || bmp.naturalWidth;
  const srcH = bmp.height || bmp.naturalHeight;
  const { width, height } = scaledSize(srcW, srcH, maxEdge);
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, width, height);
  if (bmp.close) bmp.close();

  const img = ctx.getImageData(0, 0, width, height);
  const grey = toGreyscale(img.data, greyMode);

  // Cheap blur for the background estimate: shrink a lot, then stretch back up.
  const small = makeCanvas(Math.max(8, Math.round(width / 24)), Math.max(8, Math.round(height / 24)));
  const sctx = small.getContext("2d", { willReadFrequently: true });
  sctx.imageSmoothingQuality = "high";
  sctx.drawImage(canvas, 0, 0, small.width, small.height);
  const back = makeCanvas(width, height);
  const bctx = back.getContext("2d", { willReadFrequently: true });
  bctx.imageSmoothingEnabled = true;
  bctx.imageSmoothingQuality = "high";
  bctx.drawImage(small, 0, 0, width, height);
  const bg = toGreyscale(bctx.getImageData(0, 0, width, height).data);

  const out = flattenAndStretch(grey, bg, gamma);
  for (let i = 0, p = 0; i < out.length; i += 1, p += 4) {
    img.data[p] = out[i];
    img.data[p + 1] = out[i];
    img.data[p + 2] = out[i];
    img.data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/**
 * About 600px wide JPEG, squeezed to roughly 80 KB. Returns a data URL.
 * The full-size photo is never kept.
 */
export async function makeThumbnail(file, { width = THUMB_WIDTH, maxBytes = THUMB_MAX_BYTES } = {}) {
  const bmp = await loadBitmap(file);
  const srcW = bmp.width || bmp.naturalWidth;
  const srcH = bmp.height || bmp.naturalHeight;
  let size = thumbSize(srcW, srcH, width);
  let blob = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const canvas = makeCanvas(size.width, size.height);
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(bmp, 0, 0, size.width, size.height);
    for (const q of [0.72, 0.6, 0.5, 0.4, 0.32]) {
      blob = await canvasToBlob(canvas, "image/jpeg", q);
      if (blob && blob.size <= maxBytes) break;
    }
    if (blob && blob.size <= maxBytes) break;
    size = { width: Math.round(size.width * 0.82), height: Math.round(size.height * 0.82) };
  }
  if (bmp.close) bmp.close();
  return blob ? blobToDataUrl(blob) : "";
}

export function dataUrlBytes(dataUrl) {
  const m = String(dataUrl || "").match(/^data:image\/(jpeg|jpg|png);base64,(.+)$/);
  if (!m) return null;
  const bin = typeof atob === "function" ? atob(m[2]) : Buffer.from(m[2], "base64").toString("binary");
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return { type: m[1] === "png" ? "png" : "jpeg", bytes: out };
}

/** Width and height from a JPEG or PNG byte array, for sizing the Word image. */
export function imageDimensions(bytes) {
  if (!bytes || bytes.length < 24) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i += 1; continue; }
      const marker = bytes[i + 1];
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] };
      }
      i += 2 + len;
    }
  }
  return null;
}
