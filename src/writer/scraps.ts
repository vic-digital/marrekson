// Scraps: passages cut from the manuscript and kept in the Scrapyard (scrapyard/*.md),
// each with the chapter it came from and a sentence of context on either side.
import { makeFile, splitFile, slugify } from './frontmatter';
import { withoutSceneNames } from './scenes';

export interface Scrap {
  path: string;
  sha: string;
  text: string;
  from_path: string;
  from_title: string;
  code: string;
  book: string;
  before: string;
  after: string;
  /** When it was cut (ISO date or date-time). */
  created: string;
  /** When its note was last changed. */
  updated: string;
  /** Where in the chapter it was cut (characters from the start), for manuscript order. */
  offset: number;
  note: string;
  /** For a card or chapter scrapped from the board: its header fields, so it can come back as it was. */
  item?: Record<string, unknown>;
}

const SENTENCE_END = /[.!?…]["”’)\]]*(?=\s)/g;

/** The sentence before the cut (and any part-sentence leading into it), and the same after it, kept within their paragraphs. */
export function contextAround(text: string, from: number, to: number) {
  const back = text.slice(Math.max(0, from - 600), from);
  const para = back.lastIndexOf('\n\n');
  const inPara = (para >= 0 ? back.slice(para + 2) : back).trimEnd();
  const ends = [...inPara.matchAll(SENTENCE_END), ...(/[.!?…]["”’)\]]*$/.test(inPara) ? [{ index: inPara.length, 0: '' }] : [])]
    .map((m) => (m.index as number) + String(m[0]).length);
  const uniq = [...new Set(ends)].sort((x, y) => x - y);
  let before = inPara.slice(uniq.length >= 2 ? uniq.at(-2)! : 0).replace(/^\s+/, '');
  if (before.length > 300) before = '…' + before.slice(-300).replace(/^\S*\s/, '');

  const fwd = text.slice(to, to + 600);
  const paraF = fwd.indexOf('\n\n');
  const inParaF = paraF >= 0 ? fwd.slice(0, paraF) : fwd;
  const endsF = [...inParaF.matchAll(SENTENCE_END)].map((m) => m.index! + m[0].length);
  if (/[.!?…]["”’)\]]*$/.test(inParaF) && !endsF.includes(inParaF.length)) endsF.push(inParaF.length);
  const cutEndsSentence = /[.!?…]["”’)\]]*\s*$/.test(text.slice(Math.max(0, to - 4), to));
  const stop = cutEndsSentence ? endsF[0] : endsF[1] ?? endsF[0];
  let after = inParaF.slice(0, stop ?? inParaF.length).replace(/\s+$/, '');
  if (after.length > 300) after = after.slice(0, 300).replace(/\s\S*$/, '') + '…';
  return { before, after };
}

export function scrapFile(s: Omit<Scrap, 'path' | 'sha'>) {
  return makeFile({
    type: 'scrap', from_title: s.from_title, from_path: s.from_path, code: s.code, book: s.book,
    created: s.created, updated: s.updated, offset: s.offset, note: s.note, before: s.before, after: s.after,
    ...(s.item ? { item: s.item } : {}),
  }, s.text.endsWith('\n') ? s.text : `${s.text}\n`);
}

export function parseScrap(path: string, sha: string, content: string): Scrap {
  const { data, body } = splitFile(content);
  const t = (k: string) => (data[k] == null ? '' : String(data[k]));
  return {
    path, sha, text: body.replace(/^\n+/, '').replace(/\n+$/, ''), from_path: t('from_path'), from_title: t('from_title'),
    code: t('code'), book: t('book'), before: t('before'), after: t('after'), created: t('created'), updated: t('updated'),
    offset: Number(data.offset) || 0, note: t('note'),
    ...(data.item && typeof data.item === 'object' ? { item: data.item as Record<string, unknown> } : {}),
  };
}

export function scrapName(text: string, taken: Set<string>) {
  const words = slugify(withoutSceneNames(text).replace(/[*_=<>\\[\]]/g, ' ').split(/\s+/).slice(0, 6).join(' ')).slice(0, 48) || 'scrap';
  const day = new Date().toISOString().slice(0, 10);
  let name = `scrapyard/${day}-${words}.md`;
  for (let i = 2; taken.has(name); i++) name = `scrapyard/${day}-${words}-${i}.md`;
  return name;
}

/** Plain words, for the ghosted context. */
export const plainText = (md: string) => withoutSceneNames(md).replace(/<\/?(u|mark)\b[^>]*>/gi, '').replace(/\*\*|==/g, '').replace(/(^|[^*\w])\*(?=\S)|(?<=\S)\*(?![*\w])/g, '$1').replace(/\\([[\]*_])/g, '$1');

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Markdown-lite to safe HTML: bold, italic, underline, highlights, paragraphs. Nothing else gets through. */
export function proseHtml(md: string) {
  return withoutSceneNames(md).split(/\n{2,}/).map((para) => {
    let h = esc(para.replace(/\\([[\]*_])/g, '$1'));
    h = h.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/&lt;u&gt;(.+?)&lt;\/u&gt;/g, '<u>$1</u>')
      .replace(/==(?=\S)(.+?)==/g, '<mark>$1</mark>')
      .replace(/&lt;mark\b[^&]*?background(?:-color)?:\s*(#[0-9a-fA-F]{3,8})[^&]*?&gt;(.+?)&lt;\/mark&gt;/g, '<mark style="background: $1">$2</mark>')
      .replace(/&lt;\/?mark[^&]*?&gt;/g, '')
      .replace(/\n/g, '<br>');
    return `<p>${h}</p>`;
  }).join('');
}
