// Which books Write and Plan show: one Book, or one Series (books that belong to no series count as one group).
// The choice is shared by the chapter list, the board and the timeline, and remembered between visits.
import { W, standaloneLabel } from './project';
import type { Book } from './book';

export type Scope = 'book' | 'series';

const STANDALONE = '~standalone';
export const seriesKey = (b: Book) => b.head.text('series') || (b.folder.startsWith('books/') ? STANDALONE : b.folder);
export const seriesLabel = (key: string) => (key === STANDALONE ? standaloneLabel() : key);

const state = {
  scope: (localStorage.getItem('board-scope') === 'series' ? 'series' : 'book') as Scope,
  book: localStorage.getItem('scope-book') || '',
  series: localStorage.getItem('scope-series') || '',
};
const watchers = new Set<() => void>();
export const onScope = (fn: () => void) => { watchers.add(fn); };
const changed = () => {
  localStorage.setItem('board-scope', state.scope);
  localStorage.setItem('scope-book', state.book);
  localStorage.setItem('scope-series', state.series);
  for (const fn of watchers) fn();
};

export const scope = () => state.scope;

/** The book in Book view: the chosen one, else the open one, else the first. */
export function scopeBook(books: Book[], open?: Book) {
  return books.find((b) => b.folder === state.book) || open || books.find((b) => b.story.length) || books[0];
}
export function scopeSeries(books: Book[], open?: Book) {
  if (state.series && books.some((b) => seriesKey(b) === state.series)) return state.series;
  const b = open || scopeBook(books);
  return b ? seriesKey(b) : '';
}

/** The books in view, in list order. */
export function scopeBooks(books: Book[], open?: Book): Book[] {
  if (state.scope === 'series') { const c = scopeSeries(books, open); return books.filter((b) => seriesKey(b) === c); }
  const b = scopeBook(books, open);
  return b ? [b] : [];
}

/** Opening something outside the view moves the view to it (Book: that book; Series: its series). */
export function follow(b: Book | undefined, books: Book[]) {
  if (!b || scopeBooks(books, b).includes(b)) return false;
  if (state.scope === 'book') state.book = b.folder;
  else state.series = seriesKey(b);
  changed();
  return true;
}

export function setScope(s: Scope) { if (state.scope !== s) { state.scope = s; changed(); } }
export function pickBook(folder: string) { state.book = folder; changed(); }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style' || k === 'role' || k.startsWith('aria-')) { if (v !== undefined && v !== '') node.setAttribute(k, String(v)); }
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...kids);
  return node;
}

/** Book / Series, then a box listing the books (Book) or the series (Series). */
export function scopeControl(books: Book[], open?: Book) {
  const wrap = el('div', { className: 'scope-control' });
  const seg = el('div', { className: 'seg', role: 'group', 'aria-label': 'Show' });
  for (const [v, label, title] of [['book', W().book, `One ${W().book.toLowerCase()}`], ['series', W().series, `Every ${W().book.toLowerCase()} in one ${W().series.toLowerCase()}`]] as const) {
    const bt = el('button', { type: 'button', 'aria-pressed': String(state.scope === v), title }, label);
    bt.onclick = () => setScope(v);
    seg.append(bt);
  }
  wrap.append(seg);
  if (state.scope === 'book') {
    const pick = el('select', { className: 'scope-pick', title: `Which ${W().book.toLowerCase()}` });
    let group: HTMLOptGroupElement | null = null;
    let label = '';
    for (const b of books) {
      const g = seriesLabel(seriesKey(b));
      if (g !== label || !group) { label = g; group = el('optgroup', { label: g }); pick.append(group); }
      const n = b.head.text('number');
      group.append(el('option', { value: b.folder }, `${b.head.text('series') && n ? `${n}. ` : ''}${b.name || b.folder}`));
    }
    pick.value = scopeBook(books, open)?.folder || '';
    pick.onchange = () => pickBook(pick.value);
    wrap.append(pick);
  } else {
    const pick = el('select', { className: 'scope-pick', title: `Which ${W().series.toLowerCase()}` });
    const keys = [...new Set(books.map(seriesKey))];
    for (const k of keys) pick.append(el('option', { value: k }, seriesLabel(k)));
    pick.value = scopeSeries(books, open);
    pick.onchange = () => { state.series = pick.value; changed(); };
    wrap.append(pick);
  }
  return wrap;
}
