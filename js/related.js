// Related reading from OpenAlex (openalex.org), a free and open index of scholarly works.
// Only real records come back: title, authors, year, venue, DOI and an open-access PDF link when one exists.

const API = 'https://api.openalex.org/works';
const MAILTO = 'contact@haiedutech.com';

/** OpenAlex stores abstracts as an inverted index; this rebuilds the text. */
export function abstractText(inv) {
  if (!inv || typeof inv !== 'object') return '';
  const words = [];
  for (const [w, positions] of Object.entries(inv)) for (const p of positions) words[p] = w;
  return words.filter(Boolean).join(' ');
}

export function toPaper(w) {
  const doi = (w.doi || '').replace(/^https?:\/\/doi\.org\//i, '');
  const oa = w.best_oa_location || w.primary_location || {};
  const src = (w.primary_location && w.primary_location.source) || {};
  return {
    id: (w.id || '').replace('https://openalex.org/', '') || doi,
    title: w.display_name || w.title || 'Untitled',
    authors: (w.authorships || []).slice(0, 6).map((a) => a.author && a.author.display_name).filter(Boolean),
    moreAuthors: (w.authorships || []).length > 6,
    year: w.publication_year || '',
    venue: src.display_name || '',
    type: w.type || '',
    cited: w.cited_by_count || 0,
    doi,
    url: doi ? `https://doi.org/${doi}` : (oa.landing_page_url || w.id || ''),
    pdf: (w.open_access && w.open_access.is_oa && (oa.pdf_url || w.open_access.oa_url)) || '',
    abstract: abstractText(w.abstract_inverted_index).slice(0, 1200),
  };
}

/**
 * Search works. sort: 'relevance' | 'cited' | 'new'. oaOnly keeps works with a free full text.
 * Returns { total, papers }.
 */
export async function searchWorks(query, { sort = 'relevance', oaOnly = false, perPage = 10, fromYear = 0 } = {}) {
  const q = String(query || '').trim().slice(0, 200);
  if (!q) return { total: 0, papers: [] };
  const filters = ['type:article|review|book-chapter|book|preprint|dissertation'];
  if (oaOnly) filters.push('is_oa:true');
  if (fromYear) filters.push(`from_publication_date:${fromYear}-01-01`);
  const params = new URLSearchParams({
    search: q,
    'per-page': String(perPage),
    filter: filters.join(','),
    select: 'id,doi,display_name,publication_year,authorships,primary_location,best_oa_location,open_access,cited_by_count,type,abstract_inverted_index',
    mailto: MAILTO,
  });
  if (sort === 'cited') params.set('sort', 'cited_by_count:desc');
  if (sort === 'new') params.set('sort', 'publication_date:desc');
  const r = await fetch(`${API}?${params}`);
  if (!r.ok) throw new Error(`openalex ${r.status}`);
  const j = await r.json();
  return { total: (j.meta && j.meta.count) || 0, papers: (j.results || []).map(toPaper) };
}

/** APA 7 style reference for a paper record (good enough for notes; check before submitting work). */
export function apa(p) {
  const names = (p.authors || []).map((n) => {
    const parts = n.split(/\s+/);
    const last = parts.pop();
    return `${last}, ${parts.map((x) => `${x[0]}.`).join(' ')}`.trim().replace(/,\s*$/, '');
  });
  let who = names.length <= 1 ? names[0] || '' : names.length === 2 ? `${names[0]}, & ${names[1]}` : `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}`;
  if (p.moreAuthors) who = `${names.slice(0, 6).join(', ')}, et al.`;
  const year = p.year ? `(${p.year}).` : '(n.d.).';
  const venue = p.venue ? ` ${p.venue}.` : '';
  const link = p.doi ? ` https://doi.org/${p.doi}` : p.url ? ` ${p.url}` : '';
  return `${who} ${year} ${p.title}.${venue}${link}`.replace(/\s+/g, ' ').trim();
}
