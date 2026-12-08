/** Lazy-loaded on-device OCR via Tesseract.js (CDN, English only). */

const TESSERACT_VERSION = "5.1.1";
const SCRIPT_URL = `https://cdn.jsdelivr.net/npm/tesseract.js@${TESSERACT_VERSION}/dist/tesseract.min.js`;
const WORKER_PATH = `https://cdn.jsdelivr.net/npm/tesseract.js@${TESSERACT_VERSION}/dist/worker.min.js`;
const CORE_PATH = `https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/tesseract-core-simd.wasm.js`;
const LANG_PATH = "https://tessdata.projectnaptha.com/4.0.0";

let tesseractPromise = null;
let workerPromise = null;
let progressHandler = null;

export function tesseractCdnHosts() {
  return ["cdn.jsdelivr.net", "tessdata.projectnaptha.com"];
}

export const SCANNER_SCRIPT_URL = SCRIPT_URL;
export const SCANNER_OFFLINE_MESSAGE =
  "Scanning needs an internet connection the first time, to download the scanner (about 15 MB). After that it works offline.";

/**
 * Is the scanner already on this phone? True once Tesseract has loaded in this session,
 * or when the service worker has kept its script from an earlier scan.
 */
export async function scannerIsCached() {
  if (globalThis.Tesseract) return true;
  try {
    if (typeof caches === "undefined") return false;
    const hit = await caches.match(SCRIPT_URL);
    return Boolean(hit);
  } catch {
    return false;
  }
}

/** Short, honest status for the scan screen. */
export async function scannerStatus(online = (typeof navigator === "undefined" ? true : navigator.onLine)) {
  const cached = await scannerIsCached();
  if (cached) return { ready: true, message: online ? "Scanner ready." : "You are offline, but the scanner is already saved on this phone." };
  if (online) return { ready: true, message: "The first scan downloads the scanner (about 15 MB). After that it works offline." };
  return { ready: false, message: SCANNER_OFFLINE_MESSAGE };
}

async function loadTesseract() {
  if (globalThis.Tesseract) return globalThis.Tesseract;
  if (!tesseractPromise) {
    tesseractPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SCRIPT_URL;
      s.async = true;
      s.crossOrigin = "anonymous";
      s.onload = () => {
        if (globalThis.Tesseract) resolve(globalThis.Tesseract);
        else reject(new Error("The scanner loaded, but was not available."));
      };
      s.onerror = () => {
        tesseractPromise = null;
        reject(new Error("Could not load the scanner. " + SCANNER_OFFLINE_MESSAGE));
      };
      document.head.appendChild(s);
    });
  }
  return tesseractPromise;
}

function describeProgress(m) {
  const status = (m && m.status) || "";
  const pct = m && typeof m.progress === "number" ? Math.round(m.progress * 100) : null;
  if (status === "loading tesseract core" || status === "initializing tesseract") return "Loading the scanner…";
  if (status === "loading language traineddata") return "Loading English text data…";
  if (status === "initializing api") return "Preparing to read the photo…";
  if (status === "recognizing text") return "Reading the photo…" + (pct != null ? " " + pct + "%" : "");
  if (status) return "Scanning…";
  return "Scanning…";
}

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const Tesseract = await loadTesseract();
      return Tesseract.createWorker("eng", 1, {
        workerPath: WORKER_PATH,
        corePath: CORE_PATH,
        langPath: LANG_PATH,
        logger: (m) => { if (progressHandler) progressHandler(describeProgress(m), m && typeof m.progress === "number" && m.status === "recognizing text" ? m.progress : undefined); },
      });
    })();
  }
  try {
    return await workerPromise;
  } catch (err) {
    workerPromise = null;
    throw err;
  }
}

/**
 * OCR an image and keep the word boxes (for layout analysis).
 * Returns { text, words:[{text, conf, x0, y0, x1, y1}], width, height } where
 * width/height are the pixel size of the image that was read.
 */
export async function ocrImageWords(image, onProgress) {
  progressHandler = (msg, fraction) => { if (onProgress) onProgress(msg, fraction); };
  try {
    if (onProgress) onProgress("Loading the scanner…");
    const worker = await getWorker();
    const result = await worker.recognize(image);
    const data = (result && result.data) || {};
    const words = [];
    const push = (w) => {
      const b = w && (w.bbox || w);
      if (!b || typeof b.x0 !== "number") return;
      words.push({ text: String(w.text || ""), conf: typeof w.confidence === "number" ? w.confidence : 0, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 });
    };
    if (Array.isArray(data.words) && data.words.length) data.words.forEach(push);
    else if (Array.isArray(data.lines)) data.lines.forEach((l) => (l.words || []).forEach(push));
    return {
      text: data.text || "",
      words,
      width: (image && (image.width || image.naturalWidth)) || 0,
      height: (image && (image.height || image.naturalHeight)) || 0,
    };
  } finally {
    progressHandler = null;
  }
}

/** OCR an image Blob/File/URL, text only. onProgress receives short status strings. */
export async function ocrImage(image, onProgress) {
  const r = await ocrImageWords(image, onProgress);
  return r.text;
}
