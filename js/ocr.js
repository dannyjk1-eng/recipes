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

async function loadTesseract() {
  if (globalThis.Tesseract) return globalThis.Tesseract;
  if (!tesseractPromise) {
    tesseractPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SCRIPT_URL;
      s.async = true;
      s.onload = () => {
        if (globalThis.Tesseract) resolve(globalThis.Tesseract);
        else reject(new Error("The scanner loaded, but was not available."));
      };
      s.onerror = () => reject(new Error("Could not load the scanner. Check your connection and try again."));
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
        logger: (m) => { if (progressHandler) progressHandler(describeProgress(m)); },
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
 * OCR an image Blob/File/URL. onProgress receives short status strings.
 */
export async function ocrImage(image, onProgress) {
  progressHandler = (msg) => { if (onProgress) onProgress(msg); };
  try {
    if (onProgress) onProgress("Loading the scanner…");
    const worker = await getWorker();
    const result = await worker.recognize(image);
    return (result && result.data && result.data.text) || "";
  } finally {
    progressHandler = null;
  }
}
