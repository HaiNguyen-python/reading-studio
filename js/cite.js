// Citations, like a reference manager: citation details for each document, references and in-text citations in
// six styles, BibTeX / RIS / CSL-JSON export, BibTeX and RIS import (from Zotero, Mendeley, EndNote, Google Scholar),
// and details from a DOI (Crossref, free, no key).
//
// An item is { type, title, authors: [{ family, given }], year, container, volume, issue, pages, publisher, place,
// edition, doi, url, isbn, pageOffset }. type: article | book | chapter | conference | thesis | report | web.
// Formatting follows the style guides for the common cases; the reader is always told to check before submitting.

import { esc } from './util.js';

export const TYPES = [
  ['article', 'Journal article'], ['book', 'Book'], ['chapter', 'Book chapter'], ['conference', 'Conference paper'],
  ['thesis', 'Thesis'], ['report', 'Report'], ['web', 'Web page'],
];

export const STYLES = [
  ['apa', 'APA 7'], ['mla', 'MLA 9'], ['chicago', 'Chicago (author-date)'], ['harvard', 'Harvard'], ['ieee', 'IEEE'], ['vancouver', 'Vancouver'],
];
export const styleName = (s) => (STYLES.find((x) => x[0] === s) || STYLES[0])[1];
const NUMBERED = new Set(['ieee', 'vancouver']);
export const isNumbered = (style) => NUMBERED.has(style);

// ------------------------------------------------------------------ names
/** "Family, Given" or "Given Family" (or an organisation in {braces}) → { family, given }. */
export function splitName(s) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (/^\{.*\}$/.test(t)) return { family: t.slice(1, -1), given: '' };
  if (t.includes(',')) {
    const [family, ...rest] = t.split(',');
    return { family: family.trim(), given: rest.join(' ').trim() };
  }
  const parts = t.split(' ');
  if (parts.length === 1) return { family: t, given: '' };
  // Keep particles with the family name: "Ludwig van Beethoven" → van Beethoven.
  let i = parts.length - 1;
  while (i > 1 && /^(van|von|der|den|de|da|del|di|la|le|du|ten|ter)$/i.test(parts[i - 1])) i -= 1;
  return { family: parts.slice(i).join(' '), given: parts.slice(0, i).join(' ') };
}
export const nameLine = (a) => (a.given ? `${a.family}, ${a.given}` : a.family);

const initials = (given, { dots = true, space = true } = {}) => String(given || '')
  .split(/[\s]+/).filter(Boolean)
  .map((g) => g.split('-').map((p) => (p ? `${p[0].toUpperCase()}${dots ? '.' : ''}` : '')).join('-'))
  .join(space ? ' ' : '');

// ------------------------------------------------------------------ text helpers
const dash = (p) => String(p || '').replace(/\s*[-–—]+\s*/g, '–');
const end = (s) => (/[.?!]$/.test(s) ? s : `${s}.`);
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const doiUrl = (doi) => (doi ? `https://doi.org/${doi}` : '');
const it = (s) => (s ? `<i>${esc(s)}</i>` : '');

/** The DOI alone, from "https://doi.org/10…", "doi:10…" or text around it. */
export function normDoi(s) {
  const m = String(s || '').match(/10\.\d{4,9}\/[^\s"<>]+/);
  return m ? m[0].replace(/[.,;)\]]+$/, '') : '';
}

/** The first DOI printed in some text (the first pages of a PDF), or ''. */
export function findDoi(text) {
  const m = String(text || '').replace(/\u00ad/g, '').match(/\b(?:doi(?:\.org)?[:/]\s*)?(10\.\d{4,9}\/[^\s"<>]+)/i);
  return m ? normDoi(m[1]) : '';
}

/** The ISBN printed in some text, or ''. */
export function findIsbn(text) {
  const m = String(text || '').match(/ISBN(?:-1[03])?:?\s*((?:97[89][- ]?)?(?:\d[- ]?){9}[\dX])/i);
  return m ? m[1].replace(/[- ]/g, '') : '';
}

// ------------------------------------------------------------------ items from other records
/** From a Crossref "message". */
export function fromCrossref(m) {
  const t = m.type || '';
  const type = t === 'journal-article' ? 'article' : t === 'book-chapter' ? 'chapter' : /^book/.test(t) || t === 'monograph' ? 'book'
    : t === 'proceedings-article' ? 'conference' : t === 'dissertation' ? 'thesis' : t === 'report' ? 'report' : t === 'posted-content' ? 'report' : 'article';
  const date = (m.issued && m.issued['date-parts'] && m.issued['date-parts'][0]) || (m.published && m.published['date-parts'] && m.published['date-parts'][0]) || [];
  return {
    type,
    title: clean((m.title || [])[0] || ''),
    authors: (m.author || []).map((a) => (a.family ? { family: a.family, given: a.given || '' } : a.name ? { family: a.name, given: '' } : null)).filter(Boolean),
    year: date[0] ? String(date[0]) : '',
    container: clean((m['container-title'] || [])[0] || ''),
    volume: m.volume || '',
    issue: m.issue || '',
    pages: dash(m.page || ''),
    publisher: m.publisher || '',
    doi: normDoi(m.DOI || ''),
    url: m.DOI ? '' : (m.URL || ''),
    isbn: (m.ISBN || [])[0] || '',
  };
}

/** Citation details for a DOI from Crossref. Throws when nothing is found. */
export async function lookupDoi(doi) {
  const d = normDoi(doi);
  if (!d) throw new Error('not a DOI');
  const r = await fetch(`https://api.crossref.org/works/${encodeURIComponent(d)}?mailto=contact@haiedutech.com`);
  if (!r.ok) throw new Error(`crossref ${r.status}`);
  const j = await r.json();
  return fromCrossref(j.message || {});
}

/** From an OpenAlex paper or a reading-list record ({ title, authors: [strings], year, venue, doi, url, type }). */
export function fromPaper(p) {
  if (p.meta) return p.meta;
  const t = p.type || '';
  return {
    type: t === 'book' ? 'book' : t === 'book-chapter' ? 'chapter' : t === 'dissertation' ? 'thesis' : t === 'preprint' ? 'report' : 'article',
    title: p.title || '',
    authors: (p.authors || []).map(splitName).filter(Boolean),
    etal: !!p.moreAuthors,
    year: p.year ? String(p.year) : '',
    container: p.venue || '',
    doi: normDoi(p.doi || ''),
    url: p.doi ? '' : (p.url || ''),
  };
}

/** From a library document: its saved details, or what is known (title, author) until details are added. */
export function fromDoc(d) {
  if (d.meta && d.meta.title) return d.meta;
  return {
    type: d.kind === 'pdf' ? 'book' : 'web',
    title: (d.title || '').replace(/\.(pdf|txt)$/i, ''),
    authors: d.author ? String(d.author).split(/;|\band\b|&/).map(splitName).filter(Boolean) : [],
    year: '',
    url: d.source || '',
  };
}

/** True when an item has enough details for a reference. */
export const complete = (m) => !!(m && m.title && (m.authors || []).length && m.year);

// ------------------------------------------------------------------ author lists per style
function apaAuthors(a, etal) {
  const n = a.map((x) => (x.given ? `${x.family}, ${initials(x.given)}` : x.family));
  if (!n.length) return '';
  if (n.length === 1) return etal ? `${n[0]}, et al.` : n[0];
  if (n.length <= 20 && !etal) return `${n.slice(0, -1).join(', ')}, & ${n[n.length - 1]}`;
  if (n.length > 20) return `${n.slice(0, 19).join(', ')}, . . . ${n[n.length - 1]}`;
  return `${n.join(', ')}, et al.`;
}
function mlaAuthors(a, etal) {
  if (!a.length) return '';
  const first = a[0].given ? `${a[0].family}, ${a[0].given}` : a[0].family;
  if (a.length === 1) return etal ? `${first}, et al` : first;
  if (a.length === 2 && !etal) return `${first}, and ${[a[1].given, a[1].family].filter(Boolean).join(' ')}`;
  return `${first}, et al`;
}
function chicagoAuthors(a, etal) {
  if (!a.length) return '';
  const full = (x) => [x.given, x.family].filter(Boolean).join(' ');
  const first = a[0].given ? `${a[0].family}, ${a[0].given}` : a[0].family;
  if (a.length === 1) return etal ? `${first}, et al` : first;
  const list = a.length > 10 ? [first, ...a.slice(1, 7).map(full)] : [first, ...a.slice(1).map(full)];
  if (a.length > 10 || etal) return `${list.join(', ')}, et al`;
  return `${list.slice(0, -1).join(', ')}, and ${list[list.length - 1]}`;
}
function harvardAuthors(a, etal) {
  const n = a.map((x) => (x.given ? `${x.family}, ${initials(x.given, { space: false })}` : x.family));
  if (!n.length) return '';
  if (n.length === 1) return etal ? `${n[0]} et al.` : n[0];
  if (n.length >= 4 || etal) return `${n[0]} et al.`;
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}
function ieeeAuthors(a, etal) {
  const n = a.map((x) => [initials(x.given), x.family].filter(Boolean).join(' '));
  if (!n.length) return '';
  if (n.length > 6 || etal) return `${n[0]} et al.`;
  if (n.length === 1) return n[0];
  if (n.length === 2) return `${n[0]} and ${n[1]}`;
  return `${n.slice(0, -1).join(', ')}, and ${n[n.length - 1]}`;
}
function vancouverAuthors(a, etal) {
  const n = a.map((x) => [x.family, initials(x.given, { dots: false, space: false })].filter(Boolean).join(' '));
  if (!n.length) return '';
  if (n.length > 6) return `${n.slice(0, 6).join(', ')}, et al`;
  return etal ? `${n.join(', ')}, et al` : n.join(', ');
}

// ------------------------------------------------------------------ references
/**
 * The reference of an item in a style, as HTML (titles of books and journals in italics).
 * n: the number for numbered styles (IEEE, Vancouver).
 */
export function referenceHtml(m, style = 'apa', n = 1) {
  const a = m.authors || [];
  const type = m.type || 'article';
  const title = clean(m.title) || 'Untitled';
  const year = m.year || 'n.d.';
  const cont = clean(m.container);
  const pages = dash(m.pages);
  const link = m.doi ? doiUrl(m.doi) : m.url || '';
  const isWhole = type === 'book' || type === 'thesis' || type === 'report' || type === 'web';

  if (style === 'apa') {
    const who = apaAuthors(a, m.etal);
    const head = who ? `${esc(end(who))} (${esc(year)}).` : '';
    let body;
    if (isWhole) {
      const ed = m.edition ? ` (${esc(m.edition)} ed.)` : '';
      const tt = `${it(title)}${ed}`;
      body = `${who ? `${head} ${tt}.` : `${tt}. (${esc(year)}).`}${m.publisher && type !== 'web' ? ` ${esc(end(m.publisher))}` : type === 'web' && cont ? ` ${esc(end(cont))}` : ''}`;
    } else if (type === 'chapter') {
      body = `${who ? `${head} ` : ''}${esc(end(title))}${who ? '' : ` (${esc(year)}).`} In ${it(cont || 'Edited book')}${pages ? ` (pp. ${esc(pages)})` : ''}.${m.publisher ? ` ${esc(end(m.publisher))}` : ''}`;
    } else {
      const vol = m.volume ? `, ${it(m.volume)}` : '';
      const iss = m.issue ? `(${esc(m.issue)})` : '';
      const pg = pages ? `, ${esc(pages)}` : '';
      body = `${who ? `${head} ` : ''}${esc(end(title))}${who ? '' : ` (${esc(year)}).`}${cont ? ` ${it(cont)}${vol}${iss}${pg}.` : ''}`;
    }
    return `${body}${link ? ` ${esc(link)}` : ''}`;
  }

  if (style === 'mla') {
    const who = mlaAuthors(a, m.etal);
    const head = who ? `${esc(end(who))} ` : '';
    if (isWhole) {
      return `${head}${it(end(title))}${m.publisher ? ` ${esc(m.publisher)},` : ''} ${esc(year)}.${link ? ` ${esc(link)}.` : ''}`.replace(/,\s*n\.d\./, ', n.d.');
    }
    const parts = [it(cont), m.volume ? `vol. ${esc(m.volume)}` : '', m.issue ? `no. ${esc(m.issue)}` : '', esc(year), pages ? `pp. ${esc(pages)}` : ''].filter(Boolean);
    return `${head}“${esc(end(title))}” ${parts.join(', ')}.${link ? ` ${esc(link)}.` : ''}`;
  }

  if (style === 'chicago') {
    const who = chicagoAuthors(a, m.etal);
    const head = who ? `${esc(end(who))} ${esc(year)}. ` : '';
    if (isWhole) return `${head}${it(end(title))}${who ? '' : ` ${esc(year)}.`}${m.place ? ` ${esc(m.place)}:` : ''}${m.publisher ? ` ${esc(end(m.publisher))}` : ''}${link ? ` ${esc(link)}.` : ''}`;
    if (type === 'chapter') return `${head}“${esc(end(title))}” In ${it(cont)}${pages ? `, ${esc(pages)}` : ''}.${m.publisher ? ` ${esc(end(m.publisher))}` : ''}${link ? ` ${esc(link)}.` : ''}`;
    const vi = `${m.volume ? ` ${esc(m.volume)}` : ''}${m.issue ? ` (${esc(m.issue)})` : ''}`;
    return `${head}“${esc(end(title))}” ${it(cont)}${vi}${pages ? `: ${esc(pages)}` : ''}.${link ? ` ${esc(link)}.` : ''}`;
  }

  if (style === 'harvard') {
    const who = harvardAuthors(a, m.etal);
    const head = `${esc(who || title)} (${esc(year)}) `;
    const doi = m.doi ? ` doi:${esc(m.doi)}.` : m.url ? ` Available at: ${esc(m.url)}.` : '';
    if (isWhole) return `${head}${who ? it(title) : ''}${m.edition ? `. ${esc(m.edition)} edn` : ''}.${m.place ? ` ${esc(m.place)}:` : ''}${m.publisher ? ` ${esc(end(m.publisher))}` : ''}${doi}`;
    if (type === 'chapter') return `${head}‘${esc(title)}’, in ${it(cont)}.${m.publisher ? ` ${esc(m.publisher)},` : ''}${pages ? ` pp. ${esc(pages)}.` : ''}${doi}`;
    const vi = `${m.volume ? `, ${esc(m.volume)}` : ''}${m.issue ? `(${esc(m.issue)})` : ''}`;
    return `${head}‘${esc(title)}’, ${it(cont)}${vi}${pages ? `, pp. ${esc(pages)}` : ''}.${doi}`;
  }

  if (style === 'ieee') {
    const who = ieeeAuthors(a, m.etal);
    const head = `[${n}] ${who ? `${esc(who)}, ` : ''}`;
    const doi = m.doi ? `, doi: ${esc(m.doi)}.` : m.url ? `. [Online]. Available: ${esc(m.url)}` : '.';
    if (isWhole) return `${head}${it(title)}${m.edition ? `, ${esc(m.edition)} ed` : ''}. ${m.place ? `${esc(m.place)}: ` : ''}${m.publisher ? `${esc(m.publisher)}, ` : ''}${esc(year)}${doi}`;
    const parts = [m.volume ? `vol. ${esc(m.volume)}` : '', m.issue ? `no. ${esc(m.issue)}` : '', pages ? `pp. ${esc(pages)}` : '', esc(year)].filter(Boolean);
    const inWhat = type === 'conference' ? `in ${it(`Proc. ${cont}`)}` : type === 'chapter' ? `in ${it(cont)}` : it(cont);
    return `${head}“${esc(title)},” ${inWhat}${parts.length ? `, ${parts.join(', ')}` : ''}${doi}`;
  }

  // vancouver
  const who = vancouverAuthors(a, m.etal);
  const head = `${n}. ${who ? `${esc(end(who))} ` : ''}`;
  const doi = m.doi ? ` doi:${esc(m.doi)}` : m.url ? ` Available from: ${esc(m.url)}` : '';
  if (isWhole) return `${head}${esc(end(title))}${m.edition ? ` ${esc(m.edition)} ed.` : ''} ${m.place ? `${esc(m.place)}: ` : ''}${m.publisher ? `${esc(m.publisher)}; ` : ''}${esc(year)}.${doi}`;
  const vi = `${m.volume ? `;${esc(m.volume)}` : ''}${m.issue ? `(${esc(m.issue)})` : ''}`;
  return `${head}${esc(end(title))} ${esc(cont)}. ${esc(year)}${vi}${pages ? `:${esc(pages.replace('–', '-'))}` : ''}.${doi}`;
}

/** The same reference as plain text. */
export const reference = (m, style = 'apa', n = 1) => referenceHtml(m, style, n)
  .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

// ------------------------------------------------------------------ in-text citations
/**
 * The in-text citation: "(Smith & Lee, 2020, p. 12)" in APA. page: the printed page number (or '').
 * n: the number for numbered styles. narrative: "Smith and Lee (2020)" form (author-date styles).
 */
export function inText(m, style = 'apa', { page = '', n = 1, narrative = false } = {}) {
  const a = m.authors || [];
  const year = m.year || 'n.d.';
  const pg = page === '' || page == null ? '' : String(page);
  if (style === 'ieee') return `[${n}${pg ? `, p. ${pg}` : ''}]`;
  if (style === 'vancouver') return `(${n}${pg ? `, p. ${pg}` : ''})`;
  const amp = style === 'apa' ? '&' : 'and';
  const short = clean(m.title).split(/[:.?]/)[0].split(' ').slice(0, 4).join(' ');
  let who;
  if (!a.length) who = style === 'mla' ? `“${short}”` : short;
  else if (a.length === 1 && !m.etal) who = a[0].family;
  else if (a.length === 2 && !m.etal) who = `${a[0].family} ${narrative ? 'and' : amp} ${a[1].family}`;
  else if (a.length === 3 && !m.etal && (style === 'harvard' || style === 'chicago')) who = `${a[0].family}, ${a[1].family}${style === 'chicago' ? ',' : ''} and ${a[2].family}`;
  else who = `${a[0].family} et al.`;
  if (style === 'mla') return narrative ? `${who}${pg ? ` (${pg})` : ''}` : `(${who}${pg ? ` ${pg}` : ''})`;
  const p = pg ? (style === 'chicago' ? `, ${pg}` : `, p${/[-–]/.test(pg) ? 'p' : ''}. ${pg}`) : '';
  if (narrative) return `${who} (${year}${p})`;
  return style === 'chicago' ? `(${who} ${year}${p})` : `(${who}, ${year}${p})`;
}

/** The printed page number for a PDF page, using the document's page offset. */
export const printedPage = (m, pdfPage) => (pdfPage ? String(Number(pdfPage) + (Number(m && m.pageOffset) || 0)) : '');

// ------------------------------------------------------------------ bibliography
const sortKey = (m) => `${((m.authors || [])[0] || {}).family || m.title || ''} ${m.year || ''} ${m.title || ''}`.toLowerCase();

/** A reference list: author-date styles sorted A–Z, numbered styles in the order given. Returns [{ item, html, text }]. */
export function bibliography(items, style = 'apa') {
  const list = isNumbered(style) ? items.slice() : items.slice().sort((x, y) => sortKey(x).localeCompare(sortKey(y)));
  return list.map((m, i) => ({ item: m, html: referenceHtml(m, style, i + 1), text: reference(m, style, i + 1) }));
}

// ------------------------------------------------------------------ export
const bibType = { article: 'article', book: 'book', chapter: 'incollection', conference: 'inproceedings', thesis: 'phdthesis', report: 'techreport', web: 'misc' };
const bibEsc = (s) => String(s || '').replace(/([{}])/g, '\\$1');
/** A citation key such as "smith2020learning". */
export function citeKey(m, used = new Set()) {
  const fam = (((m.authors || [])[0] || {}).family || 'anon').normalize('NFD').replace(/[^\p{L}]/gu, '').toLowerCase() || 'anon';
  const word = (clean(m.title).toLowerCase().split(' ').find((w) => w.length > 3 && !/^(the|and|with|from|that|this|for|into)$/.test(w)) || '').normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');
  let key = `${fam}${m.year || ''}${word}`;
  let k = key; let i = 0;
  while (used.has(k)) { i += 1; k = `${key}${String.fromCharCode(96 + i)}`; }
  used.add(k);
  return k;
}

export function toBibTeX(items) {
  const used = new Set();
  return items.map((m) => {
    const f = [
      ['author', (m.authors || []).map((a) => (a.given ? `${a.family}, ${a.given}` : `{${a.family}}`)).join(' and ')],
      ['title', `{${bibEsc(m.title)}}`],
      [m.type === 'article' ? 'journal' : m.type === 'chapter' || m.type === 'conference' ? 'booktitle' : '', m.container],
      ['year', m.year], ['volume', m.volume], ['number', m.issue], ['pages', String(m.pages || '').replace(/\s*[-–—]+\s*/g, '--')],
      ['publisher', m.publisher], ['address', m.place], ['edition', m.edition], ['doi', m.doi], ['url', m.url], ['isbn', m.isbn],
    ].filter(([k, v]) => k && v);
    return `@${bibType[m.type] || 'misc'}{${citeKey(m, used)},\n${f.map(([k, v]) => `  ${k} = {${k === 'title' ? v : bibEsc(v)}}`).join(',\n')}\n}`;
  }).join('\n\n');
}

const risType = { article: 'JOUR', book: 'BOOK', chapter: 'CHAP', conference: 'CPAPER', thesis: 'THES', report: 'RPRT', web: 'ELEC' };
export function toRIS(items) {
  return items.map((m) => {
    const [sp, ep] = String(m.pages || '').split(/[-–—]/);
    const lines = [`TY  - ${risType[m.type] || 'GEN'}`, ...(m.authors || []).map((a) => `AU  - ${nameLine(a)}`),
      ['TI', m.title], [m.type === 'article' ? 'JO' : 'T2', m.container], ['PY', m.year], ['VL', m.volume], ['IS', m.issue],
      ['SP', sp], ['EP', ep], ['PB', m.publisher], ['CY', m.place], ['ET', m.edition], ['DO', m.doi], ['UR', m.url], ['SN', m.isbn]]
      .map((x) => (Array.isArray(x) ? (x[1] ? `${x[0]}  - ${x[1]}` : '') : x)).filter(Boolean);
    return `${lines.join('\r\n')}\r\nER  - `;
  }).join('\r\n\r\n');
}

const cslType = { article: 'article-journal', book: 'book', chapter: 'chapter', conference: 'paper-conference', thesis: 'thesis', report: 'report', web: 'webpage' };
export function toCSL(items) {
  const used = new Set();
  return JSON.stringify(items.map((m) => ({
    id: citeKey(m, used), type: cslType[m.type] || 'document', title: m.title,
    author: (m.authors || []).map((a) => (a.given ? { family: a.family, given: a.given } : { literal: a.family })),
    issued: m.year ? { 'date-parts': [[Number(m.year) || m.year]] } : undefined,
    'container-title': m.container || undefined, volume: m.volume || undefined, issue: m.issue || undefined,
    page: m.pages || undefined, publisher: m.publisher || undefined, 'publisher-place': m.place || undefined,
    DOI: m.doi || undefined, URL: m.url || undefined, ISBN: m.isbn || undefined, edition: m.edition || undefined,
  })), null, 2);
}

// ------------------------------------------------------------------ import
const fromBibType = { article: 'article', book: 'book', incollection: 'chapter', inbook: 'chapter', inproceedings: 'conference', conference: 'conference', phdthesis: 'thesis', mastersthesis: 'thesis', techreport: 'report', online: 'web', misc: 'report' };
const unbrace = (s) => String(s || '').replace(/\\([&%$#_{}])/g, '$1').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();

/** Items from a BibTeX file (Zotero, Mendeley, Google Scholar, JabRef). */
export function parseBibTeX(text) {
  const out = [];
  const src = String(text || '');
  const re = /@(\w+)\s*\{\s*[^,]*,/g;
  let m;
  while ((m = re.exec(src))) {
    const kind = m[1].toLowerCase();
    if (kind === 'comment' || kind === 'string' || kind === 'preamble') continue;
    // Read fields until the entry's closing brace (braces and quotes balanced).
    let i = re.lastIndex; let depth = 1; const start = i;
    while (i < src.length && depth > 0) { if (src[i] === '{') depth += 1; else if (src[i] === '}') depth -= 1; i += 1; }
    const body = src.slice(start, i - 1);
    re.lastIndex = i;
    const fields = {};
    const fr = /(\w+)\s*=\s*/g;
    let f;
    while ((f = fr.exec(body))) {
      let j = fr.lastIndex; let val = '';
      if (body[j] === '{') { let d = 0; const s = j; do { if (body[j] === '{') d += 1; else if (body[j] === '}') d -= 1; j += 1; } while (j < body.length && d > 0); val = body.slice(s + 1, j - 1); }
      else if (body[j] === '"') { const s = j + 1; j += 1; while (j < body.length && !(body[j] === '"' && body[j - 1] !== '\\')) j += 1; val = body.slice(s, j); j += 1; }
      else { const s = j; while (j < body.length && /[^,\n]/.test(body[j])) j += 1; val = body.slice(s, j).trim(); }
      fields[f[1].toLowerCase()] = val;
      fr.lastIndex = j;
    }
    const authors = (fields.author || '').split(/\s+and\s+/i).map((x) => {
      const t = x.trim();
      if (/^\{.*\}$/.test(t)) return { family: unbrace(t), given: '' };
      return splitName(unbrace(t));
    }).filter(Boolean);
    out.push({
      type: fromBibType[kind] || 'article',
      title: unbrace(fields.title), authors,
      year: (unbrace(fields.year || fields.date || '').match(/\d{4}/) || [''])[0],
      container: unbrace(fields.journal || fields.journaltitle || fields.booktitle || ''),
      volume: unbrace(fields.volume), issue: unbrace(fields.number || fields.issue), pages: dash(unbrace(fields.pages)),
      publisher: unbrace(fields.publisher || fields.institution || fields.school || ''), place: unbrace(fields.address || fields.location || ''),
      edition: unbrace(fields.edition), doi: normDoi(fields.doi || ''), url: unbrace(fields.url), isbn: unbrace(fields.isbn),
    });
  }
  return out.filter((x) => x.title);
}

const fromRisType = { JOUR: 'article', JFULL: 'article', MGZN: 'article', NEWS: 'article', BOOK: 'book', EBOOK: 'book', CHAP: 'chapter', ECHAP: 'chapter', CPAPER: 'conference', CONF: 'conference', THES: 'thesis', RPRT: 'report', ELEC: 'web', WEB: 'web' };
/** Items from an RIS file (Zotero, EndNote, Mendeley, databases). */
export function parseRIS(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const m = raw.match(/^([A-Z][A-Z0-9])\s{2}-\s?(.*)$/);
    if (!m) continue;
    const [, tag, val] = m;
    const v = val.trim();
    if (tag === 'TY') { cur = { type: fromRisType[v] || 'article', title: '', authors: [], year: '', container: '', volume: '', issue: '', pages: '', publisher: '', place: '', doi: '', url: '', isbn: '' }; continue; }
    if (!cur) continue;
    if (tag === 'ER') { if (cur.title) out.push(cur); cur = null; continue; }
    if (tag === 'AU' || tag === 'A1') { const n = splitName(v); if (n) cur.authors.push(n); }
    else if ((tag === 'TI' || tag === 'T1') && !cur.title) cur.title = v;
    else if (['JO', 'JF', 'T2', 'BT', 'JA'].includes(tag) && !cur.container) cur.container = v;
    else if (tag === 'PY' || tag === 'Y1' || tag === 'DA') { if (!cur.year) cur.year = (v.match(/\d{4}/) || [''])[0]; }
    else if (tag === 'VL') cur.volume = v;
    else if (tag === 'IS') cur.issue = v;
    else if (tag === 'SP') cur.pages = cur.pages ? `${v}–${cur.pages}` : v;
    else if (tag === 'EP') cur.pages = cur.pages ? `${cur.pages}–${v}` : v;
    else if (tag === 'PB') cur.publisher = v;
    else if (tag === 'CY') cur.place = v;
    else if (tag === 'DO') cur.doi = normDoi(v);
    else if (tag === 'UR' && !cur.url) cur.url = v;
    else if (tag === 'SN') cur.isbn = v;
  }
  return out;
}

/** Items from a file's text: RIS when it has "TY  - ", otherwise BibTeX. */
export const parseReferences = (text) => (/^TY {2}-/m.test(text) ? parseRIS(text) : parseBibTeX(text));

/** A reading-list record for an imported or looked-up item. */
export function listRecord(m, extra = {}) {
  return {
    title: m.title, authors: (m.authors || []).map((a) => [a.given, a.family].filter(Boolean).join(' ')), year: m.year,
    venue: m.container, doi: m.doi, url: m.doi ? doiUrl(m.doi) : m.url, pdf: '', status: 'to-read', meta: m, ...extra,
  };
}
