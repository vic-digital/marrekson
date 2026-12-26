// Manuscript search: every match in the book's chapters, with a little text on each side.
import { blankSceneNames } from './scenes';

export interface SearchSource { path: string; title: string; text: string }
export interface SearchHit { path: string; title: string; from: number; to: number; before: string; match: string; after: string }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function searchPattern(query: string, matchCase: boolean, wholeWord: boolean) {
  const q = query.trim();
  if (!q) return null;
  // Straight and curly quotes match each other; any run of spaces matches any other, but never a paragraph break.
  const body = escape(q).replace(/['’‘]/g, "['’‘]").replace(/["“”]/g, '["“”]').replace(/\s+/g, '(?:[^\\S\\n]|\\n(?!\\n))+');
  return new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])` : body, `gu${matchCase ? '' : 'i'}`);
}

const tidy = (s: string) => s.replace(/\\([[\]*_])/g, '$1').replace(/\s+/g, ' ');

export function runSearch(sources: SearchSource[], re: RegExp, limit = 1000) {
  const hits: SearchHit[] = [];
  let total = 0;
  for (const source of sources) {
    const src = { ...source, text: blankSceneNames(source.text) };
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

/** One change to a chapter's text: `from` to `to` becomes `insert`. */
export interface TextEdit { from: number; to: number; insert: string }

const upper = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase();

/**
 * The replacement as it should read in place of `match`. Unless capitals are being matched exactly, it follows
 * the capitals it replaces ("The king" → "The queen", "KING" → "QUEEN"). A match written just like the search
 * is replaced by exactly what was typed. Straight quotes turn curly where the text uses curly ones.
 */
export function fitReplacement(match: string, query: string, replacement: string, matchCase: boolean, curly: boolean) {
  let r = replacement;
  if (!matchCase && r && match !== query.trim()) {
    const letters = match.replace(/[^\p{L}]/gu, '');
    const q = query.trim();
    if (letters.length > 1 && upper(letters) && !upper(q)) r = r.toUpperCase();
    else if (upper([...match][0]) && !upper([...q][0])) { const [first, ...rest] = [...r]; r = first.toUpperCase() + rest.join(''); }
  }
  return curly ? r.replace(/(^|[\s([—–-])"/g, '$1“').replace(/"/g, '”').replace(/'/g, '’') : r;
}

/** Every change a Replace all makes to one text. */
export function replaceEdits(text: string, re: RegExp, query: string, replacement: string, matchCase: boolean): TextEdit[] {
  const curly = /[’“”]/.test(text);
  return [...blankSceneNames(text).matchAll(re)]
    .map((m) => ({ from: m.index!, to: m.index! + m[0].length, insert: fitReplacement(m[0], query, replacement, matchCase, curly) }))
    .filter((e) => text.slice(e.from, e.to) !== e.insert);
}

export function applyEdits(text: string, edits: TextEdit[]) {
  let out = '';
  let at = 0;
  for (const e of edits) { out += text.slice(at, e.from) + e.insert; at = e.to; }
  return out + text.slice(at);
}

/** The changes that take the edited text back to what it was. */
export function reverseEdits(text: string, edits: TextEdit[]): TextEdit[] {
  let shift = 0;
  return edits.map((e) => {
    const from = e.from + shift;
    shift += e.insert.length - (e.to - e.from);
    return { from, to: from + e.insert.length, insert: text.slice(e.from, e.to) };
  });
}
