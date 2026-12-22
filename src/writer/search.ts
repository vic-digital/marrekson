// Manuscript search: every match in the book's chapters, with a little text on each side.
export interface SearchSource { path: string; title: string; text: string }
export interface SearchHit { path: string; title: string; from: number; to: number; before: string; match: string; after: string }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function searchPattern(query: string, matchCase: boolean, wholeWord: boolean) {
  const q = query.trim();
  if (!q) return null;
  // Straight and curly quotes match each other; any run of spaces matches any whitespace.
  const body = escape(q).replace(/['’‘]/g, "['’‘]").replace(/["“”]/g, '["“”]').replace(/\s+/g, '\\s+');
  return new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])` : body, `gu${matchCase ? '' : 'i'}`);
}

const tidy = (s: string) => s.replace(/\\([[\]*_])/g, '$1').replace(/\s+/g, ' ');

export function runSearch(sources: SearchSource[], re: RegExp, limit = 1000) {
  const hits: SearchHit[] = [];
  let total = 0;
  for (const src of sources) {
    re.lastIndex = 0;
    for (const m of src.text.matchAll(re)) {
      total++;
      if (hits.length >= limit) continue;
      const from = m.index!;
      const to = from + m[0].length;
      let a = Math.max(0, from - 80);
      let b = Math.min(src.text.length, to + 80);
      // Start and end on word boundaries.
      if (a > 0) { const sp = src.text.indexOf(' ', a); if (sp > 0 && sp < from) a = sp + 1; }
      if (b < src.text.length) { const sp = src.text.lastIndexOf(' ', b); if (sp > to) b = sp; }
      hits.push({
        path: src.path, title: src.title, from, to,
        before: (a > 0 ? '…' : '') + tidy(src.text.slice(a, from)),
        match: tidy(m[0]),
        after: tidy(src.text.slice(to, b)) + (b < src.text.length ? '…' : ''),
      });
    }
  }
  return { hits, total };
}
