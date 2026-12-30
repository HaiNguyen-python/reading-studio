// pdf.js (Mozilla, Apache-2.0) is bundled in vendor/pdfjs, so PDFs never leave the device to be shown.
// It is the "legacy" build: the normal build needs iPadOS 17.4 or newer, and an older iPad could not open any PDF.
let lib;
export async function pdfjs() {
  if (!lib) {
    lib = await import('../vendor/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  return lib;
}

/** True on phones and tablets (an iPad says it is a Mac, but a Mac has no touch screen). */
export const isTouch = () => navigator.maxTouchPoints > 1 && matchMedia('(pointer: coarse)').matches;

const CHUNK = 1024 * 1024;
/**
 * Open a PDF. A Blob is read piece by piece, only the parts pdf.js asks for: a 150 MB book then needs a few MB of
 * memory instead of 300, which made Safari on an iPad close the page or leave it empty.
 */
export async function openPdf(data) {
  const p = await pdfjs();
  const base = new URL('../vendor/pdfjs/', import.meta.url).href;
  const options = {
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    isEvalSupported: false,
    enableXfa: false,
  };
  if (!(data instanceof Blob)) return p.getDocument({ ...options, data }).promise;
  const read = async (from, to) => new Uint8Array(await data.slice(from, to).arrayBuffer());
  if (data.size < 4 * CHUNK) return p.getDocument({ ...options, data: await read(0, data.size) }).promise;

  class BlobTransport extends p.PDFDataRangeTransport {
    requestDataRange(begin, end) {
      read(begin, end).then((chunk) => this.onDataRange(begin, chunk), (e) => { failed = e; task.destroy(); });
    }
  }
  let failed = null;
  const range = new BlobTransport(data.size, await read(0, CHUNK), false);
  const task = p.getDocument({ ...options, range, rangeChunkSize: CHUNK, disableAutoFetch: true, disableStream: true });
  try { return await task.promise; } catch (e) { throw failed || e; }
}

/** Plain text of one page: lines joined, words split by end-of-line hyphens put back together. */
export function pageText(content) {
  let out = '';
  for (const it of content.items) {
    if (typeof it.str !== 'string') continue;
    out += it.str;
    if (it.hasEOL) out += '\n';
  }
  return tidy(out);
}

export function tidy(s) {
  return s
    .replace(/\u00ad/g, '')
    .replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    // Single line breaks inside a paragraph become spaces; a line ending a sentence followed by a short line keeps a break.
    .replace(/([^\n.!?:;])\n(?=[^\n])/g, '$1 ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Text of every page (cached by the caller). Calls onProgress(done, total). */
export async function allText(pdf, onProgress) {
  const out = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    try {
      const page = await pdf.getPage(i);
      out.push(pageText(await page.getTextContent()));
      page.cleanup();
    } catch {
      out.push('');
    }
    if (onProgress && (i % 5 === 0 || i === pdf.numPages)) onProgress(i, pdf.numPages);
  }
  return out;
}

/** A small JPEG of page 1 for the library card. */
export async function coverImage(pdf) {
  try {
    const page = await pdf.getPage(1);
    const v = page.getViewport({ scale: 1 });
    const scale = 360 / v.width;
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    return c.toDataURL('image/jpeg', 0.72);
  } catch {
    return '';
  }
}

/** Title and author from the PDF's own information, when it has useful values. */
export async function pdfInfo(pdf) {
  try {
    const m = await pdf.getMetadata();
    const info = (m && m.info) || {};
    const title = typeof info.Title === 'string' && info.Title.trim().length > 3 && !/^(untitled|microsoft word|document\d*)/i.test(info.Title.trim()) ? info.Title.trim() : '';
    const author = typeof info.Author === 'string' ? info.Author.trim() : '';
    return { title, author };
  } catch {
    return { title: '', author: '' };
  }
}

/** The largest text near the top of page 1, which is usually the title of a paper. */
export async function guessTitle(pdf) {
  try {
    const page = await pdf.getPage(1);
    const c = await page.getTextContent();
    const items = c.items.filter((it) => typeof it.str === 'string' && it.str.trim()).slice(0, 80);
    const size = (it) => Math.abs(it.transform[3]) || Math.abs(it.height) || 0;
    const max = Math.max(0, ...items.map(size));
    if (!max) return '';
    const big = items.filter((it) => size(it) >= max * 0.92);
    const t = big.map((it) => it.str).join(' ').replace(/\s+/g, ' ').trim();
    return t.length >= 8 && t.length <= 220 ? t : '';
  } catch {
    return '';
  }
}

/** The PDF outline (bookmarks) flattened to [{ title, page, depth }]. */
export async function outline(pdf) {
  const out = [];
  let items;
  try { items = await pdf.getOutline(); } catch { return out; }
  const walk = async (list, depth) => {
    for (const it of list || []) {
      let page = null;
      try {
        let dest = it.dest;
        if (typeof dest === 'string') dest = await pdf.getDestination(dest);
        if (Array.isArray(dest) && dest[0]) page = (await pdf.getPageIndex(dest[0])) + 1;
      } catch { /* broken link */ }
      out.push({ title: String(it.title || '').trim(), page, depth });
      if (out.length < 400 && it.items && it.items.length) await walk(it.items, depth + 1);
    }
  };
  await walk(items, 0);
  return out.filter((o) => o.title);
}
