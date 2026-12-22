// Timeline mode: every dated thing in a vertical grid, earliest at the top.
// The date and the book's leads stay frozen on the left; more columns (any codex entry, or History) are added on the right.
// Chapters show in their POV column, in the column of every subplot they list, and in the column of every character and place named in the text.
import { W } from './project';
import { setBox } from './setbox';
import { type Book } from './book';
import { scope, scopeBooks, scopeControl, seriesKey, follow } from './scope';
import { splitFile, linkLabel } from './frontmatter';
import { Matcher } from './matcher';
import { parseWhen, whenOf, formatKey, type When } from './dates';
import type { Entry } from './types';
import type { OrderChange } from './main';
import { washStyle } from './wash';
import { povColor, primaries } from './groups';

export interface TimelineContext {
  books: () => Book[];
  currentBook: () => Book | undefined;
  data: (path: string) => Record<string, unknown> | undefined;
  title: (path: string) => string;
  /** The chapter's text, from the editor when it is open. */
  body: (path: string) => string;
  entries: () => Entry[];
  applyOrder: (book: Book, message: string, change?: OrderChange) => Promise<void>;
  runTask: (task: () => Promise<void>) => Promise<void>;
  openChapter: (path: string) => void;
  openCard: (path: string) => void;
  openEntry: (id: string) => void;
}

type Kind = 'chapter' | 'card' | 'event' | 'history' | 'life';
interface Item { kind: Kind; ref: string; title: string; badge: string; when: When; cols: Set<string>; tip: string; pov?: string; lead?: string }

const HISTORY = 'history';
const COL_W = 190;
const DATE_W = 128;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style' || k === 'role' || k.startsWith('data-') || k.startsWith('aria-')) { if (v !== undefined && v !== false) node.setAttribute(k, String(v)); }
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...kids);
  return node;
}

const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
const short = (date: number) => formatKey(date).replace(/ \d{4}$/, '');

export function createTimeline(root: HTMLElement, ctx: TimelineContext) {
  let adding = false;
  let query = '';
  let trayOpen = false;
  const castCache = new Map<string, { text: string; ids: string[] }>();

  // What the timeline shows follows Book / Series, like the board.
  // One book keeps its frozen columns in book.md; a series keeps them on this computer.
  type View = { books: Book[]; key: string; multi: boolean };
  const view = (): View => {
    const books = scopeBooks(ctx.books(), ctx.currentBook());
    const multi = scope() !== 'book';
    const key = !multi ? books[0]?.folder || '' : `series:${books[0] ? seriesKey(books[0]) : ''}`;
    return { books, key, multi };
  };
  const colsKey = (v: View) => `timeline-cols:${v.key}`;
  const added = (v: View): string[] => {
    try { const x = JSON.parse(localStorage.getItem(colsKey(v)) || 'null'); if (Array.isArray(x)) return x.map(String); } catch { /* fall through */ }
    return [HISTORY];
  };
  const setAdded = (v: View, cols: string[]) => localStorage.setItem(colsKey(v), JSON.stringify(cols));
  // A book without its own leads uses the primary characters.
  const defaultLeads = () => primaries(ctx.entries()).map((e) => e.name);
  const bookLeads = (b: Book) => (b.leads.length ? b.leads : defaultLeads());
  const leads = (v: View): string[] => {
    if (!v.multi) return v.books[0] ? bookLeads(v.books[0]) : defaultLeads();
    try { const x = JSON.parse(localStorage.getItem(`timeline-leads:${v.key}`) || 'null'); if (Array.isArray(x)) return x.map(String); } catch { /* fall through */ }
    const seen = new Set<string>();
    const out: string[] = [];
    for (const b of v.books) for (const n of bookLeads(b)) { const k = n.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(n); } }
    return out;
  };

  // ---------- names to columns ----------
  let byName = new Map<string, Entry>();
  let byId = new Map<string, Entry>();
  function indexEntries() {
    byName = new Map();
    byId = new Map();
    for (const e of ctx.entries()) {
      byId.set(e.id, e);
      for (const n of [e.name, ...e.aliases]) if (n && !byName.has(n.toLowerCase())) byName.set(n.toLowerCase(), e);
    }
  }
  const keyFor = (name: string) => {
    const n = linkLabel(String(name)).trim();
    if (!n) return '';
    return byName.get(n.toLowerCase())?.id || `name:${n.toLowerCase()}`;
  };
  const colLabel = (key: string) => (key === HISTORY ? 'History' : byId.get(key)?.name || key.replace(/^name:/, ''));
  const colEntry = (key: string) => byId.get(key);

  function castOf(matcher: Matcher, path: string, text: string) {
    const hit = castCache.get(path);
    if (hit && hit.text === text) return hit.ids;
    const ids = [...new Set(matcher.find(text).map((h) => h.entry.id))];
    castCache.set(path, { text, ids });
    return ids;
  }

  // ---------- gathering ----------
  function gather(v: View) {
    indexEntries();
    const matcher = new Matcher(ctx.entries());
    const items: Item[] = [];
    const undated: { path: string; book: Book }[] = [];
    for (const b of v.books) b.paths.forEach((path, i) => {
      const d = ctx.data(path);
      const isCard = path.includes('/cards/');
      const when = whenOf(d?.dates, d?.end_date);
      if (!when) { if (d) undated.push({ path, book: b }); return; }
      const cols = new Set<string>();
      if (d?.pov) cols.add(keyFor(String(d.pov)));
      for (const n of [...list(d?.characters), ...list(d?.places), ...list(d?.subplots), ...list(d?.context)]) cols.add(keyFor(n));
      const text = isCard ? [d?.title, d?.summary, ctx.body(path)].filter(Boolean).join('\n') : ctx.body(path);
      for (const id of castOf(matcher, path, text)) cols.add(id);
      const title = isCard ? ctx.title(path) : String(d?.alt_title || '') || ctx.title(path).replace(/^Chapter \d+:\s*/, '');
      const num = Number(d?.chapter);
      items.push({
        kind: isCard ? 'card' : 'chapter', ref: path, title, when, cols, pov: d?.pov ? keyFor(String(d.pov)) : undefined, lead: povColor(ctx.entries(), d?.pov),
        badge: `${v.multi && b.abbr ? `${b.abbr} ` : ''}${isCard ? (d?.kind === 'lore' ? 'Lore' : 'Plan') : Number.isFinite(num) ? (num === 0 ? 'Prologue' : `${W().ch.charAt(0)}${W().ch.slice(1).toLowerCase()} ${num}`) : `#${i + 1}`}`,
        tip: [ctx.title(path), String(d?.summary || '')].filter(Boolean).join('\n\n'),
      });
    });
    for (const e of ctx.entries()) {
      const f = e.facts || {};
      if (e.folder === 'events') {
        const when = parseWhen(f.date);
        if (!when) continue;
        const history = (e.tags || []).some((t) => /^real[- ]?world$|^history$/i.test(t));
        const cols = new Set<string>([e.id]);
        if (history) cols.add(HISTORY);
        for (const n of [...list(f.participants), ...list(f.place)]) cols.add(keyFor(n));
        items.push({ kind: history ? 'history' : 'event', ref: e.id, title: e.name, badge: history ? '' : 'Event', when, cols, tip: e.summary });
      }
      for (const [field, label] of [['born', 'Born'], ['died', 'Died']] as const) {
        const when = parseWhen(f[field]);
        if (when) items.push({ kind: 'life', ref: e.id, title: `${label}: ${e.name}`, badge: '', when, cols: new Set([e.id]), tip: e.summary });
      }
    }
    return { items, undated };
  }

  // ---------- saving ----------
  function saveDate(b: Book, path: string, value: string) {
    return ctx.runTask(async () => {
      await ctx.applyOrder(b, `Date ${ctx.title(path)}`, { fields: new Map([[path, { dates: value }]]) });
    });
  }

  function setLeads(v: View, next: string[]) {
    if (v.multi) { localStorage.setItem(`timeline-leads:${v.key}`, JSON.stringify(next)); render(); return; }
    const b = v.books[0];
    return ctx.runTask(async () => {
      const before = b.head.list('leads');
      b.head.set('leads', next);
      try { await ctx.applyOrder(b, `Change the frozen timeline columns of ${b.name || 'the book'}`); }
      catch (err) { b.head.set('leads', before); throw err; }
      render();
    });
  }

  // ---------- rendering ----------
  function itemNode(it: Item, col: string) {
    const range = it.when.end > it.when.start && !it.when.rough ? `to ${it.when.end.toString().slice(0, 4) === it.when.start.toString().slice(0, 4) ? short(it.when.end) : formatKey(it.when.end)}` : '';
    const mention = !!it.pov && it.pov !== col;
    // Like the board: a soft wash of the point-of-view color, with the left edge at full strength.
    const { lead } = it;
    const node = el('button', { type: 'button', className: `tl-item tl-${it.kind}${mention ? ' tl-mention' : ''}${lead ? ' tl-pov' : ''}`, title: `${mention ? 'Named in this chapter. ' : ''}${it.tip || it.title}`, style: washStyle(lead) },
      it.badge ? el('span', { className: 'tl-badge' }, it.badge) : '',
      el('span', { className: 'tl-title' }, it.title),
      range ? el('small', { className: 'tl-range' }, range) : '',
      '');
    node.onclick = () => {
      if (it.kind === 'chapter') ctx.openChapter(it.ref);
      else if (it.kind === 'card') ctx.openCard(it.ref);
      else ctx.openEntry(it.ref);
    };
    return node;
  }

  function addPicker(v: View, have: Set<string>) {
    const box = el('div', { className: 'tl-picker' });
    const input = el('input', { type: 'search', placeholder: 'Search the codex', value: query });
    const results = el('div', { className: 'tl-results' });
    const fill = () => {
      results.replaceChildren();
      const q = input.value.trim().toLowerCase();
      query = input.value;
      const options: { key: string; label: string; sub: string }[] = [];
      if (!have.has(HISTORY) && (!q || 'history'.includes(q))) options.push({ key: HISTORY, label: 'History', sub: 'real-world events' });
      const order = ['characters', 'places', 'organizations', 'nations', 'plotlines', 'events'];
      const rank = (e: Entry) => { const i = order.indexOf(e.folder); return i < 0 ? 99 : i; };
      const matches = ctx.entries()
        .filter((e) => !have.has(e.id) && !(e.folder === 'events' && (e.tags || []).includes('real-world')))
        .filter((e) => !q || e.name.toLowerCase().includes(q) || e.aliases.some((a) => a.toLowerCase().includes(q)))
        .sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name))
        .slice(0, 40);
      for (const e of matches) options.push({ key: e.id, label: e.name, sub: e.folder.replace(/s$/, '') });
      if (!options.length) results.append(el('p', { className: 'quiet' }, 'Nothing matches.'));
      for (const o of options) {
        const bt = el('button', { type: 'button', className: 'tl-option' }, o.label, el('small', {}, o.sub));
        bt.onclick = () => { setAdded(v, [...added(v), o.key]); adding = false; query = ''; render(); };
        results.append(bt);
      }
    };
    input.addEventListener('input', fill);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { adding = false; render(); }
      if (e.key === 'Enter') (results.querySelector('.tl-option') as HTMLButtonElement | null)?.click();
    });
    fill();
    box.append(input, results);
    box.addEventListener('click', (e) => e.stopPropagation());
    requestAnimationFrame(() => input.focus());
    return box;
  }

  function undatedTray(undated: { path: string; book: Book }[], multi: boolean) {
    const det = el('details', { className: 'tl-undated', open: trayOpen });
    det.addEventListener('toggle', () => { trayOpen = det.open; });
    det.append(el('summary', {}, `${undated.length} ${undated.length === 1 ? 'chapter or card has' : 'chapters and cards have'} no date yet`));
    const eg = '12 Sep 1911, 12–15 Sep 1911 or Spring 1911';
    det.append(el('p', { className: 'quiet' }, `Type a date to put it on the timeline: ${eg}.`));
    const ul = el('ul', {});
    undated.forEach(({ path, book: b }) => {
      const d = ctx.data(path) || {};
      const label = `${multi && b.abbr ? `${b.abbr} · ` : ''}${path.includes('/cards/') ? `Card: ${d.title || !multi ? ctx.title(path) : ctx.title(path).replace(`${b.abbr} `, '')}` : ctx.title(path)}`;
      const lead = povColor(ctx.entries(), d.pov);
      const input = el('input', { placeholder: 'date…', value: String(d.dates || '') });
      const hint = el('small', { className: 'quiet' }, d.dates ? 'Can’t read this date yet' : '');
      input.addEventListener('input', () => {
        const w = parseWhen(input.value);
        hint.textContent = !input.value.trim() ? '' : w ? (w.rough ? 'rough date, OK' : `OK: ${formatKey(w.start)}`) : 'Can’t read this date yet';
      });
      setBox(input, (v) => {
        if (!v.trim() || v.trim() === String(d.dates || '')) return;
        void saveDate(b, path, v.trim());
      });
      ul.append(el('li', {}, el('span', { className: `tl-ulabel${lead ? ' tl-upov' : ''}`, style: washStyle(lead) || undefined, title: d.pov ? `Point of view: ${linkLabel(String(d.pov))}` : undefined }, label), input, hint));
    });
    det.append(ul);
    return det;
  }

  // Redrawing keeps the grid where it was scrolled to.
  function render() {
    const y = root.querySelector('.tl-scroll')?.scrollTop || 0;
    const x = root.querySelector('.tl-scroll')?.scrollLeft || 0;
    draw();
    const sc = root.querySelector('.tl-scroll');
    if (sc) { sc.scrollTop = y; sc.scrollLeft = x; }
  }
  function draw() {
    const v = view();
    root.replaceChildren();
    if (!v.books.length) { root.append(el('p', { className: 'quiet' }, 'No books yet.')); return; }
    const { items, undated } = gather(v);

    const frozen = leads(v).map((n) => ({ key: keyFor(n), name: n }));
    const frozenKeys = new Set(frozen.map((f) => f.key));
    const extra = added(v).filter((k) => !frozenKeys.has(k) && (k === HISTORY || byId.has(k) || k.startsWith('name:')));
    const cols = [...frozen.map((f) => f.key), ...extra];
    const have = new Set(cols);

    // Toolbar
    const add = el('button', { type: 'button', className: 'tool' }, '+ Add column');
    add.onclick = (e) => { e.stopPropagation(); adding = !adding; render(); };
    const wrapAdd = el('div', { className: 'tl-add' }, add);
    if (adding) wrapAdd.append(addPicker(v, have));
    const shown = items.filter((it) => cols.some((c) => it.cols.has(c)));
    const bar = el('div', { className: 'board-bar' }, scopeControl(ctx.books(), ctx.currentBook()), wrapAdd,
      el('span', { className: 'quiet' }, `${shown.length} dated ${shown.length === 1 ? 'item' : 'items'}`));
    root.append(bar);
    if (undated.length) root.append(undatedTray(undated, v.multi));

    // Rows: one per start date, earliest first.
    const rows = new Map<number, Item[]>();
    for (const it of shown) { const r = rows.get(it.when.start) || []; r.push(it); rows.set(it.when.start, r); }
    const keys = [...rows.keys()].sort((x, y) => x - y);
    // Chapters and cards that share a date each get their own row, in story order, with the date repeated.
    // Events, births and history on that date share one row above them.
    const lines: [number, Item[]][] = [];
    for (const k of keys) {
      const its = rows.get(k)!;
      const story = its.filter((it) => it.kind === 'chapter' || it.kind === 'card');
      const other = its.filter((it) => it.kind !== 'chapter' && it.kind !== 'card');
      if (other.length) lines.push([k, other]);
      for (const it of story) lines.push([k, [it]]);
    }

    const table = el('table', { className: 'tl-grid' });
    const left = (i: number) => DATE_W + i * COL_W;
    const head = el('tr', {}, el('th', { className: 'tl-date frozen', style: 'left: 0' }, 'Date'));
    cols.forEach((key, i) => {
      const isFrozen = i < frozen.length;
      const e = colEntry(key);
      const th = el('th', {
        className: `${isFrozen ? 'frozen' : ''}${isFrozen && i === frozen.length - 1 ? ' frozen-last' : ''}`,
        style: `${isFrozen ? `left: ${left(i)}px; ` : ''}${e?.color ? `--lead: ${e.color}` : ''}`,
      });
      const name = el('button', { type: 'button', className: 'tl-colname', title: e ? `Open ${e.name}` : '' }, isFrozen ? frozen[i].name : colLabel(key));
      if (e) name.onclick = () => ctx.openEntry(e.id);
      th.append(name);
      const pin = el('button', { type: 'button', className: 'tl-colbtn', title: isFrozen ? 'Unfreeze this column' : 'Freeze this column on the left' }, isFrozen ? '⇥' : '⇤');
      pin.onclick = () => {
        if (isFrozen) {
          const next = leads(v).filter((_, j) => j !== i);
          setAdded(v, [key, ...added(v).filter((k) => k !== key)]);
          void setLeads(v, next);
        } else if (key !== HISTORY) {
          setAdded(v, added(v).filter((k) => k !== key));
          void setLeads(v, [...leads(v), colLabel(key)]);
        }
      };
      if (key !== HISTORY) th.append(pin);
      if (!isFrozen) {
        const x = el('button', { type: 'button', className: 'tl-colbtn', title: 'Remove this column' }, '×');
        x.onclick = () => { setAdded(v, added(v).filter((k) => k !== key)); render(); };
        th.append(x);
      }
      head.append(th);
    });
    table.append(el('thead', {}, head));
    const tbody = el('tbody', {});
    for (const [k, its] of lines) {
      const rough = its.every((it) => it.when.rough);
      const written = [...new Set(its.filter((it) => it.when.rough).map((it) => it.when.text))].join(' · ');
      const tr = el('tr', {});
      const [main, sub] = [rough ? `~ ${written}` : formatKey(k), ''];
      tr.append(el('th', { className: 'tl-date frozen', style: 'left: 0', scope: 'row' }, el('span', {}, main), sub ? el('small', {}, sub) : ''));
      cols.forEach((key, i) => {
        const isFrozen = i < frozen.length;
        const td = el('td', { className: `${isFrozen ? 'frozen' : ''}${isFrozen && i === frozen.length - 1 ? ' frozen-last' : ''}`, style: isFrozen ? `left: ${left(i)}px` : undefined });
        for (const it of its) if (it.cols.has(key)) td.append(itemNode(it, key));
        tr.append(td);
      });
      tbody.append(tr);
    }
    table.append(tbody);
    const scroller = el('div', { className: 'tl-scroll' }, table);
    if (!keys.length) {
      scroller.append(el('p', { className: 'quiet tl-empty' }, undated.length
        ? 'Nothing is dated in these columns yet. Give a chapter a date in the list above, or in its Chapter panel (“When it takes place”).'
        : 'Nothing is dated in these columns yet.'));
    }
    root.append(scroller);
  }

  root.addEventListener('click', () => { if (adding) { adding = false; render(); } });

  return {
    render,
    show(folder?: string) {
      const b = folder ? ctx.books().find((x) => x.folder === folder) : undefined;
      if (b && follow(b, ctx.books())) return; // the scope change re-renders
      render();
    },
  };
}

export type Timeline = ReturnType<typeof createTimeline>;
