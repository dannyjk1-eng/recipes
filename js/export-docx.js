import { dataUrlBytes, imageDimensions } from "./image-prep.js";
/**
 * Client-side recipe export: a print-ready HTML sheet and a minimal .docx (ZIP).
 * The docx is built with stored (uncompressed) ZIP entries so it works offline.
 */

import { convertQuantity, convertMethodText, formatQuantity, METRIC } from "./units.js";
import { scaleIngredients } from "./list-logic.js";
import { washingLabel, washingYield, washingQuantity } from "./washing-up.js";
import { normaliseComments, formatCommentDate } from "./storage.js";

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function recipeFilename(title, ext = "docx") {
  const slug = String(title || "recipe")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "recipe";
  return slug + "." + ext;
}

/**
 * Display model for print and Word: current unit mode, temperatures always in °C.
 */
export function recipeExportModel(recipe, { system = METRIC, includeNotes = true, servings } = {}) {
  if (recipe.kind === "washing") {
    system = METRIC;
    servings = recipe.servings || 1;
  }
  const serve = servings || recipe.servings || 4;
  const scaled = scaleIngredients(recipe.ingredients || [], recipe.servings || serve, serve);
  const ingredients = scaled.map((ing) => {
    const conv = convertQuantity(ing.quantity, ing.unit, system, ing.name);
    return {
      display: recipe.kind === "washing" ? washingQuantity(ing.quantity, ing.unit, formatQuantity(ing.quantity, ing.unit)) : formatQuantity(conv.quantity, conv.unit, { approx: conv.approx }),
      name: ing.name || "",
      note: ing.note || "",
    };
  });
  const comments = includeNotes
    ? normaliseComments(recipe.comments != null ? recipe.comments : recipe.notes, recipe.created_at)
    : [];
  const uses = recipe.uses || [];
  return {
    title: recipe.title || "Untitled recipe",
    servings: serve,
    tags: recipe.tags || [],
    ingredients,
    method: convertMethodText(recipe.method || "", system),
    sourceUrl: recipe.sourceUrl || recipe.source_url || "",
    comments,
    kindLabel: recipe.kindLabel || "",
    kind: recipe.kind || "meal",
    subtype: recipe.subtype || "",
    ...(recipe.kind === "washing" ? { description: recipe.description || "" } : {}),
    yieldText: recipe.yieldText || "",
    storageNote: recipe.storageNote || "",
    uses,
    ageLabel: recipe.ageLabel || recipe.age_label || "",
    checkedDate: recipe.checkedDate || recipe.checked_date || "",
    image: typeof recipe.image === "string" && recipe.image.startsWith("data:image/") ? recipe.image : "",
    cookTime: recipe.cookTime || recipe.cook_time || "",
    potSize: recipe.potSize || recipe.pot_size || "",
    pressureRelease: recipe.pressureRelease || recipe.pressure_release || "",
    kitNeeded: recipe.kitNeeded || recipe.kit_needed || "",
  };
}

function onTheGoExportBits(m) {
  if (m.kind === "washing") return [m.kitNeeded ? "Kit: " + m.kitNeeded : ""].filter(Boolean);
  if (m.kind === "hellofresh") {
    return [
      m.cookTime ? "Cooking time " + m.cookTime : "",
      m.kitNeeded ? "Bust out: " + m.kitNeeded : "",
    ].filter(Boolean);
  }
  if (m.kind !== "onthego") return [];
  return [
    m.potSize ? "Pot " + m.potSize : "",
    m.pressureRelease ? "Pressure: " + m.pressureRelease : "",
    m.kitNeeded ? "Kit: " + m.kitNeeded : "",
  ].filter(Boolean);
}

export function renderPrintHtml(recipes, options = {}) {
  const models = (Array.isArray(recipes) ? recipes : [recipes]).map((r) => recipeExportModel(r, options));
  return models.map((m, i) => {
    const washSummary = `Washing Up · ${washingLabel(m)}`;
    const kindLine = m.kind === "washing"
      ? `<p class="print-meta">${escapeHtml(washSummary + " · " + washingYield(m))}</p>` + (m.description ? `<p>${escapeHtml(m.description)}</p>` : "")
      : m.kind === "base"
      ? `<p class="print-meta">${escapeHtml([m.kindLabel, m.yieldText ? "Makes " + m.yieldText : ""].filter(Boolean).join(" · "))}</p>`
      : `<p class="print-meta">${escapeHtml([m.ageLabel, "Serves " + m.servings].filter(Boolean).join(" · "))}</p>`;
    const tags = m.tags.length ? `<p class="print-meta">${escapeHtml(m.tags.join(" · "))}</p>` : "";
    const storage = m.storageNote ? `<p class="print-meta">${escapeHtml(m.storageNote)}</p>` : "";
    const uses = m.uses && m.uses.length
      ? `<p class="print-meta">Uses: ${escapeHtml(m.uses.map((u) => u.title).join(", "))}</p>`
      : "";
    const otgBits = onTheGoExportBits(m);
    const otg = otgBits.length ? `<p class="print-meta">${escapeHtml(otgBits.join(" · "))}</p>` : "";
    const ings = m.ingredients.length
      ? `<ul class="print-ings">${m.ingredients.map((ing) =>
          `<li><strong>${escapeHtml(ing.display)}</strong> ${escapeHtml(ing.name)}${ing.note ? ` <span class="print-note">(${escapeHtml(ing.note)})</span>` : ""}</li>`
        ).join("")}</ul>`
      : "";
    const method = m.method
      ? `<h2>Method</h2><div class="print-method">${escapeHtml(m.method)}</div>`
      : "";
    const notes = m.comments.length
      ? `<h2>Notes</h2>${m.comments.map((c) => {
          const who = [formatCommentDate(c.createdAt), c.author].filter(Boolean).join(" · ");
          return `<div class="print-comment"><p class="print-meta">${escapeHtml(who)}</p><p>${escapeHtml(c.text)}</p></div>`;
        }).join("")}`
      : "";
    const source = m.sourceUrl
      ? `<p class="print-source">Source: ${escapeHtml(m.sourceUrl)}${m.checkedDate ? " · Checked " + escapeHtml(m.checkedDate) : ""}</p>`
      : "";
    return `<article class="print-recipe${i < models.length - 1 ? " print-break" : ""}">
      <h1>${escapeHtml(m.title)}</h1>
      ${m.image ? `<img class="print-photo" src="${escapeHtml(m.image)}" alt="">` : ""}
      ${kindLine}
      ${tags}
      ${storage}
      ${uses}
      ${otg}
      ${ings ? `<h2>Ingredients</h2>${ings}` : ""}
      ${method}
      ${notes}
      ${source}
      <p class="print-footer">Built by DJK</p>
    </article>`;
  }).join("");
}

export async function buildDocx(recipes, options = {}) {
  const list = Array.isArray(recipes) ? recipes : [recipes];
  const models = list.map((r) => recipeExportModel(r, options));
  const title = models.length === 1 ? models[0].title : "Recipes";
  const images = [];
  models.forEach((m, i) => {
    const img = dataUrlBytes(m.image);
    if (!img) return;
    const dim = imageDimensions(img.bytes) || { width: 600, height: 800 };
    images[i] = { name: `image${i + 1}.${img.type === "png" ? "png" : "jpeg"}`, rid: `rIdImg${i + 1}`, bytes: img.bytes, type: img.type, ...dim };
  });
  const files = {
    "[Content_Types].xml": contentTypesXml(images.some(Boolean)),
    "_rels/.rels": relsXml(),
    "word/_rels/document.xml.rels": documentRelsXml(images),
    "word/styles.xml": stylesXml(),
    "word/document.xml": documentXml(models, images),
    "docProps/core.xml": coreXml(title),
    "docProps/app.xml": appXml(),
  };
  images.forEach((img) => { if (img) files["word/media/" + img.name] = img.bytes; });
  return zipStore(files);
}

export async function offerDocxFile(bytes, filename, title) {
  const blob = new Blob([bytes], { type: DOCX_TYPE });
  const file = new File([blob], filename, { type: DOCX_TYPE });
  if (typeof navigator !== "undefined" && navigator.canShare) {
    try {
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: title || filename });
        return "shared";
      }
    } catch (err) {
      if (err && err.name === "AbortError") return "cancelled";
    }
  }
  downloadBlob(blob, filename);
  return "downloaded";
}

export function downloadBlob(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Read a stored (method 0) or deflated ZIP entry as a string. Used by tests. */
export function readZipEntry(bytes, name) {
  const entries = listZipEntries(bytes);
  const entry = entries.find((e) => e.name === name);
  if (!entry) return null;
  const data = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  if (entry.method === 0) return new TextDecoder("utf-8").decode(data);
  throw new Error("Unsupported ZIP method " + entry.method + " for " + name);
}

export function listZipEntries(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const entries = [];
  let i = 0;
  while (i + 30 <= u8.length) {
    const sig = view.getUint32(i, true);
    if (sig !== 0x04034b50) break;
    const method = view.getUint16(i + 8, true);
    const compressedSize = view.getUint32(i + 18, true);
    const nameLen = view.getUint16(i + 26, true);
    const extraLen = view.getUint16(i + 28, true);
    const name = new TextDecoder("utf-8").decode(u8.subarray(i + 30, i + 30 + nameLen));
    const dataOffset = i + 30 + nameLen + extraLen;
    entries.push({ name, method, compressedSize, dataOffset });
    i = dataOffset + compressedSize;
  }
  return entries;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function textRun(text, style) {
  const t = escapeXml(text);
  const space = /^\s|\s$/.test(String(text ?? "")) ? ' xml:space="preserve"' : "";
  const rPr = style ? `<w:rPr>${style}</w:rPr>` : "";
  return `<w:r>${rPr}<w:t${space}>${t}</w:t></w:r>`;
}

function para(style, runs) {
  const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : "";
  return `<w:p>${pPr}${runs}</w:p>`;
}

function imageParagraph(img, n) {
  const maxWidthEmu = 2880000; // 8 cm
  const ratio = img.height / img.width;
  const cx = maxWidthEmu;
  const cy = Math.round(maxWidthEmu * ratio);
  return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Card photo ${n}" descr="Photo of the recipe card"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="${img.name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${img.rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

function documentXml(models, images = []) {
  const parts = [];
  models.forEach((m, i) => {
    if (i > 0) parts.push(`<w:p><w:r><w:br w:type="page"/></w:r></w:p>`);
    parts.push(para("Title", textRun(m.title)));
    if (images[i]) parts.push(imageParagraph(images[i], i + 1));
    const summary = m.kind === "washing"
      ? [`Washing Up · ${washingLabel(m)}`, washingYield(m), m.tags.join(", ")].filter(Boolean).join("  ·  ")
      : m.kind === "base"
      ? [m.kindLabel, m.yieldText ? "Makes " + m.yieldText : "", m.tags.join(", ")].filter(Boolean).join("  ·  ")
      : ("Serves " + m.servings + (m.tags.length ? "  ·  " + m.tags.join(", ") : ""));
    if (summary) parts.push(para("Subtle", textRun(summary)));
    if (m.kind === "washing" && m.description) parts.push(para("Normal", textRun(m.description)));
    if (m.storageNote) parts.push(para("Subtle", textRun(m.storageNote)));
    if (m.uses && m.uses.length) parts.push(para("Subtle", textRun("Uses: " + m.uses.map((u) => u.title).join(", "))));
    const otgBits = onTheGoExportBits(m);
    if (otgBits.length) parts.push(para("Subtle", textRun(otgBits.join("  ·  "))));
    if (m.ingredients.length) {
      parts.push(para("Heading2", textRun("Ingredients")));
      for (const ing of m.ingredients) {
        const line = [ing.display, ing.name].filter(Boolean).join(" ") + (ing.note ? " (" + ing.note + ")" : "");
        parts.push(para("ListBullet", textRun(line)));
      }
    }
    if (m.method) {
      parts.push(para("Heading2", textRun("Method")));
      for (const block of String(m.method).split(/\n+/)) {
        if (block.trim()) parts.push(para("Normal", textRun(block.trim())));
      }
    }
    if (m.comments.length) {
      parts.push(para("Heading2", textRun("Notes")));
      for (const c of m.comments) {
        const who = [formatCommentDate(c.createdAt), c.author].filter(Boolean).join(" · ");
        if (who) parts.push(para("Subtle", textRun(who)));
        parts.push(para("Normal", textRun(c.text)));
      }
    }
    if (m.sourceUrl) parts.push(para("Subtle", textRun("Source: " + m.sourceUrl)));
    parts.push(para("FooterHint", textRun("Built by DJK")));
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    ${parts.join("\n")}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708"/>
    </w:sectPr>
  </w:body>
</w:document>`;
}

function contentTypesXml(hasImages = false) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>${hasImages ? `
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="png" ContentType="image/png"/>` : ""}
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;
}

function relsXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;
}

function documentRelsXml(images = []) {
  const imageRels = images.filter(Boolean).map((img) =>
    `\n  <Relationship Id="${img.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${img.name}"/>`
  ).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${imageRels}
</Relationships>`;
}

function stylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="160"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="Heading 2"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="240" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Subtle"><w:name w:val="Subtle"/><w:basedOn w:val="Normal"/><w:rPr><w:i/><w:color w:val="666666"/><w:sz w:val="20"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="360"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="FooterHint"><w:name w:val="Footer Hint"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="360"/></w:pPr><w:rPr><w:color w:val="888888"/><w:sz w:val="18"/></w:rPr></w:style>
</w:styles>`;
}

function coreXml(title) {
  const now = new Date().toISOString();
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(title)}</dc:title>
  <dc:creator>Recipes</dc:creator>
  <cp:lastModifiedBy>Recipes</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>`;
}

function appXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>Recipes</Application>
</Properties>`;
}

function utf8Bytes(str) {
  return new TextEncoder().encode(str);
}

function zipStore(files) {
  const entries = Object.entries(files).map(([name, content]) => ({
    name,
    data: typeof content === "string" ? utf8Bytes(content) : content,
  }));
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = utf8Bytes(entry.name);
    const crc = crc32(entry.data);
    const local = new Uint8Array(30 + nameBytes.length + entry.data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // store
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, entry.data.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    local.set(entry.data, 30 + nameBytes.length);
    locals.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, entry.data.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);
  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of locals) { out.set(part, p); p += part.length; }
  for (const part of centrals) { out.set(part, p); p += part.length; }
  out.set(eocd, p);
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export { DOCX_TYPE };
