// Notes and Comments, kept beside the Scraps in the side panel.
// Notes (scrapyard/notes/*.md) are things the writer jots down, kept in the order written, optionally tagged.
// Comments (scrapyard/comments/*.md) hang on a highlighted passage: the passage, a little ghosted text around it,
// where it came from (series, book, chapter or card) and the comment itself, plus tags added later.
import { makeFile, splitFile } from './frontmatter';

export type NoteKind = 'note' | 'comment';

export interface Note {
  path: string;
  sha: string;
  kind: NoteKind;
  /** The note, or the comment on the passage. */
  text: string;
  created: string;
  updated: string;
  /** Codex links or book names. */
  tags: string[];
  /** Comments only. */
  quote: string;
  before: string;
  after: string;
  from_path: string;
  from_title: string;
  book: string;
  series: string;
  offset: number;
}

export const NOTES_DIR = 'scrapyard/notes/';
export const COMMENTS_DIR = 'scrapyard/comments/';
export const isNotePath = (p: string) => p.startsWith(NOTES_DIR) || p.startsWith(COMMENTS_DIR);

export function noteFile(n: Omit<Note, 'path' | 'sha'>) {
  const fields: Record<string, unknown> = { type: n.kind, created: n.created, updated: n.updated, tags: n.tags };
  if (n.kind === 'comment') Object.assign(fields, { quote: n.quote, before: n.before, after: n.after, from_path: n.from_path, from_title: n.from_title, book: n.book, series: n.series, offset: n.offset });
  return makeFile(fields, n.text.endsWith('\n') || !n.text ? n.text : `${n.text}\n`);
}

export function parseNote(path: string, sha: string, content: string): Note {
  const { data, body } = splitFile(content);
  const t = (k: string) => (data[k] == null ? '' : String(data[k]));
  return {
    path, sha,
    kind: data.type === 'comment' || path.startsWith(COMMENTS_DIR) ? 'comment' : 'note',
    text: body.replace(/^\n+/, '').replace(/\n+$/, ''),
    created: t('created'), updated: t('updated'),
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    quote: t('quote'), before: t('before'), after: t('after'),
    from_path: t('from_path'), from_title: t('from_title'), book: t('book'), series: t('series'),
    offset: Number(data.offset) || 0,
  };
}

/** A new file name: the time it was made, so names never clash and sort in the order written. */
export function notePath(kind: NoteKind) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);
  return `${kind === 'comment' ? COMMENTS_DIR : NOTES_DIR}${stamp}.md`;
}
